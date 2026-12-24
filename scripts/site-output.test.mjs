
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
  const consentedNegation = "沒有 24 小時或夜間到府服務";
  const surface = visibleAndMetadata + JSON.stringify(ld);
  assert.doesNotMatch(surface.replaceAll(consentedNegation, ""), badText, link);
  const textOnly = (input) => input.replace(/<[^>]+>/g, " ").replaceAll("&quot;", '"')
    .replaceAll("&#x27;", "'").replaceAll("&amp;", "&").replace(/\s+/g, " ").trim();
  const metadata = [...visibleAndMetadata.matchAll(/<meta[^>]*\bcontent="([^"]*)"[^>]*>/g)].map(row => row[1]).join(" ");
  const visible = textOnly(visibleAndMetadata);
  const searchable = [visible, metadata, JSON.stringify(ld)].join(" ").replaceAll(consentedNegation, "").normalize("NFKC");
  assert.doesNotMatch(searchable, /(?:24\s*(?:個\s*)?小\s*時|24\s*[-–—]?\s*(?:hours?|hrs?|h)\b|二十四\s*小\s*時|24\s*\/\s*7)/iu, link);
  assert.deepEqual(business[0].openingHoursSpecification, {
    "@type": "OpeningHoursSpecification",
    dayOfWeek: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"],
    opens: "08:00", closes: "17:00",
  }, link);
  if (/^\/(?:lp\/ac-repair|services\/(?:ac-repair|emergency-plumbing-repair|plumbing-leak-repair)|areas\/kaohsiung-ac-repair)\//.test(url.pathname)) {
    assert.doesNotMatch(searchable, /免費\s*(?:到府|場勘)/u, link);
  }
  if (url.pathname === "/services/emergency-plumbing-repair/") {
    const faq = ld.find((node) => node["@type"] === "FAQPage");
    assert.ok(faq && faq.mainEntity.length === 5);
    const body = textOnly(visibleAndMetadata.slice(visibleAndMetadata.indexOf("<body")));
    for (const item of faq.mainEntity) {
      assert.ok(body.includes(textOnly(item.name)), "FAQ question missing from rendered body");
      assert.ok(body.includes(textOnly(item.acceptedAnswer.text)), "FAQ answer differs between rendered body and JSON-LD");
    }
  }
}
console.log("PASS: 54 static routes, canonical/H1, recursive entity graph and promise scan");
