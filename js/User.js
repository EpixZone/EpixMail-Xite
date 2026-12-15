// User.js — identity + send, now a thin layer over the node's channel API.
//
// The old User held the mailbox (data.json, per-conversation ECIES ciphertext,
// prekeys, quota) and did all the crypto in the page. That is gone: the node
// owns the private index and the crypto engine (js/Channel.js → channel* WS
// commands). What remains here is the identity accessors the UI reads and thin
// wrappers that forward send / key-publish / delete to the node. No key or
// ciphertext ever touches the page.
(function () {
  "use strict";

  class User {
    constructor() {
      this.data = {}; // kept for callers that read Page.user.data
      this.publickey = null; // truthy once this identity's key bundle is published
      this.my_xid = null;
      this.session = null; // last channelSessionInfo
      this.session_request = 0;
      this.inited = false;
      this.loading = false;
      this._resolved = false;
      this.loaded = new Deferred();
      this.loaded.then((res) => {
        this.loading = false;
        this.inited = true;
        Page.projector.scheduleRender();
      });
    }

    // The bare xID name (no TLD) this xite currently acts as, from the node's
    // session when it has answered, else from siteInfo. Cleared on every
    // identity switch (`resetIdentity`), never cached across one.
    getMyXid() {
      if (this.my_xid) return this.my_xid;
      var identity = this.session && this.session.identity;
      if (identity && identity.xid) {
        this.my_xid = identity.xid.replace(/\.epix$/, "");
        return this.my_xid;
      }
      var cert = Page.site_info && Page.site_info.cert_user_id;
      if (cert) {
        this.my_xid = cert.replace(/@.*/, "");
        return this.my_xid;
      }
      return null;
    }

    // Whether the identity's channel setup is still in flight (keys derived or
    // publishing) rather than done or failed.
    setupPending() {
      var setup = this.session && this.session.identity && this.session.identity.setup;
      return !!setup && (setup.state === "pending" || setup.state === "keys");
    }

    // Why this computer has stopped publishing keys for the identity:
    // "other_computer" (another computer uses it and the user has not chosen
    // yet), "retired" (the user chose the other computer), or null.
    setupHold() {
      var setup = this.session && this.session.identity && this.session.identity.setup;
      return setup && setup.state === "hold" ? (setup.hold || "other_computer") : null;
    }

    // Run one of the two answers to a hold, then refresh the session.
    answerHold(use_this_computer) {
      var answer = use_this_computer
        ? Page.channel.identityUseThisComputer()
        : Page.channel.identityRetire();
      answer
        .then(() => this.onSiteInfo(null))
        .catch((e) => {
          Page.cmd("wrapperNotification", ["error", (e && e.message) || String(e)]);
        });
    }

    setupError() {
      var setup = this.session && this.session.identity && this.session.identity.setup;
      return setup && setup.state === "failed" ? (setup.error || _("Setup failed")) : null;
    }

    // Forget everything tied to the previous identity (an account switch).
    resetIdentity() {
      this.session_request++;
      this.my_xid = null;
      this.session = null;
      this.publickey = null;
      this.inited = false;
      if (this._setup_poll) { clearTimeout(this._setup_poll); this._setup_poll = null; }
      if (this._outbox_poll) { clearTimeout(this._outbox_poll); this._outbox_poll = null; }
    }

    outbox() {
      return (this.session && this.session.identity && this.session.identity.outbox) || {};
    }

    // A peer can acknowledge a record without a site event. While there
    // is work, update both the badge and the open folder or conversation.
    pollOutbox() {
      if (this._outbox_poll) return;
      this._outbox_poll = setTimeout(() => {
        this._outbox_poll = null;
        this.onSiteInfo(null);
      }, 20000);
    }

    _resolveOnce(v) {
      if (!this._resolved) {
        this._resolved = true;
        this.loaded.resolve(v);
      }
    }

    // Called after siteInfo: pull channel session state from the node.
    onSiteInfo(site_info, cb) {
      const request = ++this.session_request;
      Page.channel
        .sessionInfo()
        .then((info) => {
          if (request !== this.session_request) {
            if (cb) cb(null);
            return;
          }
          const previous = this.outbox();
          this.session = info;
          this.my_xid = null;
          var setup = info && info.identity && info.identity.setup;
          this.publickey =
            (setup && setup.state === "published") || (info && info.key_bundle_published)
              ? true
              : null;
          this.inited = true;
          this._resolveOnce(true);
          // While the node is still publishing this identity's keys, poll so
          // the banner flips to the inbox the moment they land.
          if (this.setupPending() && !this._setup_poll) {
            this._setup_poll = setTimeout(() => {
              this._setup_poll = null;
              this.onSiteInfo(null);
            }, 3000);
          }
          const outbox = this.outbox();
          const folder = Page.view === "list" && Page.message_lists.active.folder;
          if (folder === "outbox") {
            Page.thread_store.loadOutbox();
          } else if ((folder === "sent" || Page.view === "thread") &&
              previous.pending_messages !== undefined &&
              (outbox.pending_messages !== previous.pending_messages ||
               outbox.waiting_bundle !== previous.waiting_bundle)) {
            Page.thread_store.load("noanim");
          }
          if (info && (info.outbox_pending > 0 || outbox.waiting_bundle > 0 ||
              outbox.pending_messages > 0 || outbox.device_sync > 0 || folder === "outbox")) {
            this.pollOutbox();
          }
          if (cb) cb(info);
          Page.projector.scheduleRender();
        })
        .catch((e) => {
          if (request !== this.session_request) {
            if (cb) cb(null);
            return;
          }
          if (Page.view === "list" && Page.message_lists.active.folder === "outbox") {
            Page.thread_store.outbox_error = true;
            Page.projector.scheduleRender();
            this.pollOutbox();
          } else if (this.outbox().pending_messages || this.outbox().device_sync) {
            this.pollOutbox();
          }
          this.inited = true;
          this._resolveOnce(false);
          if (cb) cb(null);
        });
    }

    // Ask the node to (re)run this identity's channel setup, then refresh the
    // session so the banner shows its progress. cb(ok).
    publishKeyBundle(cb) {
      Page.channel
        .identitySetup()
        .then(() => {
          this.onSiteInfo(null, () => {
            if (cb) cb(true);
          });
        })
        .catch((e) => {
          Page.cmd("wrapperNotification", [
            "error",
            _("Could not set up your channel keys: ") + (e && e.message),
          ]);
          if (cb) cb(false);
        });
    }

    // Back-compat alias used by StartScreen.
    createData(cb) {
      this.publishKeyBundle(cb);
    }

    // Send a message via the node. recipients: array of xIDs (or one string).
    // conv_id (hex) reuses an existing thread for a reply, else null = new.
    sendMessage(recipients, subject, body, conv_id, cb) {
      if (typeof recipients === "string") recipients = [recipients];
      Page.channel
        .send(recipients, subject, body, conv_id)
        .then((res) => {
          if (cb) cb(res);
        })
        .catch((e) => {
          Page.cmd("wrapperNotification", ["error", this.sendErrorText(e)]);
          if (cb) cb(false, e);
        });
    }

    // The line shown right after a send, from the node's answer. It says
    // what the node knows: the message went to another node, waits to go
    // out, or waits for a recipient's keys. It never says a recipient got it.
    sentNoteText(res) {
      var short = (names) => names.map((name) => name.replace(/\.[^.]+$/, "")).join(", ");
      var waiting = (res && res.waiting) || [];
      if (res && res.delivery === "waiting") {
        return _("Saved - waiting for the keys of") + " " + short(waiting);
      }
      var text = res && res.delivery === "queued"
        ? _("Saved - waiting to go out")
        : _("Message sent!");
      if (waiting.length) {
        text += " " + _("Still waiting for the keys of") + " " + short(waiting);
      }
      return text;
    }

    // Plain wording for errors a user can act on; anything else as the node said it.
    sendErrorText(e) {
      var text = (e && e.message) || String(e || "");
      var limit = text.match(/epoch allowance exhausted[^0-9]*(\d+) units?,\s*(\d+)\/(\d+)/i);
      if (limit || /epoch allowance exhausted/i.test(text)) {
        var max = limit ? limit[3] : null;
        return max
          ? _("You have sent the most messages allowed today (" + max + "). The limit resets at midnight UTC. Your message was not sent.")
          : _("You have reached today's message limit. It resets at midnight UTC. Your message was not sent.");
      }
      return text;
    }

    deleteMessage(conv_id, cb) {
      Page.channel
        .deleteLocal(conv_id)
        .then(() => cb && cb(true))
        .catch(() => cb && cb(false));
    }

    formatQuota() {
      return "";
    }
  }

  Object.assign(User.prototype, LogMixin);
  window.User = User;
})();
