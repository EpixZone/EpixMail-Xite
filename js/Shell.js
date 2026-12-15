(function() {

  // App chrome: desktop rail, mobile top bar + bottom nav + compose FAB,
  // the account block and the compose modal. Mirrors EpixPost's Shell.
  class Shell {
    constructor() {
      this.handleComposeClick = this.handleComposeClick.bind(this);
      this.handleAccountRailClick = this.handleAccountRailClick.bind(this);
      this.handleAccountTopClick = this.handleAccountTopClick.bind(this);
      this.handleSettingsClick = this.handleSettingsClick.bind(this);
      this.handleFolderMenuClick = this.handleFolderMenuClick.bind(this);
      this.handleBackClick = this.handleBackClick.bind(this);
      this.renderNavItem = this.renderNavItem.bind(this);
      this.render = this.render.bind(this);
      this.menu_account_rail = new Menu();
      this.menu_account_top = new Menu();
      this.menu_folder = new Menu();
    }

    handleComposeClick() {
      if (!Page.site_info || !Page.site_info.cert_user_id) {
        Page.cmd("wrapperNotification", ["info", _("Connect an xID to send mail")]);
        return false;
      }
      if (!Page.user.publickey) {
        Page.cmd("wrapperNotification", ["info", _("Your channel keys are still being published, one moment")]);
        return false;
      }
      Page.message_create.show();
      return false;
    }

    handleSelectUserClick() {
      Page.cmd("certXid", []);
      return false;
    }

    // Switch this xite to another held identity (per xite: other xites keep
    // theirs). The node answers with a cert_changed siteInfo that resets the
    // page to the new inbox.
    selectIdentity(auth) {
      Page.cmd("identitySelect", {auth_address: auth}, function() {});
      return false;
    }

    handleSettingsClick() {
      Page.navigate("?Settings");
      return false;
    }

    // One menu entry per xID. An xID linked from several computers is
    // several identities on this node, but every message to the xID reaches
    // each of them, so they are one account to the user: keep the identity
    // in use, else the first one held.
    static accountsOf(identities, current) {
      var accounts = [];
      for (var i = 0; i < identities.length; i++) {
        var identity = identities[i];
        var held = accounts.findIndex(function(other) { return other.xid === identity.xid; });
        if (held < 0) accounts.push(identity);
        else if (identity.auth_address === current) accounts[held] = identity;
      }
      return accounts;
    }

    buildAccountMenu(menu) {
      menu.items = [];
      var current = Page.site_info && Page.site_info.auth_address;
      var identities = Shell.accountsOf((Page.site_info && Page.site_info.identities) || [], current);
      if (Page.site_info && Page.site_info.cert_user_id) {
        menu.items.push([_("Settings"), this.handleSettingsClick]);
      }
      // Every account this node holds; the one in use is marked.
      for (var i = 0; i < identities.length; i++) {
        (function(shell, identity) {
          var label = (identity.auth_address === current ? "\u2713 " : "") + _("Use ") + identity.xid;
          menu.items.push([label, function() { return shell.selectIdentity(identity.auth_address); }]);
        })(this, identities[i]);
      }
      if (identities.length && Page.site_info.cert_user_id) {
        menu.items.push([_("Read as a visitor"), function() { return Page.shell.selectIdentity(""); }]);
      }
      menu.items.push([identities.length ? _("Link another identity") : _("Connect your xID"), this.handleSelectUserClick]);
    }

    handleAccountRailClick() {
      this.buildAccountMenu(this.menu_account_rail);
      this.menu_account_rail.toggle();
      return false;
    }

    handleAccountTopClick() {
      this.buildAccountMenu(this.menu_account_top);
      this.menu_account_top.toggle();
      return false;
    }

    // Mobile: the top bar title doubles as a folder switcher, so Archived
    // and Junk stay reachable without a 6-slot bottom nav
    handleFolderMenuClick() {
      var menu = this.menu_folder;
      menu.items = [];
      var items = this.getNavItems(true);
      for (var i = 0; i < items.length; i++) {
        (function(item) {
          menu.addItem(item.title, function() {
            Page.navigate(item.href);
            return false;
          }, Page.shell.isActive(item.id));
        })(items[i]);
      }
      menu.toggle();
      return false;
    }

    handleBackClick() {
      Page.navigate("?" + (Page.last_folder_url || "Inbox"));
      return false;
    }

    isActive(id) {
      if (Page.view === "contacts") return id === "contacts";
      if (Page.view === "thread" || Page.view === "settings") return false;
      return Page.message_lists.active === Page.message_lists[id];
    }

    getNavItems(full) {
      var items = [
        {id: "inbox", title: _("Inbox"), href: "?Inbox", icon: "icon-inbox", badge: Page.thread_store.unreadCount()},
        {id: "starred", title: _("Starred"), href: "?Starred", icon: "icon-star"}
      ];
      if (full) {
        items.push({id: "archived", title: _("Archived"), href: "?Archived", icon: "icon-archive"});
        items.push({id: "junk", title: _("Junk"), href: "?Junk", icon: "icon-junk"});
      }
      items.push({id: "sent", title: _("Sent"), href: "?Sent", icon: "icon-sent"});
      items.push({id: "contacts", title: _("Contacts"), href: "?Contacts", icon: "icon-users"});
      return items;
    }

    renderNavItem(item) {
      return h("a.nav-item", {
        key: item.id,
        href: item.href,
        title: item.title,
        onclick: Page.handleLinkClick,
        classes: {active: this.isActive(item.id)}
      }, [
        h("span.icon." + item.icon),
        h("span.nav-label", item.title),
        item.badge ? h("span.badge", String(item.badge)) : null
      ]);
    }

    getTitle() {
      if (Page.view === "thread") return _("Conversation");
      if (Page.view === "contacts") return _("Contacts");
      if (Page.view === "settings") return _("Settings");
      return _(Page.message_lists.active.title);
    }

    renderRailAccount() {
      var name, detail;
      if (!Page.site_info) return h("div.rail-account.empty");
      if (Page.site_info.cert_user_id) {
        name = Page.site_info.cert_user_id.replace(/@.*$/, "");
        detail = Page.user.formatQuota() || Page.site_info.cert_user_id;
      } else {
        name = _("Visitor");
        detail = _("Select your account");
      }
      var xid = Crypto.normalizeXid(Page.user.getMyXid());
      return h("div.rail-account-wrap", [
        h("a.rail-account", {
          href: "#Account",
          title: name,
          onclick: Page.returnFalse,
          onmousedown: this.handleAccountRailClick
        }, [
          xid ? Page.renderXidAvatar(xid, 34) : h("span.avatar.letter", "?"),
          h("div.rail-account-info", [
            h("span.name", name),
            h("span.address", detail)
          ])
        ]),
        this.menu_account_rail.render(".menu-account")
      ]);
    }

    // What the node knows about a send, and no more: it keeps the message in
    // a durable queue and hands it to the network when another node is
    // reachable. Nothing tells it that a recipient got or opened a message,
    // so no wording here may say so. The line is visible exactly while that
    // queue is non-empty.
    renderOutboxNote() {
      var s = Page.user.session;
      if (!s) return null;
      // Nodes after 0.7.0 also count my messages that wait for a recipient's
      // keys and those that did not reach a recipient. Each has the names
      // and its actions in its thread; the Sent list marks them.
      var outbox = (s.identity && s.identity.outbox) || {};
      var lines = [];
      if (s.outbox_pending) {
        lines.push(h("div", {
          key: "queued",
          title: s.outbox_error || _("It goes out as soon as another node is reachable")
        }, [s.outbox_pending === 1
          ? _("1 message waiting to go out")
          : s.outbox_pending + " " + _("messages waiting to go out")]));
      }
      if (outbox.waiting_bundle) {
        lines.push(h("div", {
          key: "waiting",
          title: _("A recipient's keys have expired. The message is sent when they publish new ones.")
        }, [outbox.waiting_bundle === 1
          ? _("1 message waiting for a recipient's keys")
          : outbox.waiting_bundle + " " + _("messages waiting for a recipient's keys")]));
      }
      if (outbox.failed) {
        lines.push(h("div", {key: "failed"}, [
          h("a", {href: "?Sent", onclick: Page.handleLinkClick}, outbox.failed === 1
            ? _("1 message was not sent to everyone")
            : outbox.failed + " " + _("messages were not sent to everyone"))
        ]));
      }
      if (!lines.length) return null;
      return h("div.rail-outbox-note", {key: "outbox-note"}, lines);
    }

    // Another computer is using this identity (a restored backup, a copied
    // data folder). This computer keeps reading the mail it can still open
    // and publishes no keys until the user chooses.
    renderHoldNote() {
      var hold = Page.user.setupHold && Page.user.setupHold();
      if (!hold) return null;
      var retired = hold === "retired";
      return h("div.rail-outbox-note", {key: "hold-note"}, [
        retired
          ? _("This computer is retired for this identity. It shows the mail it can still open; new mail goes to your other computer.")
          : _("Another computer is using this identity. New mail may go to it and not to this one."),
        h("br"),
        h("a", {href: "#UseThisComputer", onclick: this.handleUseThisComputer}, _("Use this computer")),
        retired ? null : " \u00b7 ",
        retired ? null : h("a", {href: "#Retire", onclick: this.handleRetireComputer}, _("Retire this computer"))
      ]);
    }

    handleUseThisComputer() {
      Page.user.answerHold(true);
      return false;
    }

    handleRetireComputer() {
      Page.user.answerHold(false);
      return false;
    }

    renderRail() {
      return h("div.rail", [
        h("a.rail-logo", {href: "?Inbox", onclick: Page.handleLinkClick}, [
          h("img", {src: "img/logo.svg", alt: ""}),
          h("span.logo-text", _("Epix Mail"))
        ]),
        h("a.button.button-submit.rail-compose", {
          href: "#Compose",
          title: _("New message"),
          onclick: this.handleComposeClick
        }, [
          h("span.icon.icon-compose"),
          h("span.rail-compose-label", _("Compose"))
        ]),
        this.renderOutboxNote(),
        this.renderHoldNote(),
        h("nav.rail-nav", this.getNavItems(true).map(this.renderNavItem)),
        h("div.rail-spacer"),
        this.renderRailAccount()
      ]);
    }

    renderTopbar() {
      var xid = Crypto.normalizeXid(Page.user.getMyXid());
      return h("div.topbar", [
        Page.view === "thread"
          ? h("a.icon.icon-back.topbar-back", {href: "#Back", title: _("Back"), onclick: this.handleBackClick})
          : h("a.topbar-logo", {href: "?Inbox", onclick: Page.handleLinkClick},
              h("img", {src: "img/logo.svg", alt: "Epix Mail"})),
        h("div.topbar-title-wrap", [
          h("a.topbar-title", {
            href: "#Folders",
            onclick: Page.returnFalse,
            onmousedown: this.handleFolderMenuClick
          }, [
            this.getTitle(),
            h("span.caret", " ▾")
          ]),
          this.menu_folder.render(".menu-topbar-title")
        ]),
        h("div.topbar-account", [
          h("a.topbar-avatar", {
            href: "#Account",
            title: _("Account"),
            onclick: Page.returnFalse,
            onmousedown: this.handleAccountTopClick
          }, [xid ? Page.renderXidAvatar(xid, 36) : h("span.avatar.letter", "?")]),
          this.menu_account_top.render(".menu-topbar")
        ])
      ]);
    }

    render() {
      return h("div#Shell", [
        this.renderRail(),
        this.renderTopbar(),
        h("nav.bottomnav", this.getNavItems(false).map(this.renderNavItem)),
        h("a.fab", {
          href: "#Compose",
          title: _("New message"),
          onclick: this.handleComposeClick
        }, h("span.icon.icon-compose")),
        Page.message_create.render()
      ]);
    }
  }

  Object.assign(Shell.prototype, LogMixin);
  window.Shell = Shell;

})();
