// Channel.js — the client API for metadata-private Epix Mail.
//
// This is the ENTIRE data layer of Epix Mail. All message crypto,
// trial-decryption, indexing and search live in the EpixNet node; the page
// only calls these thin wrappers over the node's `channel*` WebSocket commands
// and never sees a key, a ciphertext, or another user's metadata.
//
// Identity: the node holds any number of linked xIDs and each has its own
// inbox. Every command acts as the identity this xite currently uses (the
// account menu switches it with `identitySelect`), so nothing here names one.
// Key bundles are published by the node itself into the directory (the xID
// xite) as part of linking an identity; the page only reports setup state.
// The mail itself travels through this xite's own pool.
//
// Every method returns a Promise. `Page` is the EpixFrame instance (window.Page)
// whose `cmd(name, params, cb)` speaks to the node.
(function () {
  "use strict";

  function normXid(x) {
    x = (x || "").trim().replace(/\.+$/, "");
    return x.endsWith(".epix") ? x : x + ".epix";
  }

  class Channel {
    constructor(page) {
      this.page = page;
      this.session = null; // last mailSessionInfo result
    }

    // Promise wrapper over Page.cmd. Node handlers return either a plain value
    // or `{error: "..."}`; reject on error strings.
    _cmd(name, params) {
      return new Promise((resolve, reject) => {
        this.page.cmd(name, params || [], (res) => {
          if (res && typeof res === "object" && res.error) reject(new Error(res.error));
          else resolve(res);
        });
      });
    }

    // --- identity / onboarding -------------------------------------------

    // {enabled, channel, channel_state, reason, directory_ready,
    //  identity: null | {auth, xid, enabled,
    //  setup: {state, hold, error, attempts, next_retry_ms, published_path,
    //  published_peers}, key_bundle_published, unread, outbox_pending,
    //  outbox_error, outbox: {queued, pending_messages, device_sync, parked,
    //  failed, waiting_bundle, error, next_attempt_ms}}, identities: [...]}.
    // Only pending_messages counts distinct Outbox entries. Older nodes
    // combine outgoing mail, sync copies and automatic controls in queued.
    // `outbox` comes from nodes after 0.7.0: `queued` counts records no other
    // node has stored yet, `failed` my messages that did not reach a
    // recipient, `waiting_bundle` my messages that wait for a recipient's keys.
    // `identity` is null while this xite browses anonymously. `setup.state`
    // is "hold" while this computer has stopped publishing keys because
    // another computer uses the identity (`setup.hold` says which case).
    async sessionInfo() {
      // Mail reads the mail app only; other xites carry their own apps.
      this.session = await this._cmd("channelSessionInfo", [{ app: "mail" }]);
      return this.session;
    }

    // (Re)run the node-side setup for the identity this xite acts as: derive
    // its channel keys and publish its bundle into the directory. Resolves with the
    // setup object; the worker keeps retrying on its own while `pending`.
    identitySetup(auth) {
      return this._cmd("channelIdentitySetup", auth ? [{ auth_address: auth }] : []);
    }

    // Turn channels on or off for one held identity (off = not indexed, not
    // badged, not published again).
    identitySetEnabled(auth, enabled) {
      return this._cmd("channelIdentitySetEnabled", [auth, !!enabled]);
    }

    // The Config page's status object for the identity this xite acts as.
    identityStatus(auth) {
      return this._cmd("channelIdentityStatus", auth ? [{ auth_address: auth }] : []);
    }

    // End a hold in favour of this computer: it publishes new keys that
    // every sender follows, and the other computer stops in turn.
    identityUseThisComputer(auth) {
      return this._cmd("channelIdentityUseThisComputer", auth ? [{ auth_address: auth }] : []);
    }

    // Settle a hold in favour of the other computer: this one keeps reading
    // the mail it can still open and publishes no keys.
    identityRetire(auth) {
      return this._cmd("channelIdentityRetire", auth ? [{ auth_address: auth }] : []);
    }

    // {"<xid>": {has_bundle: bool}} — whether each recipient can receive mail.
    // A purely local read of key bundles already synced; leaks nothing.
    keyLookup(xids) {
      return this._cmd("channelKeyLookup", [xids.map(normXid)]);
    }

    // --- reading ---------------------------------------------------------

    // {threads: [...]} newest-first. folder ∈ all|starred|archived.
    threads(folder, offset, limit) {
      return this._cmd("channelThreads", [
        { folder: folder || "all", offset: offset || 0, limit: limit || 50, app: "mail" },
      ]).then((r) => (r && r.threads) || []);
    }

    // {messages: [...]} newest-first: my own sent messages across every
    // conversation, flat per-message rows (msg_id, conv_id, subject, body,
    // sent_ms, members, peer_xid).
    sent(offset, limit) {
      return this._cmd("channelSent", [
        { offset: offset || 0, limit: limit || 50, app: "mail" },
      ]).then((r) => (r && r.messages) || []);
    }

    // The node filters by pending delivery before paging. The first page of
    // Sent can contain no queued messages even when the Outbox is nonempty.
    outbox(offset, limit) {
      return this._cmd("channelOutbox", [
        { offset: offset || 0, limit: limit || 50, app: "mail" },
      ]).then((r) => {
        if (!r || !Array.isArray(r.messages)) throw new Error("Invalid Outbox response");
        return r.messages;
      });
    }

    // {messages: [...]} oldest-first for one conversation. One of my own
    // messages may carry `waiting: [names]` (it is sent to them when their
    // keys are usable again) or `unsent: [names]` (it did not reach them).
    conversation(convId) {
      return this._cmd("channelConversation", [{ conv_id: convId }]).then(
        (r) => (r && r.messages) || []
      );
    }

    // Full-text search over the local decrypted index.
    search(query, limit) {
      return this._cmd("channelSearch", [query, limit || 100, { app: "mail" }]).then(
        (r) => (r && r.results) || []
      );
    }

    // --- writing ---------------------------------------------------------

    // Seal + post a message. `recipients` is an array of xIDs; `convId` (hex)
    // reuses an existing thread for a reply, else omit for a new conversation.
    // Answers {conv_id, msg_id, delivery, waiting}. `delivery` is "published"
    // (another node stored it), "queued" (it goes out later) or "waiting"
    // (nothing went out: every recipient's keys have expired). `waiting`
    // lists the recipients the message waits for. No value means that a
    // recipient got the message: the node cannot know that.
    send(recipients, subject, body, convId) {
      // Normalize typed and prefilled links before the node seals a new message or reply.
      const params = [recipients.map(normXid), subject || "", SharedFiles.portableText(body || "")];
      if (convId) params.push(convId);
      return this._cmd("channelSend", params);
    }

    // Send one of my messages again to every recipient it did not reach.
    // Answers {waiting: [names]}: the names it still waits for.
    sendAgain(msgId) {
      return this._cmd("channelSendAgain", [msgId]);
    }

    // Stop waiting for the recipients a message could not be sent to. It is
    // then shown as not sent to them. Answers {unsent: [names]}.
    waitingCancel(msgId) {
      return this._cmd("channelWaitingCancel", [msgId]);
    }

    // How long this computer keeps Mail's pool of sealed records: one of
    // forever, 10y, 5y, 1y, 6m, 3m, 1m. The inbox is not touched. The current
    // choice is `retention` in the session (nodes after 0.7.0 only).
    setRetention(choice) {
      return this._cmd("channelSetRetention", [choice]);
    }

    markRead(convId, read) {
      return this._cmd("channelMarkRead", [convId, read !== false]);
    }

    // Persist per-device conversation flags (star / archive). Pass only the
    // flags you're changing, e.g. setConvState(id, {starred:true}).
    setConvState(convId, state) {
      return this._cmd("channelSetConvState", [convId, state || {}]);
    }

    deleteLocal(convId) {
      return this._cmd("channelDeleteLocal", [convId]);
    }

    // --- live events -----------------------------------------------------

    // The node pushes {cmd:"channelEvent", params:{type, identity_id, xid,
    // auth, app, conv_id, from_xid, subject, snippet, unread}} on new mail and
    // {type:"setup", xid, state} when an identity's setup changes (its keys
    // were published, or the computer went on hold), and {type:"outbox"}
    // when a message of mine was sent, started to wait, or was marked as not
    // sent. Events are routed to this xite only for the identity it
    // currently acts as.
    static isEvent(cmd) {
      return cmd === "channelEvent";
    }
  }

  window.Channel = Channel;
})();
