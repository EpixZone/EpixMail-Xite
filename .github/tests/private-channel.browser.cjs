// node --test .github/tests/private-channel.browser.cjs with Playwright Chromium
const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");
const tools = process.env.EPIX_BROWSER_TEST_TOOLS;
const {chromium} = require(tools ? path.join(tools, "playwright") : "playwright");
const root = path.resolve(__dirname, "../..");

async function openInbox(browser, width) {
  const page = await browser.newPage({viewport:{width, height:820}, isMobile:width < 500});
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin !== "http://localhost") {
      errors.push("Unexpected request to " + url.origin);
      return route.abort();
    }
    if (url.pathname === "/") return route.fulfill({path:path.join(__dirname, "private-channel.html")});
    if (url.pathname.endsWith("/avatar.png")) return route.fulfill({path:path.join(root, "img/favicon.png")});
    if (!/^\/(index\.html|(?:css|js|img)\/[\w./-]+)$/.test(url.pathname)) return route.abort();
    return route.fulfill({path:path.join(root, url.pathname)});
  });
  await page.goto("http://localhost/?auto=1");
  await page.locator("#result[data-status]").waitFor();
  assert.deepEqual(errors, []);
  assert.match(await page.locator("#result").innerText(), /^PASS/);
  return {page, errors};
}

test("the bundled frame delivers private inbox events and catches up on reconnect", async t => {
  const browser = await chromium.launch({executablePath:process.env.EPIX_CHROMIUM_PATH});
  t.after(() => browser.close());
  for (const width of [390, 1280]) {
    const {page} = await openInbox(browser, width);
    await page.close();
  }
});

async function paste(page, editor, target) {
  await page.evaluate(text => navigator.clipboard.writeText(text), "http://127.0.0.1:42231/" + target);
  await editor.click();
  await editor.press("Control+v");
  assert.equal(await editor.inputValue(), "epix://" + target);
}

test("compose and replies paste portable Lockr links and only opened mail loads the local photo", async t => {
  const browser = await chromium.launch({executablePath:process.env.EPIX_CHROMIUM_PATH});
  t.after(() => browser.close());
  const {page, errors} = await openInbox(browser, 1280);
  page.setDefaultTimeout(5000);
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"], {origin:"http://localhost"});
  const app = page.frameLocator("iframe");
  const photo = await page.evaluate(() => frame().EpixAvatar.profileAddress) +
    "/data/users/alice.epix/avatar.png?sha512=" + "a".repeat(64);
  const address = "epix18c9p9yndy6yrnjweq98t7yv7629xvauesc08vg9uykh7eye4adzssg3m5n";
  const file = address + "/?file=" + "f".repeat(32);
  await app.locator(".rail-compose").click();
  await paste(page, app.locator(".MessageCreate textarea.body"), photo);
  assert.equal(await page.evaluate(() => frame().Page.message_create.body), "epix://" + photo);
  await app.locator(".composer-close").click();

  const body = "![Photo](http://127.0.0.1:42231/" + photo + ")\nepix://" + file + "\n![tracker](https://example.org/tracker.png)";
  await page.evaluate(body => mailTest.receive("Shared file", body), body);
  const row = app.locator(".thread-row").filter({hasText:"Shared file"});
  await row.waitFor();
  const media = () => page.evaluate(() => mailTest.media);
  assert.deepEqual(await media(), []);
  await row.click();

  await app.locator(".thread-message-body img.lockr-picture").scrollIntoViewIfNeeded();
  const image = app.locator(".thread-message-body img.lockr-picture[src]");
  await image.evaluate(img => img.decode());
  assert.equal(await image.getAttribute("src"), "http://localhost/" + photo);
  await paste(page, app.locator("textarea.reply-body"), file);
  assert.equal(await page.evaluate(() => frame().Page.message_thread.reply_body), "epix://" + file);
  const read = {cmd:"publicFileGet", params:{url:"epix://" + photo, prepare_only:true}};
  assert.deepEqual(await media(), [read]);
  await app.locator(".lockr-toggle").click();
  await app.locator(".lockr-status").filter({hasText:"Access was not granted"}).waitFor();
  assert.deepEqual(await media(), [read, {cmd:"corsPermission", params:[address]}]);
  assert.deepEqual(errors, []);
});

test("pasting a clipboard image in mail waits for Lockr and never sends the draft", async t => {
  const browser = await chromium.launch({executablePath:process.env.EPIX_CHROMIUM_PATH});
  t.after(() => browser.close());
  const {page, errors} = await openInbox(browser, 1280);
  page.setDefaultTimeout(5000);
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"], {origin:"http://localhost"});
  const app = page.frameLocator("iframe");
  const link = "epix://epix1x8g58j92atv2qt8g3akakh6vufu95ps2v9vvfs/?file=" + "5".repeat(32);
  await app.locator(".rail-compose").click();
  const editor = app.locator(".MessageCreate textarea.body");
  await editor.fill("My note");
  await page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    const blob = await new Promise(resolve => canvas.toBlob(resolve));
    await navigator.clipboard.write([new ClipboardItem({"image/png": blob})]);
    const app = frame().Page;
    app.openPicker = () => {
      const {port1, port2} = new MessageChannel();
      window.picker = port2;
      port2.onmessage = ({data}) => {
        if (data.type === "request") window.fileTypes = data.files.map(file => file.type);
      };
      port2.postMessage({type:"ready"});
      return port1;
    };
    app.message_create.isFilled = () => true;
    app.user.sendMessage = () => { window.sent = true; };
  });
  await editor.press("Control+v");
  await page.waitForFunction(() => window.fileTypes);
  assert.deepEqual(await page.evaluate(() => fileTypes), ["image/png"]);
  await page.evaluate(() => frame().Page.message_create.handleSendClick());
  assert.equal(await page.evaluate(() => !!window.sent), false);
  await page.evaluate(link => picker.postMessage({type:"result", links:[link]}), link);
  await page.waitForFunction(link => frame().Page.message_create.body.includes(link), link);
  assert.equal(await editor.inputValue(), "My note\n" + link);
  assert.equal(await page.evaluate(() => !!window.sent), false);
  assert.equal(await app.locator(".MessageCreate .epix-attach").count(), 1);
  assert.deepEqual(errors, []);
});
