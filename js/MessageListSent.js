(function() {

  // Sent: a flat list of my own messages (per-message rows, immutable keys).
  class MessageListSent extends MessageList {
    getRows() {
      return Page.thread_store.sent_rows;
    }

    // The private index has no per-message delete: a sent row's trash removes
    // the whole conversation from this device (the sealed pool records are
    // untouched), exactly like the trash on a thread row. Drop every sent row
    // of that conversation from the view at once.
    deleteMessage(message) {
      var row = message.row;
      Page.thread_store.sent_rows = Page.thread_store.sent_rows.filter(
        (r) => r.conv_id !== row.conv_id
      );
      Page.thread_store.deleteThread({conv_id: row.conv_id});
    }
  }

  window.MessageListSent = MessageListSent;

  // Outbox is a view of pending messages. Opening a row goes to the same
  // conversation as Sent. A local delete would not cancel a queued send.
  class MessageListOutbox extends MessageList {
    getRows() {
      return Page.thread_store.outbox_rows;
    }

    render() {
      var outbox = Page.user.outbox();
      if (Page.thread_store.outbox_error) {
        return h("div.list-empty", {key: "outbox-error"}, [
          h("div.empty-title", _("Couldn’t load Outbox")),
          h("a.link", {href: "?Outbox", onclick: Page.handleLinkClick}, _("Try again"))
        ]);
      }
      if (Page.user.session && Page.user.session.identity && outbox.pending_messages === undefined) {
        return h("div.list-empty", {key: "outbox-legacy"}, [
          h("span.icon.icon-outbox.empty-icon"),
          h("div.empty-title", _("Update EpixNet to see outgoing messages separately from device sync.")),
          h("a.link", {href: "?Sent", onclick: Page.handleLinkClick}, _("View Sent"))
        ]);
      }
      return h("div.outbox", {key: "outbox"}, [
        outbox.device_sync > 0 ? h("div.outbox-sync", {key: "sync", role: "status"}, [
          h("span.icon.icon-sync"),
          _("Syncing sent mail with your linked devices")
        ]) : null,
        super.render()
      ]);
    }
  }

  window.MessageListOutbox = MessageListOutbox;

})();
