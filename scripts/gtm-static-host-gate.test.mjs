import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { runInNewContext } from "node:vm";

const xml = readFileSync(join("out", "sitemap.xml"), "utf8");
const links = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((item) => item[1]);
assert.equal(links.length, 54);
for (const link of links) {
  const html = readFileSync(join("out", new URL(link).pathname.slice(1), "index.html"), "utf8");
  // With JS off no iframe or script may load the production container.
  assert.doesNotMatch(html, /ns\.html\?id=GTM-|<(?:script|iframe)[^>]+\bsrc="https:\/\/www\.googletagmanager\.com\//i, link);
  const chunks = [...html.matchAll(/<script>self\.__next_f\.push\((\[1,[^]*?\])\)<\/script>/g)]
    .map((item) => JSON.parse(item[1])[1]).join("");
  const payload = [...chunks.matchAll(/"id":"xusen-gtm-prod","strategy":"afterInteractive","children":("(?:\\.|[^"\\])*")/g)];
  assert.equal(payload.length, 1, link);
  for (const [hostname, expected] of [["www.xusen.pro",1],["xusen.pro",0],["localhost",0],["test.pages.dev",0]]) {
    const captured = [];
    const ctx = {
      location: { hostname }, window: { dataLayer: [] },
      document: { createElement: () => ({}), head: { appendChild: (tag) => captured.push(tag.src) } },
    };
    runInNewContext(JSON.parse(payload[0][1]), ctx, { timeout: 1000 });
    assert.equal(captured.length, expected, link + " " + hostname);
    if (expected) assert.equal(captured[0], "https://www.googletagmanager.com/gtm.js?id=GTM-5GS4HFP2");
    assert.equal(ctx.window.dataLayer.length, expected);
  }
}
console.log("PASS: 54 exported pages × 4 hosts; no unconditional GTM load or noscript iframe");
