// node --test .github/tests/private-channel.browser.cjs with Playwright Chromium
const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");
const tools = process.env.EPIX_BROWSER_TEST_TOOLS;
const {chromium} = require(tools ? path.join(tools, "playwright") : "playwright");
const root = path.resolve(__dirname, "../..");

test("the bundled frame delivers private inbox events and catches up on reconnect", async t => {
  const browser = await chromium.launch({executablePath:process.env.EPIX_CHROMIUM_PATH});
  t.after(() => browser.close());
  for (const width of [390, 1280]) {
    const page = await browser.newPage({viewport:{width, height:820}, isMobile:width < 500});
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/*", route => {
      const url = new URL(route.request().url());
      if (url.origin !== "http://localhost") return route.abort();
      if (url.pathname === "/") return route.fulfill({path:path.join(__dirname, "private-channel.html")});
      if (!/^\/(index\.html|(?:css|js|img)\/[\w./-]+)$/.test(url.pathname)) return route.abort();
      return route.fulfill({path:path.join(root, url.pathname)});
    });
    await page.goto("http://localhost/?auto=1");
    await page.locator("#result[data-status]").waitFor();
    assert.deepEqual(errors, []);
    assert.match(await page.locator("#result").innerText(), /^PASS/);
    await page.close();
  }
});
