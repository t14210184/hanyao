
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const base = "https://www.xusen.pro";
const businessId = base + "/#business";
const xml = readFileSync(join("out", "sitemap.xml"), "utf8");
const links = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1]);
assert.equal(links.length, 54, "sitemap route count");
assert.equal(new Set(links).size, 54, "unique sitemap routes");

function objects(data) {
  if (!data || typeof data !== "object") return [];
  if (Array.isArray(data)) return data.flatMap(objects);
  return [data, ...Object.values(data).flatMap(objects)];
}
const badText = /24\s*(?:個)?小時(?:服務|緊急|LINE)|\b24H\b|30\s*分鐘內確認出勤|立刻到場|第一銀行|六吋盤|高雄重仁骨科醫院|前金運動中心工程案|農科大廠|931940133/iu;
for (const link of links) {
  const url = new URL(link);
  assert.equal(url.origin, base, link);
  const html = readFileSync(join("out", url.pathname.slice(1), "index.html"), "utf8");
  assert.equal((html.match(/<h1(?=[\s>])/gi) ?? []).length, 1, link);
  const canonical = [...html.matchAll(/<link\s+rel="canonical"\s+href="([^"]+)"[^>]*>/gi)].map((m) => m[1]);
  assert.deepEqual(canonical, [link], link);
  const ld = [...html.matchAll(/<script[^>]*type="application\/ld\+json"[^>]*>(.*?)<\/script>/gis)]
    .flatMap((match) => objects(JSON.parse(match[1])));
  const business = ld.filter((node) => node["@type"] === "HVACBusiness");
  assert.equal(business.length, 1, link);
  assert.equal(business[0]["@id"], businessId, link);
  assert.equal(business[0].telephone, "+88687552260", link);
  assert.equal(business[0].address.addressLocality, "屏東市", link);
  assert.equal(business[0].address.streetAddress, "建南路106號", link);
  for (const node of ld) if (node["@type"] === "Service" && Object.hasOwn(node, "provider")) {
    assert.deepEqual(node.provider, { "@id": businessId }, link);
  }
  const visibleAndMetadata = html.replace(/<(?:script|style)\b[^>]*>[^]*?<\/(?:script|style)>/gi, "");
  assert.doesNotMatch(visibleAndMetadata + JSON.stringify(ld), badText, link);
}
console.log("PASS: 54 static routes, canonical/H1, recursive entity graph and promise scan");
