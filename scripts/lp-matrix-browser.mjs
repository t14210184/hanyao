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
  const consoleEntries = [];
  const consolePending = [];
  page.on("console", message => {
    consoleEntries.push(message.text());
    // Chromium console.text may be a generic JSHandle; inspect serializable argument values too.
    consolePending.push(Promise.all(message.args().map(arg => arg.jsonValue().catch(() => arg.toString())))
      .then(args => consoleEntries.push(JSON.stringify(args))).catch(() => consoleEntries.push(message.text())));
  });
  page.on("pageerror", error => consoleEntries.push(error.message));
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
        routes.unexpected.push(url.href);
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
  return { page, context, event, routes, origin, consoleEntries, consolePending };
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
const noLeaks = async ({routes,event,consoleEntries,consolePending}) => {
  await Promise.all(consolePending);
  assert.equal(routes.tags.length, 0, "preview must have zero production GTM calls");
  for (const item of sample) {
    assert.ok(!JSON.stringify(event).includes(item));
    assert.ok(!JSON.stringify(routes.prepare).includes(item));
    for (const encoded of [item, encodeURIComponent(item), encodeURIComponent(item).replace(/%20/g, "+")]) {
      assert.ok(!JSON.stringify(consoleEntries).includes(encoded), "fixture PII in browser console");
      assert.ok(!JSON.stringify(routes.unexpected).includes(encoded), "fixture PII in blocked external request");
    }
  }
  assert.ok(!JSON.stringify(event).includes(token));
  assert.ok(!JSON.stringify(consoleEntries).includes(token), "HY token in browser console");
  assert.ok(!JSON.stringify(routes.unexpected).includes(token), "HY token in blocked external request");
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
        // Verify hero and sticky separately; navigation resets in-flight UI state.
        const hero = await visible(f.page, "main a[href*='line.me']");
        let priorLines = f.routes.line.length;
        let priorEvents = f.event.length;
        await hero.click();
        const heroReply = await wait(() => f.routes.line.slice(priorLines).find(x => x.startsWith(prefix)));
        assert.equal(decodeURIComponent(heroReply.slice(prefix.length)).split(token).length, 2);
        await wait(() => dataEvent(f.event.slice(priorEvents), "line_contact_attempt", norm));
        await go(f, uri);
        priorLines = f.routes.line.length;
        priorEvents = f.event.length;
        const link = await visible(f.page, sticky + " a[href*='line.me']");
        await link.click();
        const reply = await wait(() => f.routes.line.slice(priorLines).find((x) => x.startsWith(prefix)));
        await wait(() => dataEvent(f.event.slice(priorEvents), "line_contact_attempt", norm));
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
      await noLeaks(f);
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
      await noLeaks(f);
    } finally { await f.context.close(); }
  }
  // Real same tab/session browser storage and production tracking code; only wall clock is synthetic.
  const cross = await setup(390);
  try {
    const t0 = Date.now();
    await cross.page.evaluateOnNewDocument((start) => {
      const original = Date.now.bind(Date);
      Date.now = () => Number(sessionStorage.getItem("qa_fixture_clock_ms") || start) || original();
    }, t0);
    await go(cross, "/lp/ac-repair/");
    const clickPhone = async () => (await visible(cross.page, sticky + " a[href^='tel:']")).click();
    const phones = () => cross.event.filter(e => e.event === "phone_click_attempt");
    await clickPhone();
    await wait(() => phones().length === 1);
    await cross.page.evaluate(t => sessionStorage.setItem("qa_fixture_clock_ms", String(t)), t0 + 29000);
    await go(cross, "/services/ac-cleaning/");
    await clickPhone();
    await pause(300);
    assert.equal(phones().length, 1, "same session across pages, within 30 seconds");
    await cross.page.evaluate(t => sessionStorage.setItem("qa_fixture_clock_ms", String(t)), t0 + 31000);
    await go(cross, "/lp/ac-installation/");
    await clickPhone();
    await wait(() => phones().length === 2);
    assert.equal(phones()[1].service_type, "ac_installation");
    await noLeaks(cross);
    console.log("PASS same tab cross-page phone dedupe (29s blocked, 31s accepted)");
  } finally { await cross.context.close(); }

  // All 40 real FAQ panels; keyboard activation, accessibility, full answers, hidden focus.
  const faqPaths = ["/services/ac-installation/", "/services/commercial-ac/",
    ...["chiller-system","factory-ac","maintenance-contract","office-ac","restaurant-retail","vrf-vrv"].map(s => "/services/commercial-ac/" + s + "/")];
  let totalFaq = 0;
  for (const uri of faqPaths) {
    const f = await setup(390);
    try {
      await go(f, uri);
      const handles = await f.page.$$('button[aria-controls*="-answer-"][aria-expanded]');
      assert.equal(handles.length, uri === faqPaths[0] || uri === faqPaths[1] ? 8 : 4, uri);
      for (const button of handles) {
        await button.evaluate(b => {
          const p = document.getElementById(b.getAttribute("aria-controls"));
          if (!p?.hidden || b.getAttribute("aria-expanded") !== "false") throw Error("FAQ not initially collapsed");
          const a = document.createElement("a"); a.href = "#fixture"; a.textContent = "QA focus sentinel"; a.dataset.qaFocus = "1";
          p.append(a); b.focus();
        });
        await f.page.keyboard.press("Tab");
        assert.equal(await f.page.evaluate(() => document.activeElement?.dataset.qaFocus), undefined);
        await button.focus();
        await f.page.keyboard.press("Enter");
        await f.page.waitForFunction(b => b.getAttribute("aria-expanded") === "true", {}, button);
        assert.equal(await button.evaluate(b => {
          const p = document.getElementById(b.getAttribute("aria-controls"));
          return !p.hidden && p.getAttribute("aria-labelledby") === b.id && p.scrollHeight <= p.clientHeight + 1;
        }), true, uri);
        // Explicit long-answer stress, using synthetic markup only in the first open panel.
        if (totalFaq === 0) {
          const long = await button.evaluate(b => {
            const p = document.getElementById(b.getAttribute("aria-controls"));
            const x = document.createElement("p");
            x.dataset.qaLong = "1"; x.textContent = "QA long answer ".repeat(500);
            p.append(x);
            const wrapper = p.parentElement;
            const fullyVisible = p.clientHeight > 500 && p.scrollHeight <= p.clientHeight + 1 && wrapper.scrollHeight <= wrapper.clientHeight + 1;
            x.remove();
            return fullyVisible;
          });
          assert.equal(long, true, "FAQ cannot clip a long answer at 500px");
        }
        await f.page.keyboard.press("Tab");
        assert.equal(await f.page.evaluate(() => document.activeElement?.dataset.qaFocus), "1");
        await button.focus(); await f.page.keyboard.press("Space");
        await f.page.waitForFunction(b => b.getAttribute("aria-expanded") === "false", {}, button);
        await button.evaluate(b => document.getElementById(b.getAttribute("aria-controls")).querySelector("[data-qa-focus]").remove());
        totalFaq++;
      }
    } finally { await f.context.close(); }
  }
  assert.equal(totalFaq, 40);
  console.log("PASS all 40 FAQ actual keyboard/visibility/full answer checks");

  // Real rendered form CTA: computed CSS colors and WCAG contrast for pseudo-states.
  const palette = await setup(1280);
  try {
    await go(palette, "/lp/ac-repair/");
    const control = await visible(palette.page, "#contact-section button.line-cta");
    const lum = (rgb) => rgb.map(n => n / 255).map(n => n <= .04045 ? n / 12.92 : ((n + .055) / 1.055) ** 2.4).reduce((q,n,i) => q + n * [.2126,.7152,.0722][i], 0);
    const checkColor = async (state, expected, target = control) => {
      await palette.page.waitForFunction((b,bg) => getComputedStyle(b).backgroundColor === bg, {timeout:3000}, target, expected);
      const colors = await target.evaluate(b => [getComputedStyle(b).color, getComputedStyle(b).backgroundColor, getComputedStyle(b).opacity]);
      const rgb = v => v.match(/\d+/g).slice(0,3).map(Number);
      const a = lum(rgb(colors[0])), z = lum(rgb(colors[1]));
      assert.equal(colors[2], "1", state);
      assert.ok((Math.max(a,z)+.05)/(Math.min(a,z)+.05)>=4.5, state);
    };
    await control.evaluate(b => b.scrollIntoView({block:"center"}));
    await palette.page.mouse.move(1,1);
    await checkColor("default", "rgb(22, 101, 52)");
    await control.hover(); await checkColor("hover", "rgb(20, 83, 45)");
    await palette.page.mouse.move(1,1);
    await palette.page.keyboard.press("Tab"); await control.focus();
    await checkColor("focus", "rgb(20, 83, 45)");
    await control.hover(); await palette.page.mouse.down();
    await checkColor("active", "rgb(5, 46, 22)");
    // Disable before mouseup; no submit can result from this style probe.
    await control.evaluate(b => { b.disabled = true; });
    await palette.page.mouse.up(); await palette.page.mouse.move(1,1);
    await checkColor("disabled", "rgb(71, 85, 105)");
    const anchor = await visible(palette.page, "main a[href^='https://line.me/'][class*='bg-green-']");
    await anchor.evaluate(a => a.scrollIntoView({block:"center"}));
    await checkColor("hero anchor default", "rgb(22, 101, 52)", anchor);
    await anchor.hover(); await checkColor("hero anchor hover", "rgb(20, 83, 45)", anchor);
    await palette.page.mouse.move(1,1);
    await palette.page.keyboard.press("Tab"); await anchor.focus();
    await checkColor("hero anchor focus", "rgb(20, 83, 45)", anchor);
    await noLeaks(palette);
    console.log("PASS actual LINE form CTA computed contrast (default/hover/focus/active/disabled), hero anchor (default/hover/focus)");
  } finally { await palette.context.close(); }
  for (const [origin, js, tags] of [[prod,true,1],[base,true,0],[base,false,0]]) {
    const f = await setup(1280, { origin, js });
    try {
      await go(f, "/");
      assert.equal(f.routes.tags.length, tags);
    } finally { await f.context.close(); }
  }
  console.log("PASS: isolated 8 paths × 2 viewports, 3 fallback modes, host/JS GTM checks");
} finally { await browser.close(); }
