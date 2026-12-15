const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const tick = () => new Promise(resolve => setImmediate(resolve));
const pending = (msg_id, fields = {}) => ({
  msg_id, conv_id: "abc", members: '["alice.epix","bob.epix"]',
  subject: "Draft " + msg_id, body: "Text", queued: true, ...fields
});

function mailbox(summary, page = () => []) {
  const calls = [];
  const timers = new Set();
  const Page = {
    view: "list",
    projector: {scheduleRender() {}},
    renderXidAvatar() { return null; },
    navigate(url) { this.url = url; },
    cmd(cmd, [args], reply) {
      calls.push([cmd, args]);
      if (cmd === "channelSessionInfo") {
        reply({outbox_pending: summary.queued, identity: {xid: "alice.epix", outbox: summary}});
      } else if (cmd === "channelOutbox") {
        Promise.resolve(page(args)).then(messages => reply({messages}));
      } else {
        throw new Error("Unexpected command " + cmd);
      }
    }
  };
  const ui = vm.createContext({
    Page, _: s => s, LogMixin: {}, Menu: class {}, Animation: {},
    setTimeout(fn) { timers.add(fn); return fn; },
    clearTimeout(fn) { timers.delete(fn); }
  });
  ui.window = ui;
  for (const script of ["lib/maquette", "utils/Deferred", "utils/Crypto", "utils/Time",
      "Channel", "User", "ThreadStore", "Message", "MessageList", "MessageListThreads",
      "MessageListSent", "SearchBar", "MessageLists", "MessageThread", "Shell"]) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, "../../js", script + ".js"), "utf8"), ui);
  }
  ui.h = ui.maquette.h;
  Page.channel = new ui.Channel(Page);
  Page.user = new ui.User();
  Page.thread_store = new ui.ThreadStore();
  Page.message_lists = new ui.MessageLists();
  Page.message_thread = new ui.MessageThread();
  Page.shell = new ui.Shell();
  Page.message_lists.setActive("outbox");
  return {Page, calls, timers, list: Page.message_lists.active, store: Page.thread_store};
}

test("16 device copies and a ratchet update add no Outbox messages on either navigation bar", async () => {
  const {Page, list, calls} = mailbox({queued: 17, pending_messages: 0, device_sync: 16});
  await tick();
  for (const full of [false, true]) {
    const nav = Page.shell.getNavItems(full);
    const item = nav[nav.findIndex(i => i.id === "sent") + 1];
    assert.equal(item.href, "?Outbox");
    assert.equal(item.badge, 0);
    assert.doesNotMatch(JSON.stringify(Page.shell.renderNavItem(item)), /span.badge/);
  }
  const rendered = JSON.stringify(list.render());
  assert.match(rendered, /Syncing sent mail/);
  assert.match(rendered, /Outbox is empty/);
  assert.deepEqual(calls.map(c => c[0]), ["channelSessionInfo"]);
});

test("queued and waiting messages open the conversation and clear after a peer acknowledgment", async () => {
  const summary = {queued: 18, device_sync: 16, waiting_bundle: 1, pending_messages: 2};
  const {Page, list, timers, calls} = mailbox(summary, () => [
    pending(12), pending(8, {queued: false, waiting: ["bob.epix"]})
  ]);
  await tick();
  assert.equal(Page.shell.getNavItems(true).find(i => i.id === "outbox").badge, 2);
  const rendered = JSON.stringify(list.render());
  assert.match(rendered, /Queued/);
  assert.match(rendered, /Waiting for keys/);
  assert.doesNotMatch(rendered, /icon-trash/);
  assert.equal(list.messages.length, 2);
  list.messages[0].handleListClick();
  assert.equal(Page.url, "?Thread/abc");
  assert.equal(Page.message_thread.pending_target, 12);
  assert.equal(Page.message_thread.getVisibleMessages({thread_messages: Array(15)}).hidden, 0);
  assert.deepEqual(calls.map(c => c[0]), ["channelSessionInfo", "channelOutbox"]);
  Object.assign(summary, {queued: 16, pending_messages: 0, waiting_bundle: 0});
  const poll = [...timers][0];
  timers.delete(poll);
  poll();
  await tick();
  assert.match(JSON.stringify(list.render()), /Outbox is empty/);
  assert.equal(list.messages.length, 0);
  assert.equal(list.getRows().length, 0);
});

test("an old node's combined transport count is never presented as outgoing mail", async () => {
  const {Page, calls, list} = mailbox({queued: 16});
  await tick();
  assert.equal(Page.shell.getNavItems(false).find(i => i.id === "outbox").badge, undefined);
  assert.match(JSON.stringify(list.render()), /Update EpixNet/);
  assert.deepEqual(calls.map(c => c[0]), ["channelSessionInfo"]);
});

test("Outbox search reads later pending pages independently of Sent", async () => {
  const rows = Array.from({length: 53}, (_, i) => pending(100 - i));
  const {Page, calls, store, list} = mailbox({pending_messages: 53},
    ({offset, limit}) => rows.slice(offset, offset + limit));
  await tick();
  assert.equal(list.getRows().length, 50);
  assert.equal(store.outbox_more, true);
  Page.message_lists.search_bar.handleInput({target: {value: "Draft 48"}});
  await tick();
  assert.deepEqual(Array.from(list.applySearch(list.getRows()), m => m.msg_id), [48]);
  assert.equal(store.outbox_more, false);
  assert.equal(store.nolimit, false);
  assert.deepEqual(calls.slice(1).map(c => [c[0], c[1].offset]), [
    ["channelOutbox", 0], ["channelOutbox", 0], ["channelOutbox", 50]
  ]);
});

test("a stale page cannot refill a drained Outbox or cross an identity switch", async () => {
  const replies = [];
  const summary = {pending_messages: 1};
  const {Page, store, timers} = mailbox(summary, () => new Promise(resolve => replies.push(resolve)));
  await tick();
  summary.pending_messages = 0;
  Page.user.onSiteInfo(null);
  await tick();
  replies.shift()([pending(1)]);
  await tick();
  assert.equal(store.outbox_rows.length, 0);
  summary.pending_messages = 1;
  Page.user.onSiteInfo(null);
  await tick();
  Page.user.resetIdentity();
  store.reset();
  replies.shift()([pending(2)]);
  await tick();
  assert.equal(store.outbox_rows.length, 0);
  assert.equal(Page.user.session, null);
  assert.equal(timers.size, 0);
});

test("reopening Outbox drops old rows and ignores a late session response", async () => {
  const {Page, list} = mailbox({pending_messages: 1}, () => [pending(9)]);
  await tick();
  assert.match(JSON.stringify(list.render()), /Draft 9/);
  const sessions = [];
  Page.channel.sessionInfo = () => new Promise(resolve => sessions.push(resolve));
  const callbacks = [];
  Page.user.onSiteInfo(null, info => callbacks.push(info));
  Page.message_lists.setActive("outbox");
  assert.match(JSON.stringify(list.render()), /Loading Outbox/);
  sessions[1]({identity: {outbox: {pending_messages: 0}}});
  await tick();
  sessions[0]({identity: {outbox: {pending_messages: 1}}});
  await tick();
  assert.deepEqual(callbacks, [null]);
  assert.match(JSON.stringify(list.render()), /Your Outbox is empty/);
  assert.equal(list.getRows().length, 0);
});

test("an unavailable list can be retried and is never described as empty", async () => {
  let rows = null;
  const {Page, list} = mailbox({pending_messages: 1}, () => rows);
  await tick();
  assert.match(JSON.stringify(list.render()), /Try again/);
  rows = [pending(8)];
  Page.message_lists.setActive("outbox");
  await tick();
  assert.match(JSON.stringify(list.render()), /Draft 8/);
});
