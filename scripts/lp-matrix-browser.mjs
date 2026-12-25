import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { extname, join, normalize, resolve, sep } from "node:path";
import puppeteer from "puppeteer-core";

const base = "https://candidate-fixture.invalid";
const prod = "https://www.xusen.pro";
const out = resolve("out");
const token = "HY-ABCDEFG234";
const sample = ["FIXTURE NAME", "0900000000", "SYNTHETIC NOTES"];
const cases = [
  ["ac-repair", "ac_repair", "repair-not-cold"],
  ["ac-cleaning", "ac_cleaning", "cleaning-split"],
  ["ac-installation", "ac_installation", "install-split"],
  ["commercial-ac", "commercial_ac", "commercial-ac-office"],
];
const types = { ".html": "text/html", ".css": "text/css", ".js": "application/javascript", ".json": "application/json", ".svg": "image/svg+xml", ".ico": "image/x-icon", ".webp": "image/webp", ".woff2": "font/woff2" };
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_PATH || "/usr/bin/chromium",
  headless: true,
  args: ["--disable-background-networking", "--disable-dev-shm-usage", "--no-sandbox",
    "--host-resolver-rules=MAP * ~NOTFOUND", "--disable-features=MediaRouter"],
});
const pause = (ms) => new Promise((done) => setTimeout(done, ms));
const visible = async (page, selector) => page.waitForSelector(selector, { visible: true, timeout: 5000 });
async function setup(width, { js = true, action = 200, origin = base } = {}) {
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  const event = [];
  const routes = { line: [], lineRequests: [], tags: [], prepare: [], unexpected: [] };
  await page.setJavaScriptEnabled(js);
  await page.setViewport({ width, height: 900, isMobile: width < 600, hasTouch: width < 600 });
  if (width < 600) await page.setUserAgent("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1");
  if (js) {
    await page.exposeFunction("__captureEvent", (value) => event.push(value));
    await page.evaluateOnNewDocument(() => {
      window.dataLayer = [];
      const push = window.dataLayer.push.bind(window.dataLayer);
      window.dataLayer.push = (...values) => {
        for (const value of values) void window.__captureEvent(value);
        return push(...values);
      };
      document.addEventListener("click", (ev) => {
        if (ev.target?.closest?.("a[href^='tel:']")) ev.preventDefault();
      });
    });
  }
  await page.setRequestInterception(true);
  page.on("request", async (req) => {
    try {
      const url = new URL(req.url());
      if (url.hostname === "www.googletagmanager.com") {
        routes.tags.push(url.href);
        return await req.respond({ status: 200, contentType: "application/javascript", body: "" });
      }
      if (url.hostname === "line.me") {
        routes.line.push(url.href);
        const detail = {
          url: url.href, pathname: url.pathname, hasQuery: !!url.search,
          method: req.method(), resourceType: req.resourceType(),
          navigation: req.isNavigationRequest(), mainFrame: req.frame() === page.mainFrame(),
        };
        routes.lineRequests.push(detail);
        // A browser may fetch an icon after the intercepted document loads.
        // Fully intercept it too, never mistake it for a second inquiry/navigation.
        if (isExactLineFavicon(detail)) return await req.respond({ status: 204, body: "" });
        return await req.respond({ status: 200, contentType: "text/html", body: "<p>Isolated LINE handoff, never sent</p>" });
      }
      if (url.origin !== origin) {
        routes.unexpected.push(url.origin);
        return await req.abort();
      }
      if (url.pathname.startsWith("/api/")) {
        if (url.pathname !== "/api/line/prepare" || req.method() !== "POST") {
          return await req.respond({ status: 200, contentType: "application/json", body: '{"ok":true}' });
        }
        routes.prepare.push(req.postData());
        if (action === "timeout") return await new Promise((done) => setTimeout(done, 3300)).then(() => req.abort().catch(() => {}));
        return await req.respond({ status: action, contentType: "application/json",
          body: action === 200 ? JSON.stringify({ status: "prepared", lead_token: token }) : '{"error":"TEST_ONLY"}' });
      }
      const location = normalize(join(out, decodeURIComponent(url.pathname), url.pathname.endsWith("/") ? "index.html" : ""));
      if (!location.startsWith(out + sep)) return await req.abort();
      try {
        const bytes = await readFile(location);
        return await req.respond({ status: 200, contentType: types[extname(location)] || "application/octet-stream", body: bytes });
      } catch { return await req.respond({ status: 404, body: "fixture not found" }); }
    } catch { if (!req.isInterceptResolutionHandled()) await req.abort().catch(() => {}); }
  });
  return { page, context, event, routes, origin };
}
const mainPhone = "main a[href^='tel:']";
const sticky = "div.md\\:hidden.fixed.bottom-0";
const go = async ({ page, origin }, uri) => {
  await page.goto(origin + uri, { waitUntil: "networkidle0", timeout: 10000 });
  await visible(page, "h1");
};
const wait = async (fn) => {
  for (let i = 0; i < 100; i++) { if (fn()) return fn(); await pause(50); }
  assert.ok(fn(), "expected isolated evidence to arrive");
};
const dataEvent = (events, kind, service) => events.find((candidate) => candidate.event === kind && candidate.service_type === service);
const prefix = "https://line.me/R/oaMessage/%40451vpomq/?";
function isLineMainDocument(request) {
  return request.navigation === true && request.mainFrame === true
    && request.resourceType === "document" && request.method === "GET";
}
function isExactLineFavicon(request) {
  return request.navigation === false && request.method === "GET"
    && request.url === "https://line.me/favicon.ico" && request.pathname === "/favicon.ico"
    && request.hasQuery === false && ["image", "other"].includes(request.resourceType);
}
function lineResourceReceipt(requests) {
  return requests.map(({ pathname, hasQuery, method, resourceType, navigation, mainFrame }) =>
    ({ pathname, hasQuery, method, resourceType, navigation, mainFrame }));
}
function assertOneLineHandoff(requests, intendedUrl) {
  const documents = requests.filter(isLineMainDocument);
  const other = requests.filter(request => !isLineMainDocument(request));
  assert.deepEqual(documents.map(request => request.url), [intendedUrl],
    "exactly one intercepted main-frame LINE document handoff, never a real sent message");
  assert.ok(other.length <= 1 && other.every(isExactLineFavicon),
    "only one optional exact non-navigation browser favicon may accompany the handoff: "
      + JSON.stringify(lineResourceReceipt(other)));
}
// The prior host-only counter could not distinguish a true navigation from a
// browser's automatic icon fetch. Exercise both accept cases and fail closed
// on a duplicate real navigation, iframe navigation, and other LINE resource.
{
  const intendedUrl = prefix + "ANONYMOUS_FIXTURE";
  const document = { url: intendedUrl, pathname: new URL(intendedUrl).pathname,
    hasQuery: true, method: "GET", resourceType: "document", navigation: true, mainFrame: true };
  const icon = { url: "https://line.me/favicon.ico", pathname: "/favicon.ico",
    hasQuery: false, method: "GET", resourceType: "other", navigation: false, mainFrame: true };
  assertOneLineHandoff([document], intendedUrl);
  assertOneLineHandoff([document, icon], intendedUrl);
  assert.throws(() => assertOneLineHandoff([document, document], intendedUrl), /exactly one intercepted main-frame/);
  assert.throws(() => assertOneLineHandoff([document, { ...document, mainFrame: false }], intendedUrl), /only one optional exact/);
  assert.throws(() => assertOneLineHandoff([document, { ...icon, url: "https://line.me/favicon.ico?extra=1", hasQuery: true }], intendedUrl), /only one optional exact/);
  assert.throws(() => assertOneLineHandoff([document, icon, icon], intendedUrl), /only one optional exact/);
}
const noLeaks = ({routes,event}) => {
  assert.equal(routes.tags.length, 0, "preview must have zero production GTM calls");
  for (const item of sample) {
    assert.ok(!JSON.stringify(event).includes(item));
    assert.ok(!JSON.stringify(routes.prepare).includes(item));
  }
  assert.ok(!JSON.stringify(event).includes(token));
};
try {
  for (const width of [390, 1280]) for (const [root, norm, form] of cases) for (const dir of ["lp", "services"]) {
    const uri = "/" + dir + "/" + root + "/";
    const f = await setup(width);
    try {
      await go(f, uri + (root === "commercial-ac" ? "?area=pingtung&service=invalid-test" : "?service=invalid-test"));
      assert.equal(await f.page.$eval('link[rel="canonical"]', (el) => el.href), prod + uri);
      const initial = await f.page.$eval('#contact-section form select[name="service"]', (el) => el.value);
      assert.equal(initial, dir === "lp" ? root : form, uri);
      if (root === "commercial-ac") {
        const titleBefore = await f.page.title();
        await f.page.evaluate(() => window.dispatchEvent(new CustomEvent("areaChanged", { detail: "kaohsiung" })));
        await pause(200);
        assert.equal(await f.page.title(), titleBefore);
        assert.equal(await f.page.$eval('link[rel="canonical"]', (el) => el.href), prod + uri);
      }
      const phone = width < 600 ? sticky + " a[href^='tel:']" : mainPhone;
      await (await visible(f.page, phone)).click();
      await wait(() => dataEvent(f.event, "phone_click_attempt", norm));
      if (width < 600) {
        const link = await visible(f.page, sticky + " a[href*='line.me']");
        await link.click();
        const reply = await wait(() => f.routes.line.find((x) => x.startsWith(prefix)));
        assert.equal(decodeURIComponent(reply.slice(prefix.length)).split(token).length, 2);
      } else {
        const link = await visible(f.page, "main a[href*='line.me']");
        await link.click();
        const qr = await visible(f.page, "[data-line-qr-value]");
        const value = await qr.evaluate((el) => el.getAttribute("data-line-qr-value"));
        assert.ok(value.startsWith(prefix));
        assert.equal(decodeURIComponent(value.slice(prefix.length)).split(token).length, 2);
        await f.page.keyboard.press("Escape");
      }
      await wait(() => dataEvent(f.event, "line_contact_attempt", norm));
      await go(f, uri);
      const fields = "#contact-section form ";
      await f.page.type(fields + '[name="name"]', sample[0]);
      await f.page.type(fields + '[name="phone"]', sample[1]);
      await f.page.type(fields + '[name="message"]', sample[2]);
      // Puppeteer may consider an intersecting element visible even when a fixed
      // mobile overlay receives the pointer. Make the intended real tap provable;
      // never use DOM click() to bypass hit testing or relax the event assertion.
      const submit = await visible(f.page, fields + '[type="submit"]');
      await submit.evaluate(button => button.scrollIntoView({ block: "center", inline: "center", behavior: "instant" }));
      const hit = await submit.evaluate(button => {
        const rect = button.getBoundingClientRect();
        return !button.disabled && button.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
      });
      assert.equal(hit, true, "form submit center must be an actual pointer hit target");
      await submit.click();
      await wait(() => f.event.find((e) => e.event === "line_contact_attempt" && e.contact_method === "form_copy_open_line" && e.service_type === norm));
      if (width === 1280) {
        const qr = await visible(f.page, "[data-line-qr-value]");
        const value = decodeURIComponent(await qr.evaluate((el) => el.getAttribute("data-line-qr-value")));
        for (const item of sample) assert.ok(!value.includes(item));
      } else {
        await wait(() => f.routes.line.some((url) => decodeURIComponent(url).includes(sample[2])));
      }
      noLeaks(f);
      console.log("PASS", width, uri);
    } finally { await f.context.close(); }
  }
  // The contact route is not one of the eight service/LP routes. Exercise its
  // actual ContactForm DOM with a valid synthetic choice and a real pointer.
  // All requests are intercepted in setup(); LINE is never contacted.
  for (const width of [390, 1280]) {
    const f = await setup(width);
    try {
      await go(f, "/contact/");
      const copy = await f.page.evaluate(() => document.body.innerText);
      assert.ok(copy.includes("填寫後會整理成 LINE 訊息，請在 LINE 按『傳送』，需求才會送達。"));
      assert.ok(copy.includes("歡迎透過 LINE 或電話提出需求；安排以實際回覆及排程為準。"));
      assert.doesNotMatch(copy, /我們收到後會主動與您聯繫|技師團隊將儘速與您對接/u);
      assert.equal(await f.page.$eval('main form select[name="service"]', el => el.value), "");
      assert.equal(f.routes.prepare.length, 0, "viewing contact must not create a prepared inquiry");
      assert.equal(f.routes.line.length, 0, "viewing contact must not attempt LINE");
      const fields = "main form ";
      await f.page.type(fields + '[name="name"]', sample[0]);
      await f.page.type(fields + '[name="phone"]', sample[1]);
      assert.deepEqual(await f.page.select(fields + '[name="service"]', "ac-repair"), ["ac-repair"]);
      await f.page.type(fields + '[name="message"]', sample[2]);
      assert.equal(await f.page.$eval("main form", form => form.checkValidity()), true);
      assert.equal(f.routes.prepare.length, 0, "filling must not create a prepared inquiry");
      assert.equal(f.routes.line.length, 0, "filling must not attempt LINE");
      const submit = await visible(f.page, fields + '[type="submit"]');
      await submit.evaluate(button => button.scrollIntoView({ block: "center", inline: "center", behavior: "instant" }));
      const hit = await submit.evaluate(button => {
        const rect = button.getBoundingClientRect();
        return !button.disabled && button.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
      });
      assert.equal(hit, true, "contact submit must receive the real pointer");
      await submit.click();
      const attempt = await wait(() => f.event.find(e => e.event === "line_contact_attempt" && e.contact_method === "form_copy_open_line" && e.service_type === "ac_repair"));
      assert.equal(attempt.prepare_status, "success");
      assert.equal(f.routes.prepare.length, 1, "one anonymous preparation, not a sent inquiry");
      if (width === 1280) {
        assert.equal(attempt.handoff_type, "desktop_qr");
        const qr = await visible(f.page, "[data-line-qr-value]");
        const value = await qr.evaluate(el => el.getAttribute("data-line-qr-value"));
        assert.ok(value.startsWith(prefix));
        const message = decodeURIComponent(value.slice(prefix.length));
        assert.equal(message.split(token).length, 2);
        assert.ok(message.includes("冷氣維修"));
        for (const item of sample) assert.ok(!message.includes(item), "desktop QR must contain no synthetic contact fields");
        const preparedCopy = await f.page.evaluate(() => document.body.innerText);
        assert.ok(preparedCopy.includes("請確認後按送出") || preparedCopy.includes("請確認訊息內容後按「送出」"));
        assert.equal(f.routes.line.length, 0, "opening a QR is not an external LINE request");
      } else {
        assert.equal(attempt.handoff_type, "oa_message");
        const lineUrl = await wait(() => f.routes.line.find(url => url.startsWith(prefix)));
        const message = decodeURIComponent(lineUrl.slice(prefix.length));
        assert.equal(message.split(token).length, 2);
        for (const item of sample) assert.ok(message.includes(item), "synthetic local mobile handoff text");
        // Verify completion of the actual intercepted document, wait for any
        // browser auxiliary resources, and preserve the strict single handoff.
        await f.page.waitForFunction(() => document.body?.textContent?.includes("Isolated LINE handoff, never sent"), { timeout: 5000 });
        await f.page.waitForNetworkIdle({ idleTime: 500, timeout: 5000 });
        console.log("CONTACT LINE RESOURCES", JSON.stringify(lineResourceReceipt(f.routes.lineRequests)));
        assert.equal(new URL(f.page.url()).href, new URL(lineUrl).href, "final intercepted LINE document");
        assertOneLineHandoff(f.routes.lineRequests, lineUrl);
      }
      assert.equal(f.routes.prepare.length, 1, "one anonymous preparation after handoff");
      assert.equal(f.event.filter(e => e.event === "line_contact_attempt" && e.contact_method === "form_copy_open_line").length,
        1, "one contact form attempt, never duplicated");
      noLeaks(f);
      assert.ok(!f.event.some(e => /^(?:conversion|purchase|lead_created|generate_lead|form_submit_success)$/u.test(String(e.event))), "no fabricated success conversion");
      console.log("PASS contact form", width, "explicit copy / anonymous prepare / mocked LINE or private QR / no real delivery");
    } finally { await f.context.close(); }
  }
  for (const action of [429, 500, "timeout"]) {
    const f = await setup(390, { action });
    try {
      await go(f, "/lp/ac-repair/");
      await (await visible(f.page, sticky + " a[href*='line.me']")).click();
      await wait(() => f.routes.line.find((url) => url.includes("/R/ti/p/")));
      assert.ok(f.event.some((item) => item.prepare_status === "fail" && item.handoff_type === "profile_fallback"));
      noLeaks(f);
    } finally { await f.context.close(); }
  }
  for (const [origin, js, tags] of [[prod,true,1],[base,true,0],[base,false,0]]) {
    const f = await setup(1280, { origin, js });
    try {
      await go(f, "/");
      assert.equal(f.routes.tags.length, tags);
    } finally { await f.context.close(); }
  }
  console.log("PASS: isolated 8 paths × 2 viewports, contact form × 2 viewports, 3 fallback modes, host/JS GTM checks");
} finally { await browser.close(); }
