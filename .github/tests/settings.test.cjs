const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const status = (enabled, minutes = 15) => ({supported: true, enabled, interval_minutes: minutes});

function fixture(master = true) {
  const commands = [];
  const timers = new Set();
  const Page = {
    user: {session: null},
    local_storage: {notifications: master, desktop_notifications: false},
    projector: {scheduleRender() {}},
    saves: 0, previews: 0,
    cmd(name, params, reply) { commands.push({name, params: JSON.parse(JSON.stringify(params)), reply}); },
    saveLocalStorage() { this.saves++; },
    fireWebNotification() { this.previews++; }
  };
  const context = vm.createContext({
    Page, _: s => s,
    setTimeout(fn) { timers.add(fn); return fn; },
    clearTimeout(fn) { timers.delete(fn); }
  });
  context.window = context;
  for (const script of ["lib/maquette", "utils/LogMixin", "SettingsPage"]) {
    vm.runInContext(readFileSync(path.join(__dirname, "../../js", script + ".js"), "utf8"), context);
  }
  context.h = context.maquette.h;
  const settings = new context.SettingsPage();
  settings.update();
  function row(key) {
    const entry = settings.render().children[1].children.find(child => child.properties && child.properties.key === key);
    return entry && entry.children[1].properties;
  }
  return {Page, settings, row, commands, timers};
}

test("old nodes, malformed responses and desktop retain both browser controls", () => {
  for (const response of [null, {error: "unknown"}, {supported: false}, {supported: true, enabled: "false", interval_minutes: 1}]) {
    const {Page, commands, settings, row} = fixture();
    assert.equal(row("background"), undefined);
    assert.equal(commands[0].name, "mobileNotificationStatus");
    assert.deepEqual(commands[0].params, []);
    commands[0].reply(response);
    assert.equal(row("background"), undefined);
    assert.equal(row("browser")["aria-label"], "Desktop & mobile pop-ups");
    row("browser").onclick();
    assert.equal(Page.previews, 1);
    row("master").onclick();
    assert.equal(row("browser").disabled, true);
    assert.equal(commands.length, 1);
    Page.cmd = () => { throw new Error("unsupported"); };
    settings.update();
    assert.equal(row("background"), undefined);
  }
});

test("explicit opt-in is per device, waits for confirmation and never enables browser previews", () => {
  const {Page, commands, settings, row, timers} = fixture();
  commands[0].reply(status(false, 0));
  assert.match(JSON.stringify(settings.render()), /Background sync is off/);
  assert.equal(row("browser")["aria-label"], "Browser pop-ups");
  assert.equal(commands.length, 1);
  const click = row("background").onclick;
  click();
  click();
  assert.equal(row("background").disabled, true);
  assert.equal(row("background")["aria-checked"], "false");
  assert.equal(commands.length, 2);
  assert.equal(commands[1].name, "mobileNotificationSet");
  assert.deepEqual(commands[1].params, {enabled: true});
  commands[1].reply(status(true, 1));
  assert.match(JSON.stringify(settings.render()), /Sync interval is 1 minute/);
  assert.equal(row("background").onclick, click);
  assert.equal(row("background")["aria-checked"], "true");
  assert.equal(timers.size, 0);
  assert.deepEqual(Page.local_storage, {notifications: true, desktop_notifications: false});
  assert.equal(Page.previews, 0);
  assert.equal(Page.saves, 0);
  click();
  assert.deepEqual(commands[2].params, {enabled: false});
  commands[2].reply(status(false));
  assert.equal(row("background")["aria-checked"], "false");
});

test("master off revokes the grant first and never silently restores it", () => {
  const {Page, commands, row} = fixture();
  commands[0].reply(status(true));
  row("master").onclick();
  assert.equal(Page.saves, 0);
  assert.deepEqual(commands[1].params, {enabled: false});
  commands[1].reply({error: "request failed"});
  assert.equal(row("master")["aria-checked"], "true");
  assert.equal(row("background")["aria-checked"], "true");
  row("master").onclick();
  commands[2].reply(status(false));
  assert.equal(Page.local_storage.notifications, false);
  assert.equal(row("background").disabled, true);
  row("background").onclick();
  row("master").onclick();
  assert.equal(row("background")["aria-checked"], "false");
  assert.equal(commands.length, 3);
});

test("master off prevents grants and permits revoking an earlier device grant", () => {
  const {commands, row, settings} = fixture(false);
  commands[0].reply(status(false));
  row("background").onclick();
  assert.equal(commands.length, 1);
  settings.update();
  commands[1].reply(status(true));
  row("background").onclick();
  assert.deepEqual(commands[2].params, {enabled: false});
  commands[2].reply(status(false));
  assert.equal(row("background").disabled, true);
});

test("declines, failures, timeouts and stale replies cannot claim consent", () => {
  const {commands, settings, row, timers} = fixture();
  settings.update();
  commands[1].reply(status(false));
  commands[0].reply(status(true));
  assert.equal(row("background")["aria-checked"], "false");
  for (const response of [status(false), {error: "Private failure details"}, null]) {
    row("background").onclick();
    commands.at(-1).reply(response);
    assert.ok(settings.notice);
    assert.doesNotMatch(settings.notice, /Private/);
    assert.equal(row("background")["aria-checked"], "false");
    assert.equal(row("background").disabled, false);
  }
  row("background").onclick();
  [...timers][0]();
  commands.at(-1).reply(status(true));
  assert.equal(row("background")["aria-checked"], "false");
  assert.equal(row("master").disabled, false);
});
