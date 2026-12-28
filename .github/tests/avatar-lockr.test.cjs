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
    Text: { toColor: () => "navy" }, URL, atob, setTimeout, clearTimeout
  });
  const script = name => readFileSync(path.join(__dirname, "../../js", name + ".js"), "utf8");
  vm.runInContext(script("lib/epix-avatar"), context);
  context.EpixAvatar = context.window.EpixAvatar;
  context.h = context.maquette.h;
  vm.runInContext(script("EpixMail").replace("window.Page.createProjector();", ""), context);
  const page = context.window.Page;
  page.xid_profiles = {};
  page.cmd = (command, params, reply) => { calls.push({ command, params, reply }); };
  const element = { style: {}, getAttribute(name) { return this[name]; },
    setAttribute(name, value) { this[name] = value; }, removeAttribute(name) { delete this[name]; } };
  function render(avatar) {
    page.xid_profiles["alice.epix"] = { avatar };
    const row = page.renderXidAvatar("alice.epix", 36);
    Object.assign(element, row.properties);
    row.properties.afterUpdate(element);
    return row;
  }
  return { calls, element, render, address: context.EpixAvatar.profileAddress };
}

test("a mail contact uses its xID Lockr PNG and ignores an older revision", async () => {
  const { address, calls, element, render } = setup();
  const url = "epix://" + address + "/data/users/alice.epix/avatar.png?sha512=";
  const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
  render(url + "a".repeat(64));
  await new Promise(setImmediate);
  render(url + "b".repeat(64));
  await new Promise(setImmediate);
  assert.deepEqual(calls.map(call => call.command), ["publicFileGet", "publicFileGet"]);
  assert.equal(calls[1].params.url, url + "b".repeat(64));
  calls[1].reply(png);
  calls[0].reply(null);
  await new Promise(setImmediate);
  assert.equal(element.style.backgroundImage, 'url("data:image/png;base64,' + png + '")');
  assert.equal(element["data-avatar-missing"], undefined);
  render(url + "bad");
  await new Promise(setImmediate);
  assert.equal(element["data-avatar-missing"], "");
  assert.equal(element["data-avatar-initial"], "A");
  assert.equal(element.style.backgroundImage, "");
  assert.equal(calls.length, 2);
  assert.deepEqual([...render("").text], ["A"]);
  assert.equal(element["data-avatar-missing"], undefined);
});
