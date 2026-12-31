(function() {
  var EpixFrame = window.EpixFrame;
  const xidAddress = "epix1xauthduuyn63k6kj54jzgp4l8nnjlhrsyaku8c";

  window.h = maquette.h;

  function bindAvatar(element) {
    EpixAvatar.bind(element, element.getAttribute("data-avatar-url"), Number(element.getAttribute("data-avatar-size")), {background: true});
  }

  function bindLockrPhoto(image, options, selector, props) {
    EpixAvatar.bind(image, props.key, Number(props["data-avatar-size"]));
  }

  function updatePhotoFallback(event) {
    var avatar = event.target.parentElement;
    if (avatar) avatar.toggleAttribute("data-avatar-missing", event.type === "error");
  }

  function lockrPhoto(url, size) {
    return h("img", {
      key: url, alt: "", "data-avatar-size": String(size),
      afterCreate: bindLockrPhoto, afterUpdate: bindLockrPhoto,
      onerror: updatePhotoFallback, onload: updatePhotoFallback
    });
  }

  class EpixMail extends EpixFrame {
    init() {
      this.params = {};
      this.site_info = null;
      this.server_info = null;
      this.view = "list";
      this.last_folder_url = "Inbox";
      this.xid_profiles = {};
      this.on_site_info = new Deferred();
      this.on_local_storage = new Deferred();
      this.local_storage = null;
      this._web_notif_targets = {};  // web-notification id -> conv_id (for click)
      this._web_notif_seq = 0;
      this._notif_armed = false;     // gate pop-ups until the mailbox has primed
      this._notif_arm_timer = null;
      this.user = new User();
      this.thread_store = new ThreadStore();
      this.reloadThreadsNoanim = this.reloadThreadsNoanim.bind(this);
      this.handleLinkClick = this.handleLinkClick.bind(this);
      this.navigate = this.navigate.bind(this);
      this.renderContent = this.renderContent.bind(this);
      this.returnFalse = this.returnFalse.bind(this);
      this.renderXidAvatar = this.renderXidAvatar.bind(this);
    }

    createProjector() {
      this.projector = maquette.createProjector();
      const bodyEditors = ".MessageCreate textarea.body, .reply-box textarea.reply-body";
      SharedFiles.installPaste(document, bodyEditors);
      SharedFiles.installAttachments?.(document, bodyEditors);
      // The initial route loads threads synchronously through the channel.
      this.channel = new Channel(this);
      this.message_create = new MessageCreate();
      this.message_lists = new MessageLists();
      this.message_thread = new MessageThread();
      this.contacts_page = new ContactsPage();
      this.settings_page = new SettingsPage();
      this.shell = new Shell();
      var start_url = this.pendingUrl ?? (base.href.indexOf("?") === -1 ? "" : base.href.replace(/.*?\?/, ""));
      this.pendingUrl = null;
      this.route(start_url);
      this.history_state["url"] = start_url;
      // Seed the initial history entry with our state, so a browser Back that
      // lands on it carries a url (onpopstate's e.state is null otherwise).
      this.cmd("wrapperReplaceState", [this.history_state, "", start_url ? "?" + start_url : ""]);
      this.projector.replace($("#Shell"), this.shell.render);
      this.projector.replace($("#Content"), this.renderContent);

      setInterval(function() {
        Page.projector.scheduleRender();
      }, 60 * 1000);
    }

    // The onboarding banner sits above the inbox until this xite acts as an
    // xID whose channel keys are published. Reading works meanwhile (a
    // visitor sees an empty inbox); sending needs the identity.
    needStartScreen() {
      if (!this.site_info) return true;
      if (!this.site_info.cert_user_id) return true;
      if (!this.user.inited) return true;
      if (!this.user.publickey) return true;
      return false;
    }

    renderContent() {
      if (!this.site_info) {
        return h("div#Content");
      }
      var banner = this.needStartScreen() && this.view !== "settings" ? start_screen.render() : null;
      var body;
      if (this.view === "thread") {
        body = this.message_thread.render();
      } else if (this.view === "contacts") {
        body = this.contacts_page.render();
      } else if (this.view === "settings") {
        body = this.settings_page.render();
      } else {
        body = this.message_lists.render();
      }
      return h("div#Content", [banner, body]);
    }

    route(query) {
      window.SharedFiles?.cancelAttachments?.(document);
      this.params = Text.parseQuery(query);
      if (!this.params.urls) {
        this.params.urls = [""];
      }
      this.log("Route", this.params);
      // Deep link (?to=name): open the composer prefilled, then drop the
      // param from the URL so a refresh doesn't reopen it. This is the
      // contract EpixPost's profile Message button uses.
      if (this.params.to) {
        var to = this.params.to;
        this.on_site_info.then(() => {
          this.message_create.show(to);
        });
        this.cmd("wrapperReplaceState", [{}, "", this.createUrl("to", "")]);
        delete this.params.to;
      }
      var page = this.params.urls[0];
      var folders = {
        "": "inbox", "Inbox": "inbox", "Main": "inbox",
        "Starred": "starred", "Archived": "archived",
        "Junk": "junk", "Sent": "sent", "Outbox": "outbox"
      };
      if (page === "Thread" && this.params.urls[1]) {
        this.view = "thread";
        this.message_thread.setConvId(this.params.urls[1]);
      } else if (page === "Contacts") {
        this.view = "contacts";
        this.contacts_page.update();
      } else if (page === "Settings") {
        this.view = "settings";
        this.settings_page.update();
      } else {
        this.view = "list";
        var folder = folders[page] || "inbox";
        this.last_folder_url = page && folders[page] ? page : "Inbox";
        this.message_lists.setActive(folder);
      }
      this.projector.scheduleRender();
    }

    setUrl(url, mode) {
      if (mode == null) mode = "push";
      url = url.replace(/.*?\?/, "");
      if (this.history_state["url"] === url) {
        this.route(url);
        return false;
      }
      this.history_state["url"] = url;
      if (mode === "replace") {
        this.cmd("wrapperReplaceState", [this.history_state, "", url]);
      } else {
        this.cmd("wrapperPushState", [this.history_state, "", url]);
      }
      this.route(url);
      return false;
    }

    navigate(url) {
      window.scroll(window.pageXOffset, 0);
      this.setUrl(url);
      return false;
    }

    handleLinkClick(e) {
      if (e.which === 2) {
        return true;
      }
      return this.navigate(e.currentTarget.search);
    }

    returnFalse() {
      return false;
    }

    createUrl(key, val) {
      var params = JSON.parse(JSON.stringify(this.params));
      if (typeof key === "object") {
        for (var k in key) {
          params[k] = key[k];
        }
      } else {
        params[key] = val;
      }
      return "?" + Text.encodeQuery(params);
    }

    // Resolve xID chain profiles (avatar, bio) for dotted names; cached
    resolveXidProfiles(names, cb) {
      var missing = [];
      var seen = {};
      for (var i = 0; i < names.length; i++) {
        var name = names[i];
        if (name && !this.xid_profiles[name] && !seen[name]) {
          seen[name] = true;
          missing.push(name);
        }
      }
      if (missing.length === 0) {
        if (cb) cb();
        return;
      }
      this.cmd("xidResolveBatch", [missing], (results) => {
        if (results && !results.error) {
          for (var name in results) {
            this.xid_profiles[name] = results[name] || {};
          }
        } else {
          // Mark as attempted so we don't re-query every render
          for (var mi = 0; mi < missing.length; mi++) {
            this.xid_profiles[missing[mi]] = {};
          }
        }
        if (cb) cb();
      });
    }

    // Shared avatar: the xID chain avatar when known, else a flat letter
    // avatar colored from the name. Always the same selector (span.avatar,
    // keyed by xid) so when a chain avatar resolves and the node flips from
    // letter to image, maquette diffs it in place instead of throwing a
    // distinguishability error on unkeyed same-selector siblings (the
    // stacked group-row avatars) and freezing the projector.
    renderXidAvatar(xid, size) {
      var profile = this.xid_profiles[xid];
      var avatar = profile && profile.avatar;
      var name = xid ? xid.replace(/\.[^.]+$/, "") : "?";
      var initial = (name.charAt(0) || "?").toUpperCase();
      if (avatar && EpixAvatar.isLockr(avatar)) {
        // Keep each group member and revision separate from earlier background bindings.
        return h("span.avatar", {
          key: xid + ":" + avatar, "data-avatar-initial": initial
        }, [lockrPhoto(avatar, size)]);
      }
      return h("span.avatar", {
        key: xid || "?",
        classes: {letter: !avatar},
        styles: {"background-color": avatar ? "" : Text.toColor(xid || "")},
        "data-avatar-url": avatar || "",
        "data-avatar-initial": initial,
        "data-avatar-size": String(size),
        afterCreate: bindAvatar,
        afterUpdate: bindAvatar
      }, avatar ? [] : [initial]);
    }

    getLocalStorage() {
      this.on_site_info.then(() => {
        this.cmd("userGetSettings", [], (settings) => {
          settings = settings || {};
          var mail = settings.mail || {};
          this.local_storage = mail;
          if (!this.local_storage.read) this.local_storage.read = {};
          if (!this.local_storage.deleted) this.local_storage.deleted = [];
          if (!this.local_storage.parsed) this.local_storage.parsed = {};

          if (!this.local_storage.parsed.version || this.local_storage.parsed.version < 2) {
            // Migrate from browser localStorage on first load (v1 -> v2)
            this.cmd("wrapperGetLocalStorage", [], (old_storage) => {
              if (old_storage && old_storage.read && Object.keys(old_storage.read).length > 0) {
                this.log("Migrating read state from localStorage to userSettings...");
                this.local_storage.read = old_storage.read;
                if (old_storage.deleted) this.local_storage.deleted = old_storage.deleted;
                this.cmd("wrapperSetLocalStorage", {});
              }
              this.migrate(true);
              this.on_local_storage.resolve(this.local_storage);
            });
            return;
          }
          this.migrate(this.local_storage.parsed.version < 4);
          this.on_local_storage.resolve(this.local_storage);
        });
      });
    }

    // v3 added folder state (archived/starred/junk_senders); v4 adds the
    // notification preferences. Seeding is idempotent, so this runs safely
    // from any older version.
    migrate(save) {
      if (!this.local_storage.archived) this.local_storage.archived = {};
      if (!this.local_storage.starred) this.local_storage.starred = {};
      if (!this.local_storage.junk_senders) this.local_storage.junk_senders = [];
      if (this.local_storage.notifications === undefined) this.local_storage.notifications = true;
      if (this.local_storage.desktop_notifications === undefined) this.local_storage.desktop_notifications = true;
      if (this.local_storage.parsed.version !== 4) {
        this.local_storage.parsed = {"version": 4};
        save = true;
      }
      if (save) this.saveLocalStorage();
    }

    saveLocalStorage(cb) {
      if (this.local_storage) {
        this.cmd("userGetSettings", [], (settings) => {
          settings = settings || {};
          settings.mail = this.local_storage;
          this.cmd("userSetSettings", [settings], (res) => {
            if (cb) cb(res);
          });
        });
      } else if (cb) {
        cb();
      }
    }

    onOpenWebsocket() {
      this.cmd("wrapperSetViewport", "width=device-width, initial-scale=1, interactive-widget=resizes-content");
      if (!this.projector) {
        $("#MailTryAgain").disabled = false;
        if (!this.awaitingRetry) return this.openInbox();
        return;
      }
      // Reuse the channel and composer, including any unsent draft.
      this.cmd("siteInfo", {}, info => this.setSiteInfo(info));
      this.loadServerInfo();
    }

    onCloseWebsocket() {
      if (this.projector) return;
      this.startup?.abort();
      this.startup = null;
      $("#MailTryAgain").disabled = true;
      if (!this.awaitingRetry) $("#MailStatus").textContent = _("Reconnecting to EpixNet…");
    }

    showRetry(message) {
      this.awaitingRetry = true;
      $("#MailStatus").textContent = message;
      $("#MailTryAgain").onclick = () => this.openInbox();
      $("#MailRetry").hidden = false;
    }

    async openInbox() {
      if (this.startup || this.projector) return;
      const attempt = new AbortController();
      this.startup = attempt;
      this.awaitingRetry = false;
      $("#MailRetry").hidden = true;
      $("#MailStatus").textContent = _("Checking xID for encrypted mail…");
      let info;
      try {
        await this.ensurePrerequisites(attempt.signal);
        attempt.signal.throwIfAborted();
        info = await this.siteInfo();
        attempt.signal.throwIfAborted();
        // An older Mail manifest only lists the optional PDF viewer.
        const required = info?.content?.prerequisites;
        if (!required?.some(entry => entry.required === true && entry.address === xidAddress)) {
          return this.showRetry(_("Update Epix Mail in EpixNet to load the required xID Xite."));
        }
      } catch (error) {
        if (attempt.signal.aborted) return;
        const declined = error?.message === "Prerequisite download declined.";
        return this.showRetry(declined
          ? _("Epix Mail needs xID. Choose Try again to approve the download.")
          : _("Could not load xID. Check your EpixNet connection and try again."));
      } finally {
        if (this.startup === attempt) this.startup = null;
      }
      this.createProjector();
      this.setSiteInfo(info);
      this.loadServerInfo();
    }

    loadServerInfo() {
      this.cmd("serverInfo", {}, (server_info) => {
        this.setServerInfo(server_info);
        var lang = server_info && (server_info.language || (server_info.user_settings && server_info.user_settings.language));
        loadLanguage(lang, () => {
          this.projector.scheduleRender();
        });
      });
    }

    // Feeds and notifications are computed by the node from the PRIVATE channel
    // index — no query over shared data, no plaintext xID ever in a predicate.
    // The old `message.ct LIKE '%"<name>"%'` discovery (which leaked the whole
    // social graph) and its `'New conversation with ' || json.directory` feed
    // are gone. These stay as no-ops so old callers don't break.
    getConversationPredicate() {
      return "";
    }
    registerFeedFollows() {}
    registerNotifications() {}

    // Called after every thread assembly. Fires an OS/browser notification for
    // mail that arrived since last pass. The dashboard/nav/tray badge is the
    // node's own count over the private channel index.
    // The first pass primes the high-water mark; pop-ups stay disarmed for a
    // few seconds after so a fresh device syncing an existing mailbox does not
    // pop notifications for the backfill (this replaces a sender-timestamp
    // recency window, which mis-fired under peer clock skew).
    onThreadsAssembled(new_inbound, was_loaded) {
      if (!this._notif_armed && !this._notif_arm_timer) {
        this._notif_arm_timer = setTimeout(() => {
          this._notif_armed = true;
          this._notif_arm_timer = null;
        }, 8000);
      }
      if (this._notif_armed && new_inbound && new_inbound.length) this.notifyNewMail(new_inbound);
    }

    notifyNewMail(new_inbound) {
      if (!this.local_storage || this.local_storage.notifications === false) return;
      if (this.local_storage.desktop_notifications === false) return;
      var store = this.thread_store;
      // Inbox mail only: skip junk and archived conversations.
      var fresh = new_inbound.filter(function(m) {
        var thread = store.threads.find((row) => row.conv_id === m.conv_id);
        return !thread || thread.folder === "inbox";
      });
      if (!fresh.length) return;
      var latest = fresh[fresh.length - 1];
      var sender = latest.from_xid ? latest.from_xid.replace(/\.[^.]+$/, "") : _("Someone");
      var title, body;
      if (fresh.length === 1) {
        title = _("New message from") + " " + sender;
        body = latest.subject || (latest.snippet || "").replace(/\s+/g, " ").substring(0, 120);
      } else {
        title = String(fresh.length) + " " + _("new messages");
        body = _("Latest from") + " " + sender;
      }
      this.fireWebNotification(title, body, latest.conv_id);
    }

    // Ask the wrapper to show a real OS/browser notification. The wrapper
    // handles the permission prompt itself and posts webNotificationClick back.
    fireWebNotification(title, body, conv_id) {
      this._web_notif_seq += 1;
      var id = "mail-" + this._web_notif_seq;
      this._web_notif_targets[id] = conv_id || null;
      var self = this;
      var shown = this.cmd("wrapperWebNotification", [title, id, {body: body, focus_tab: true}]);
      // The wrapper answers with an error when the user turned web
      // notifications off; that is not a failure of the mail app.
      if (shown && typeof shown.catch === "function") {
        shown.catch(function () { delete self._web_notif_targets[id]; });
      }
    }

    onPopState(params) {
      const url = params.state?.url ?? (params.href?.includes("?") ? params.href.replace(/.*\?/, "") : "");
      if (!this.projector) {
        this.pendingUrl = url;
        return;
      }
      this.history_state.url = url;
      this.route(url);
    }

    onRequest(cmd, message) {
      var params = message.params;
      if (cmd === "wrapperPopState") return this.onPopState(params);
      // The initial route and siteInfo read pick up changes made during download.
      if (!this.projector) return;
      if (cmd === "channelEvent") {
        // Another app's traffic (a Talk DM, say) is not mail.
        if (params && params.app && params.app !== "mail") {
          return;
        }
        // The node routes events to this xite for the identity it acts as; a
        // stale event for another identity (a switch racing a push) is dropped.
        var mine = this.user.getMyXid && this.user.getMyXid();
        if (params && params.xid && mine && Crypto.normalizeXid(params.xid) !== Crypto.normalizeXid(mine)) {
          return;
        }
        if (params && params.type === "setup") {
          // This identity's setup changed (keys published, or the computer
          // went on hold): read the session again.
          this.user.onSiteInfo(null);
          return;
        }
        if (params && params.type === "outbox") {
          // A message of mine was sent, started to wait or was marked as not
          // sent: read the counts again. The lists are refreshed below.
          this.user.onSiteInfo(null);
        }
        // {type, conv_id, from_xid, subject, snippet, unread} on new mail:
        // refresh the thread list and fire a desktop notification.
        if (Page.thread_store) {
          Page.thread_store.invalidate();
          if (Page.thread_store.load) RateLimit(500, () => Page.thread_store.load("all"));
        }
        if (params && params.type === "new_message" && this.notifyNewMail) {
          // The node pushes ONE event object per new message; notifyNewMail
          // expects an array of them.
          this.notifyNewMail([params]);
        }
      } else if (cmd === "setSiteInfo") {
        this.setSiteInfo(params);
      } else if (cmd === "webNotificationClick") {
        // Clicking an OS/browser notification jumps to its conversation
        var id = message.params && message.params.id;
        var conv_id = id && this._web_notif_targets[id];
        if (conv_id) {
          delete this._web_notif_targets[id];
          this.navigate("?Thread/" + conv_id);
        }
      } else {
        this.log("Unknown command", cmd);
      }
    }

    // Stable callback for RateLimit (it dedupes on function identity)
    reloadThreadsNoanim() {
      this.thread_store.invalidate();
      this.thread_store.load("noanim");
    }

    setSiteInfo(site_info) {
      this.site_info = site_info;

      if (site_info.event && site_info.event[0] === "cert_changed") {
        window.SharedFiles?.cancelAttachments?.(document);
        this.getLocalStorage();
        // Another identity (or none): nothing cached for the previous one may
        // survive - its name, its session, its threads.
        this.user.resetIdentity();
        this.user.onSiteInfo(site_info);
        this.thread_store.reset();
        // New identity: re-arm the pop-up priming delay.
        this._notif_armed = false;
        if (this._notif_arm_timer) { clearTimeout(this._notif_arm_timer); this._notif_arm_timer = null; }
        // The feed/notification queries key off xid_directory, which was empty
        // before an identity was chosen: (re-)register them now.
        this.registerFeedFollows();
        this.registerNotifications();
        if (site_info.cert_user_id) {
          this.user.loaded.then(() => {
            this.thread_store.load();
          });
        }
      } else if (site_info.event && site_info.event[0] === "file_done") {
        // Mail arrives through the node's channel events, never as a file of
        // this xite; a finished file only changes what the session reports.
        this.user.onSiteInfo(site_info);
      } else {
        this.user.onSiteInfo(site_info);
      }

      this.projector.scheduleRender();
      this.getLocalStorage();
      this.on_site_info.resolve();

      if (site_info.cert_user_id && !site_info.event) {
        this.user.loaded.then(() => {
          this.thread_store.load();
        });
      }
    }

    setServerInfo(server_info) {
      this.server_info = server_info;
      this.projector.scheduleRender();
    }
  }

  window.Page = new EpixMail();

})();
