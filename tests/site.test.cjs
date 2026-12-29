// Run with Chrome and playwright-core installed (see .github/workflows/ci.yml).
const assert = require("node:assert/strict");
const { test, before, after } = require("node:test");
const { chromium } = require("playwright-core");

let browser;
before(async () => { browser = await chromium.launch({ channel: "chrome" }); });
after(async () => { await browser?.close(); });

// Serve only the page under test and its local assets. No live HTTP or game server.
async function openPage(t, name, { reducedMotion, story } = {}) {
  const page = await browser.newPage({ reducedMotion, hasTouch: true });
  t.after(() => page.close());
  page.setDefaultTimeout(5000);
  await page.route("**/*", route => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/" + name || path.startsWith("/assets/")) {
      return route.fulfill({ path: "." + path });
    }
    if (story && path.startsWith("/stories/")) return route.fulfill({ body: story });
    return route.abort();
  });

  let socket;
  const sent = [];
  await page.routeWebSocket("**/*", ws => {
    socket = ws;
    ws.onMessage(message => sent.push(JSON.parse(message)));
    ws.send(JSON.stringify({ type: "render", lines: ["It's dark.\nDon't move."], wait_for_key: true }));
  });
  await page.goto("http://127.0.0.1:8080/" + name);
  return {
    page, sent,
    render: frame => socket.send(JSON.stringify({ type: "render", clear: true, ...frame })),
  };
}

test("a tap during the fade shows every line without acknowledging the opening", async t => {
  const { page, sent } = await openPage(t, "game.html");
  await page.waitForFunction(() => document.getAnimations().length > 0);
  await page.getByRole("button").tap();
  await page.getByText("Open your eyes.").waitFor();
  assert.equal(await page.locator("#voice span").last().evaluate(el => getComputedStyle(el).opacity), "1");
  assert.equal(await page.locator("#opening img").isVisible(), false);
  assert.deepEqual(sent, []);
});

test("reduced motion waits for a tap and only one acknowledgement can be in flight", async t => {
  const { page, sent, render } = await openPage(t, "play.html", { reducedMotion: "reduce" });
  const opening = page.getByRole("button");
  await page.waitForFunction(() => getComputedStyle(document.querySelector("button i")).opacity === "1");
  await opening.tap();
  await page.getByText("Open your eyes.").waitFor();
  assert.equal(await page.locator("#voice").innerText(), "It’s dark.\nDon’t move.");
  assert.deepEqual(sent, []);

  await opening.tap();
  await page.keyboard.press("Enter");
  render({ lines: ["The road."], prompt: "> " });
  await page.getByRole("textbox").waitFor();
  assert.deepEqual(sent, [{ type: "keypress" }]);
  assert.equal(await opening.count(), 0);
});

test("the automatic fade waits for a key and never replays on a later overlay", async t => {
  const { page, sent, render } = await openPage(t, "game.html");
  // Complete the browser's actual animations without a wall-clock sleep.
  await page.waitForFunction(() => document.getAnimations().length > 0);
  await page.evaluate(() => document.getAnimations().forEach(animation => animation.finish()));
  await page.getByText("Open your eyes.").waitFor();
  assert.deepEqual(sent, []);
  await page.keyboard.press("Space");
  render({ lines: ["The road."], prompt: "> " });
  const input = page.getByRole("textbox");
  await input.fill("map");
  await input.press("Enter");
  render({ lines: ["The path.", "*Back.*"], wait_for_key: true });
  await page.getByText("Back.", { exact: true }).waitFor();
  await page.keyboard.press("Enter");
  render({ lines: ["The road."], prompt: "> " });
  await input.waitFor();
  assert.deepEqual(sent, [{ type: "keypress" }, { type: "input", text: "map" }, { type: "keypress" }]);
});

test("reader punctuation respects emphasis, possessives and existing curly quotes", async t => {
  const story = `"It's *theirs*," she said. “The twins'?”\n\n*\n\n*"Don't."* <quiet>`;
  const { page } = await openPage(t, "no-further.html", { story });
  await page.locator("article hr").waitFor();
  assert.deepEqual(await page.locator("article p").allTextContents(), [
    "“It’s theirs,” she said. “The twins’?”", "“Don’t.” <quiet>",
  ]);
  assert.deepEqual(await page.locator("article em").allTextContents(), ["theirs", "“Don’t.”"]);
});

test("reduced motion leaves the wood standing still with every link in reach", async t => {
  const { page } = await openPage(t, "index.html", { reducedMotion: "reduce" });
  const trunk = () => page.locator(".t2").evaluate(el => getComputedStyle(el).transform);
  const before = await trunk();
  await page.evaluate(() => window.scrollTo(0, 300));
  await page.waitForFunction(() => window.scrollY === 300);
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
  assert.equal(await trunk(), before);
  assert.equal(await page.locator(".sign").evaluate(el => getComputedStyle(el).opacity), "1");
});

test("tabbing back to a link that faded on the walk returns the reader to it", async t => {
  const { page } = await openPage(t, "index.html");
  const opacity = value => page.waitForFunction(v => document.querySelector(".sign").style.opacity === v, value);
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await opacity("0");
  await page.getByRole("link", { name: "Read The Cabin" }).focus();
  await page.keyboard.press("Shift+Tab");
  await page.waitForFunction(() => window.scrollY === 0);
  await opacity("1");
  assert.equal(await page.evaluate(() => document.activeElement.textContent), "Stories");
});

for (const [name, steps] of [["index.html", 1.4], ["the-cabin.html", 0.75], ["no-further.html", 0.6]]) {
  test(`${name}: faded links ignore taps and work again on returning to the wood`, async t => {
    const { page } = await openPage(t, name, { story: "A quiet room.\n\n".repeat(100) });
    const link = page.locator(".sign a").first();
    const destination = new URL(await link.getAttribute("href"), page.url()).href;
    await page.route(destination, route => route.fulfill({ body: "Destination reached." }));
    const original = page.url();
    await page.evaluate(steps => window.scrollTo(0, steps * innerHeight * 0.96), steps);
    await page.waitForFunction(() => document.querySelector(".sign").style.opacity === "0");
    const { x, y, width, height } = await link.boundingBox();
    await page.touchscreen.tap(x + width / 2, y + height / 2);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
    assert.equal(page.url(), original);
    assert.equal(await page.locator(".sign a:focus").count(), 0);

    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForFunction(() => document.querySelector(".sign").style.opacity === "1");
    await link.tap();
    await page.waitForURL(destination);
  });
}

test("the cabin leaves every tree outside, including late arrivals", async t => {
  const { page } = await openPage(t, "index.html");
  await page.evaluate(() => window.scrollTo(0, innerHeight * 1.4));
  await page.locator(".trees").waitFor({ state: "hidden" });
  // A late CSS reveal must not bring the following tree into the cabin.
  await page.evaluate(() => document.getAnimations().filter(a =>
    a.effect.getComputedTiming().iterations !== Infinity).forEach(a => a.finish()));
  assert.equal(await page.locator(".other img").isVisible(), false);
  assert.equal(await page.locator(".prose").isVisible(), true);

  await page.evaluate(() => window.scrollTo(0, 0));
  await page.locator(".trees").waitFor({ state: "visible" });
  await page.evaluate(() => window.scrollTo(0, innerHeight * 1.4));
  await page.locator(".trees").waitFor({ state: "hidden" });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.locator(".trees").waitFor({ state: "visible" });
});

for (const name of ["the-cabin.html", "no-further.html"]) {
  test(`${name}: the visible Stories link accepts taps through the reading area's empty lead-in`, async t => {
    const { page } = await openPage(t, name, { story: "A quiet room.\n\n".repeat(100) });
    await page.route("**/stories.html", route => route.fulfill({ body: "Stories reached." }));
    await page.evaluate(() => window.scrollTo(0, innerHeight * 0.45));
    await page.waitForFunction(() => {
      const opacity = +document.querySelector(".sign").style.opacity;
      return opacity > 0.2 && opacity < 0.7;
    });
    const { x, y, width, height } = await page.locator(".sign a").boundingBox();
    await page.touchscreen.tap(x + width / 2, y + height / 2);
    await page.waitForURL("**/stories.html");
  });
}

test("a short window can scroll to every link on the stories page", async t => {
  const { page } = await openPage(t, "stories.html", { reducedMotion: "reduce" });
  await page.setViewportSize({ width: 568, height: 240 });
  for (const link of await page.getByRole("link").all()) {
    const { top, bottom } = await link.evaluate(el => {
      window.scrollTo(0, 0);
      const { top, bottom } = el.getBoundingClientRect();
      return { top, bottom: document.documentElement.scrollHeight - bottom };
    });
    assert.ok(top >= 0 && bottom >= 0, `${await link.textContent()} is cut off`);
  }
});
