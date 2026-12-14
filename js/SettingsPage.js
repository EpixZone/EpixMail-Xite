(function() {

  // Browser preferences belong to the account. The node owns a separate
  // per-xite background grant on this device. Never copy it into mail settings.
  class SettingsPage {
    constructor() {
      this.handleToggleNotifications = this.handleToggleNotifications.bind(this);
      this.handleToggleDesktop = this.handleToggleDesktop.bind(this);
      this.handleToggleMobile = this.handleToggleMobile.bind(this);
      this.mobile = null;
      this.request = 0;
      this.saving = false;
      this.notice = "";
    }

    update() {
      Page.projector.scheduleRender();
      if (this.saving) return;
      var request = ++this.request;
      this.notice = "";
      this.mobile = null;
      // Older wrappers may ignore an unknown command or return an error.
      // Neither should block the ordinary browser settings.
      try {
        Page.cmd("mobileNotificationStatus", [], (status) => {
          if (request !== this.request || !this.supported(status)) return;
          this.mobile = status;
          Page.projector.scheduleRender();
        });
      } catch (err) {
        // The optional command is unavailable on this node.
      }
    }

    supported(status) {
      return status && !status.error && status.supported === true &&
        typeof status.enabled === "boolean" &&
        Number.isSafeInteger(status.interval_minutes) && status.interval_minutes >= 0;
    }

    get(key, def) {
      var ls = Page.local_storage;
      if (!ls || ls[key] === undefined) return def;
      return ls[key];
    }

    setMaster(on) {
      Page.local_storage.notifications = on;
      Page.saveLocalStorage();
      Page.projector.scheduleRender();
    }

    handleToggleNotifications() {
      if (!Page.local_storage || this.saving) return false;
      var on = !this.get("notifications", true);
      if (!on && this.mobile && this.mobile.enabled) {
        // A failed revocation must not leave a live grant hidden behind "off".
        this.setMobile(false, true);
      } else {
        this.setMaster(on);
      }
      return false;
    }

    handleToggleDesktop() {
      if (!Page.local_storage || Page.local_storage.notifications === false) return false;
      var on = !this.get("desktop_notifications", true);
      Page.local_storage.desktop_notifications = on;
      Page.saveLocalStorage();
      if (on) {
        Page.fireWebNotification(_("Notifications on"), _("You'll be notified when new mail arrives."), null);
      }
      Page.projector.scheduleRender();
      return false;
    }

    handleToggleMobile() {
      if (!Page.local_storage || this.saving || !this.mobile) return false;
      // A pre-existing device grant can still be revoked if the account's
      // master preference was turned off elsewhere.
      if (!this.mobile.enabled && Page.local_storage.notifications === false) return false;
      this.setMobile(!this.mobile.enabled, false);
      return false;
    }

    setMobile(on, turnOffMaster) {
      var request = ++this.request;
      this.saving = true;
      this.notice = "";
      Page.projector.scheduleRender();
      var finish = (status) => {
        if (request !== this.request || !this.saving) return;
        clearTimeout(timeout);
        this.saving = false;
        if (!this.supported(status)) {
          this.notice = on
            ? _("Couldn’t confirm the change. Reopen Settings to check your choice.")
            : _("Couldn’t turn off background alerts. Please try again.");
        } else {
          this.mobile = status;
          if (status.enabled !== on) {
            this.notice = on ? _("Background alerts were not enabled.") : _("Background alerts are still on.");
          } else if (turnOffMaster && Page.local_storage) {
            this.setMaster(false);
          }
        }
        Page.projector.scheduleRender();
      };
      // A disconnected wrapper must not leave the controls permanently locked.
      var timeout = setTimeout(() => finish(null), 60000);
      try {
        Page.cmd("mobileNotificationSet", {enabled: on}, finish);
      } catch (err) {
        finish(null);
      }
    }

    // Stable keys and bound handlers let Maquette add the optional mobile row
    // without replacing an existing switch or losing keyboard focus.
    renderToggle(key, on, label, desc, handler, disabled) {
      return h("div.setting-row", {key: key, classes: {disabled: !!disabled}}, [
        h("div.setting-text", [
          h("div.setting-label", label),
          h("div.setting-desc", {id: key + "-desc"}, desc)
        ]),
        h("button.toggle", {
          type: "button",
          role: "switch",
          "aria-checked": String(!!on),
          "aria-label": label,
          "aria-describedby": key + "-desc",
          "aria-disabled": String(!!disabled),
          disabled: !!disabled,
          classes: {on: on, disabled: !!disabled},
          onclick: handler
        }, h("span.toggle-knob"))
      ]);
    }

    renderMobile(master) {
      if (!this.mobile) return null;
      var minutes = this.mobile.interval_minutes;
      var interval = minutes === 0 ? _("Background sync is off.") :
        minutes === 1 ? _("Sync interval is 1 minute.") :
        _("Sync interval is {minutes} minutes.").replace("{minutes}", String(minutes));
      var desc = !master && this.mobile.enabled
        ? _("This device still has permission. Turn it off here to stop background alerts.")
        : _("Get a private alert even when Mail is closed. The sender and message stay hidden.");
      return [
        this.renderToggle("background", this.mobile.enabled,
          _("Background alerts on this device"), desc, this.handleToggleMobile,
          !Page.local_storage || this.saving || (!master && !this.mobile.enabled)),
        h("div.settings-sync", [
          h("strong", interval), " ",
          minutes === 0
            ? _("Set an interval in EpixNet Config to receive alerts.")
            : _("Change it in EpixNet Config. Your phone may delay checks."),
          " ", _("Allow notifications for EpixNet in system settings.")
        ]),
        h("div.settings-feedback", {role: "status"},
          this.saving ? _("Waiting for EpixNet…") : this.notice)
      ];
    }

    render() {
      var notif_on = this.get("notifications", true);
      var desktop_on = this.get("desktop_notifications", true);
      var perm = (typeof Notification !== "undefined" && Notification.permission) || "default";
      return h("div.SettingsPage", [
        h("h1.page-title", _("Settings")),
        h("section.settings-section", [
          h("h2.settings-heading", _("Notifications")),
          this.renderToggle("master", notif_on,
            _("New-mail notifications"),
            this.mobile ? _("Allow alerts when new mail arrives.") :
              _("Alert me on the dashboard, the nav icon and the tray when new mail arrives."),
            this.handleToggleNotifications, this.saving),
          this.renderToggle("browser", notif_on && desktop_on,
            this.mobile ? _("Browser pop-ups") : _("Desktop & mobile pop-ups"),
            this.mobile ? _("Show the sender and a preview while Mail is open.") :
              _("Also show a system notification pop-up. Needs notification permission."),
            this.handleToggleDesktop, !notif_on),
          (notif_on && desktop_on && perm === "denied")
            ? h("div.settings-note", _("Pop-ups are blocked in your browser. Allow notifications for this site to receive them."))
            : null,
          this.renderMobile(notif_on)
        ])
      ]);
    }
  }

  Object.assign(SettingsPage.prototype, LogMixin);
  window.SettingsPage = SettingsPage;

})();
