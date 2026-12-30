const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const file = "epix18c9p9yndy6yrnjweq98t7yv7629xvauesc08vg9uykh7eye4adzssg3m5n/?file=" + "f".repeat(32);
const local = "http://127.0.0.1:42231/";

function mail() {
  const mounts = [];
  const app = vm.createContext({
    location: {pathname: "/mail/"}, LogMixin: {}
  });
  app.window = app;
  for (const name of ["lib/epixframe", "lib/marked.min", "lib/epix-avatar", "lib/epix-files", "utils/SharedFiles", "utils/Text", "Channel", "Message", "MessageThread"]) {
    vm.runInContext(readFileSync(path.join(__dirname, "../../js", name + ".js"), "utf8"), app);
  }
  app.SharedFiles.mount = node => mounts.push(node);
  const photo = app.EpixAvatar.profileAddress + "/data/users/alice.epix/avatar.png?sha512=" + "a".repeat(64);
  return {app, mounts, photo};
}

test("new mail and replies send portable bodies to the node without changing subjects or code", async () => {
  const {app, mounts, photo} = mail();
  const calls = [];
  const channel = new app.Channel({
    cmd(name, params, reply) { calls.push([name, ...params]); reply({}); }
  });
  const code = "`" + local + file + "`";
  await channel.send(["bob"], local + file, local + photo + " " + code);
  await channel.send(["bob"], "Re: hello", "[file](" + local + file + ")", "thread");
  assert.deepEqual(calls, [
    ["channelSend", ["bob.epix"], local + file, "epix://" + photo + " " + code],
    ["channelSend", ["bob.epix"], "Re: hello", "[file](epix://" + file + ")", "thread"]
  ]);
  assert.equal(mounts.length, 0);
});

test("only opened messages mount previews and legacy mail stays unchanged", () => {
  const {app, mounts, photo} = mail();
  const body = "![A & B](" + local + photo + ")\n" + local + file;
  const row = Object.freeze({folder: "sent", msg_id: 5, body});
  const preview = {};
  new app.Message(null, row).renderBodyPreview(preview);
  assert.equal(preview.textContent, body.replace("\n", " ").slice(0, 120));
  assert.equal(mounts.length, 0);

  const node = {};
  new app.MessageThread().getBodyRenderer(row)(node);
  assert.deepEqual(mounts, [node]);
  assert.ok(node.innerHTML.includes('<a href="epix://' + photo + '">A &amp; B</a>'));
  assert.ok(node.innerHTML.includes("epix://" + file));
  assert.ok(!node.innerHTML.includes(local));
  assert.equal(row.body, body);
});

test("password links in image syntax stay links in an opened message", () => {
  const {app} = mail();
  const link = file + "&share=v1." + "A".repeat(118);
  const html = app.Text.renderMarked("![Private](" + local + link + ")", {sanitize: true});
  assert.ok(html.includes('<a href="epix://' + link.replace("&", "&amp;") + '">Private</a>'));
  assert.doesNotMatch(html, /<img/);
});

test("Markdown keeps external images and invalid Lockr links inert", () => {
  const {app, photo} = mail();
  const body = "![tracker](https://example.org/pixel.png) ![bad](epix://" + photo + "b) " +
    "![report](epix://" + file + ") [ordinary](https://example.org/)";
  const html = app.Text.renderMarked(body, {sanitize: true});
  assert.doesNotMatch(html, /<img/i);
  assert.ok(html.includes("<code>![tracker](https://example.org/pixel.png)</code>"));
  assert.ok(html.includes("<code>![bad](epix://" + photo + "b)</code>"));
  assert.ok(html.includes('<a href="epix://' + file + '">report</a>'));
  assert.ok(html.includes('<a href="https://example.org/">ordinary</a>'));
});
