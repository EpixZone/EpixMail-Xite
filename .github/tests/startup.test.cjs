const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const { EpixFrame } = require("../../js/lib/epixframe.js");
const { prerequisites } = require("../../content.json");
const source = readFileSync(path.join(__dirname, "../../js/EpixMail.js"), "utf8");
const xid = "epix1xauthduuyn63k6kj54jzgp4l8nnjlhrsyaku8c";

// Exercise the bundled EpixFrame dependency checks with only the wrapper,
// rendering and mail services stubbed out.
function setup() {
  const calls = [];
  const requested = [];
  const ui = { "#MailTryAgain": {}, "#MailRetry": { hidden: true }, "#MailStatus": {} };
  const node = { status: "ready", content: { prerequisites } };
  class Frame extends EpixFrame {
    cmd(name, params, callback) {
      calls.push(name);
      if (name === "xitePrerequisite") {
        requested.push({ ...params });
        if (node.pending) return node.pending;
        return { address: params.address, status: node.status };
      }
      const result = name === "siteInfo" ? { content: node.content } : {};
      if (callback) return callback(result);
      return Promise.resolve(result);
    }
  }
  class Stub {}
  const context = vm.createContext({
    EpixFrame: Frame, Deferred: Stub, ThreadStore: Stub, User: Stub, AbortController,
    Channel: class { constructor() { calls.push("Channel"); } },
    MessageCreate: Stub, MessageLists: Stub, MessageThread: Stub, ContactsPage: Stub, SettingsPage: Stub, Shell: Stub,
    SharedFiles: { installPaste: () => calls.push("paste") },
    maquette: { createProjector() { calls.push("projector"); return { replace() {}, scheduleRender() {} }; } },
    setInterval: () => calls.push("timer"), loadLanguage() {}, document: {}, base: { href: "mail/?Sent" },
    $: id => ui[id], _: label => label
  });
  context.window = context;
  vm.runInContext(source, context);
  const page = context.Page;
  page.route = url => calls.push("route " + url);
  page.setSiteInfo = () => calls.push("setSiteInfo");
  return { page, calls, requested, node, status: ui["#MailStatus"], retry: ui["#MailRetry"], button: ui["#MailTryAgain"] };
}

test("Mail waits for xID and ignores early events, then opens the latest route once", async () => {
  assert.deepEqual(prerequisites[0], { address: xid, required: true, title: "xID" });
  assert.equal(prerequisites[1].title, "Epix Lockr");
  assert.equal(prerequisites[1].required, false);
  const { page, node, requested, calls } = setup();
  assert.deepEqual(calls, []);
  let ready;
  node.pending = new Promise(resolve => { ready = resolve; });
  const attempt = page.onOpenWebsocket();
  await new Promise(setImmediate);
  page.onOpenWebsocket();
  page.onRequest("channelEvent", { params: { type: "setup" } });
  page.onRequest("setSiteInfo", { params: {} });
  page.onRequest("wrapperPopState", { params: { state: { url: "Inbox" } } });
  page.onRequest("wrapperPopState", { params: { href: "mail/?Archived" } });
  assert.deepEqual(requested, [{ address: xid, download: true }]);
  assert.equal(page.channel, undefined);
  assert.equal(page.projector, undefined);
  assert.ok(!calls.some(call => call === "setSiteInfo" || call.startsWith("route")));
  ready({ address: xid, status: "ready" });
  await attempt;
  assert.ok(calls.indexOf("Channel") < calls.indexOf("route Archived"));
  const session = page.channel;
  page.message_create.body = "unsent text";
  page.onCloseWebsocket();
  await page.onOpenWebsocket();
  assert.equal(page.message_create.body, "unsent text");
  assert.equal(page.channel, session);
  for (const call of ["Channel", "projector", "timer", "paste", "route Archived", "xitePrerequisite"]) {
    assert.equal(calls.filter(value => value === call).length, 1);
  }
  assert.equal(calls.filter(call => call === "setSiteInfo").length, 2);
});

test("a declined download stays paused until retry and wrapper errors do not open mail", async () => {
  const { page, node, requested, status, button, retry, calls } = setup();
  node.status = "declined";
  await page.onOpenWebsocket();
  assert.equal(retry.hidden, false);
  assert.match(status.textContent, /approve the download/);
  assert.equal(page.projector, undefined);
  page.onCloseWebsocket();
  assert.equal(button.disabled, true);
  await page.onOpenWebsocket();
  assert.equal(button.disabled, false);
  assert.equal(requested.length, 1);
  node.pending = Promise.reject(new Error("wrapper failure"));
  await button.onclick();
  assert.match(status.textContent, /Could not load xID/);
  assert.equal(page.channel, undefined);
  node.pending = null;
  node.status = "ready";
  await button.onclick();
  assert.equal(retry.hidden, true);
  assert.ok(calls.includes("route Sent"));
});

test("an older root listing only the optional Lockr cannot skip required xID startup", async () => {
  const { page, node, requested, status, button } = setup();
  node.content = { prerequisites: prerequisites.slice(1) };
  await page.onOpenWebsocket();
  assert.match(status.textContent, /Update Epix Mail/);
  assert.deepEqual(requested, []);
  assert.equal(page.channel, undefined);
  node.content = { prerequisites };
  await button.onclick();
  assert.ok(page.channel);
  assert.deepEqual(requested, [{ address: xid, download: true }]);
});

test("a disconnected startup cannot complete over a new socket", async () => {
  const { page, node, calls } = setup();
  let ready;
  node.pending = new Promise(resolve => { ready = resolve; });
  const stale = page.onOpenWebsocket();
  await new Promise(setImmediate);
  page.onCloseWebsocket();
  node.pending = null;
  await page.onOpenWebsocket();
  ready({ address: xid, status: "ready" });
  await stale;
  assert.equal(calls.filter(call => call === "projector").length, 1);
});
