const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

function setup() {
  const calls = [];
  const context = vm.createContext({
    window: { parent: {}, EpixFrame: class {} },
    maquette: { h: (selector, properties, text) => ({ selector, properties, text }) },
    Text: { toColor: () => "navy" }, URL, Event, atob, setTimeout, clearTimeout
  });
  const script = name => readFileSync(path.join(__dirname, "../../js", name + ".js"), "utf8");
  vm.runInContext(script("lib/epix-avatar"), context);
  context.EpixAvatar = context.window.EpixAvatar;
  context.h = context.maquette.h;
  vm.runInContext(script("EpixMail").replace("window.Page.createProjector();", ""), context);
  const page = context.window.Page;
  page.xid_profiles = {};
  page.cmd = (command, params, reply) => {
    if (command === "wrapperAvatarThumbnailVersion") return reply({ version: 1, origin: "http://127.0.0.1:42231" });
    calls.push({ command, params, reply });
  };
  function render(avatar, xid = "alice.epix") {
    page.xid_profiles[xid] = { avatar };
    return page.renderXidAvatar(xid, 36);
  }
  return { calls, render, address: context.EpixAvatar.profileAddress };
}

function mountPhoto(row) {
  const [photo] = row.text;
  assert.equal(row.selector, "span.avatar");
  assert.equal(photo.selector, "img");
  const image = {
    style: {}, parentElement: { toggleAttribute(key, value) { this[key] = value; } },
    setAttribute(name, value) { this[name] = value; },
    getAttribute(name) { return this[name]; },
    removeAttribute(name) { delete this[name]; },
    dispatchEvent(event) { photo.properties.onerror({ type: event.type, target: this }); }
  };
  photo.properties.afterCreate(image, null, "img", photo.properties);
  photo.properties.afterUpdate(image, null, "img", photo.properties);
  return image;
}

test("mail contacts use native Lockr image addresses and keep revisions and group members separate", async () => {
  const { address, calls, render } = setup();
  const path = "/data/users/alice.epix/avatar.png?sha512=";
  const url = "epix://" + address + path;
  const old = render(url + "a".repeat(64));
  const first = mountPhoto(old);
  await new Promise(setImmediate);
  const next = render(url + "b".repeat(64));
  assert.notEqual(next.properties.key, old.properties.key);
  assert.notEqual(next.properties.key, render(url + "b".repeat(64), "bob.epix").properties.key);
  const current = mountPhoto(next);
  await new Promise(setImmediate);
  assert.deepEqual(calls.map(call => call.command), ["publicFileGet", "publicFileGet"]);
  assert.equal(calls[1].params.url, url + "b".repeat(64));
  assert.equal(calls[1].params.prepare_only, true);
  calls[1].reply(true);
  calls[0].reply(null);
  await new Promise(setImmediate);
  assert.equal(current.src, "http://127.0.0.1:42231/" + address + path + "b".repeat(64));
  assert.equal(current.parentElement["data-avatar-missing"], undefined);
  assert.equal(first.parentElement["data-avatar-missing"], true);
  const invalid = render(url + "bad");
  const missing = mountPhoto(invalid);
  await new Promise(setImmediate);
  assert.equal(missing.parentElement["data-avatar-missing"], true);
  assert.equal(invalid.properties["data-avatar-initial"], "A");
  assert.equal(calls.length, 2);
  assert.deepEqual([...render("").text], ["A"]);
  const external = render("https://example.org/avatar.png");
  assert.equal(external.properties["data-avatar-url"], "https://example.org/avatar.png");
  assert.equal(external.text.length, 0);
});
