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
  const routes = { line: [], tags: [], prepare: [], unexpected: [] };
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
      await (await visible(f.page, fields + '[type="submit"]')).click();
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
  console.log("PASS: isolated 8 paths × 2 viewports, 3 fallback modes, host/JS GTM checks");
} finally { await browser.close(); }
