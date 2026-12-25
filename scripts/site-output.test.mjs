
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
// Test independently of the shared copy constants: wording must remain consistent with owner confirmation.
const approvedNightSentence = "不承諾夜間、週末或假日施工";
const approvedRepairFee = "到府檢測費為 300–500 元，委託維修可折抵，不施作則需支付檢測費";
const unsupportedAfterHours = /(?:可(?:以|另行協商)?配合|可(?:以)?安排|會安排|配合排定|能配合|提供)[^。！？?]{0,70}(?:夜間|週末|假日|晚上|非營業(?:時間|時段))[^。！？?]{0,50}(?:施工|施作|工程|保養|到府|排程)/u;
function hasUnsupportedAfterHours(raw) {
  const cleaned = raw.replaceAll(approvedNightSentence, "").replaceAll("沒有 24 小時或夜間到府服務", "").normalize("NFKC");
  // A customer question or their preferred contact time is not a service promise.
  return (cleaned.match(/[^。！？?]+[。！？?]?/gu) ?? []).some(sentence =>
    !/[？?]$/u.test(sentence.trim()) && unsupportedAfterHours.test(sentence)
  );
}
for (const bad of [
  "我們可配合排定在夜間、週末或假日等非營業時段，進行主機吊裝施工作業。",
  "亦可配合店家非營業時間（夜間或週末假日）進行排程施工。",
  "商業保養可另行協商配合非營業時間或夜間施工。",
]) assert.ok(hasUnsupportedAfterHours(bad), "negative fixture: "+bad);
for (const safe of [
  "公司行號可以配合非營業時間施工嗎？",
  "不承諾夜間、週末或假日施工。沒有 24 小時或夜間到府服務。非營業時間可先用 LINE 留下地址。",
  "方便聯絡時間為平日晚上。",
]) assert.equal(hasUnsupportedAfterHours(safe), false, "positive fixture: "+safe);
// A form prepares a LINE message; it does not send a lead to the company.
const contactDeliveryText = "填寫後會整理成 LINE 訊息，請在 LINE 按『傳送』，需求才會送達。";
const contactHeroBoundary = "歡迎透過 LINE 或電話提出需求；安排以實際回覆及排程為準。";
const ambiguousDeliveryPromises = [
  /(?:我們)?收到後會主動與您聯繫/u,
  /技師團隊將儘速與您對接/u,
  /(?:填寫|填完|填妥|提交|送出)(?:完|後|之後)?(?:表單|資料|需求)?(?:後|之後)?[^。！？；?]{0,34}(?:指派|將|會)[^。！？；?]{0,24}(?:技師|工程師|客服)[^。！？；?]{0,24}(?:聯繫|聯絡|對接)/u,
  /預約到府場勘或施作[，,]將由客服與您聯繫/u,
  /機型銘牌照片[^。！？；?]{0,45}；送出後再依現場條件確認清洗方式與排程/u,
];
function hasAmbiguousDelivery(text) {
  return ambiguousDeliveryPromises.some(pattern => pattern.test(text));
}
for (const bad of [
  "請填寫您的基本資訊與需求項目，我們收到後會主動與您聯繫。",
  "歡迎填寫表單或直接與我們聯絡，技師團隊將儘速與您對接。",
  "填寫表單後將指派技師以電話聯繫您。",
  "預約到府場勘或施作，將由客服與您聯繫並依實際派工狀況規劃排定。",
  "建議先準備：機型銘牌照片・清洗台數・所在地區；送出後再依現場條件確認清洗方式與排程。",
]) assert.ok(hasAmbiguousDelivery(bad), "negative delivery fixture: " + bad);
for (const safe of [
  contactDeliveryText,
  contactHeroBoundary,
  "公司收到訊息後才能和您確認安排。",
  "約定時間指派技師到府。確認空間大小、配管路線。",
  "先 LINE 傳送照片，客服回覆後確認時段。",
  "請先將需求透過 LINE 傳送或電話告知客服，到府場勘或施作依實際確認及派工狀況規劃排定。",
  "表單送出後如何聯繫？",
]) assert.equal(hasAmbiguousDelivery(safe), false, "positive delivery fixture: " + safe);
// The owner explicitly authorized the repair/emergency inspection fee. Do not
// treat an unrelated plumbing-leak exemption as a defect or enlarge that policy.
const ambiguousRepairFee = /檢測費通常可折抵|通常可折抵維修費|基本到府車馬檢測費|僅收取基本到府檢查費|檢測診斷費與車馬費|是否有出勤費|告知出勤費用|是否適用出勤或檢測費|如有出勤或檢測等費用/u;
for (const bad of [
  "檢測費通常可折抵維修費；若評估不修，則收取基本到府車馬檢測費。",
  "到府安排及是否有出勤費，用 LINE 或電話先確認",
  "偏遠鄉鎮，我們會如實告知出勤費用與可排程的時間",
  "先確認是否適用出勤或檢測費",
  "如有出勤或檢測等費用，請先確認適用條件",
  "亦會誠實說明，僅收取基本到府檢查費",
]) assert.match(bad, ambiguousRepairFee, "negative fee fixture: " + bad);
for (const safe of [
  approvedRepairFee,
  "用 LINE 或電話先確認可安排的到府時間；檢測費依上述規則",
  "施工前經雙方確認維修及材料報價",
  "漏水點找不到不收費",
  "找不到漏水點，不收出工費。",
]) assert.doesNotMatch(safe, ambiguousRepairFee, "positive fee fixture: " + safe);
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
  const bodyText = textOnly(visibleAndMetadata.slice(visibleAndMetadata.indexOf("<body")));
  // Sentence-aware scan of visible content + metadata plus each structured FAQ answer
  // independently, not raw serialized React props or questions.
  const structuredAnswers = ld.filter(node=>node["@type"]==="FAQPage")
    .flatMap(node=>Array.isArray(node.mainEntity)?node.mainEntity:[])
    .map(q=>q.acceptedAnswer?.text ?? "");
  assert.equal(hasUnsupportedAfterHours([bodyText, metadata].join("。")), false, link+" unauthorized after-hours promise");
  assert.equal(hasAmbiguousDelivery(bodyText), false, link + " ambiguous form delivery promise in rendered body");
  assert.equal(hasAmbiguousDelivery(metadata), false, link + " ambiguous form delivery promise in metadata");
  for (const answer of structuredAnswers) assert.equal(hasAmbiguousDelivery(answer), false, link + " ambiguous structured delivery promise");
  if (url.pathname === "/contact/") {
    assert.ok(bodyText.includes(contactDeliveryText), link + " explicit LINE send boundary required");
    assert.ok(bodyText.includes(contactHeroBoundary), link + " real response/scheduling boundary required");
  }
  if (url.pathname === "/areas/pingtung/") {
    const matching = structuredAnswers.filter(a=>a.includes("請先將需求透過 LINE 傳送或電話告知客服"));
    assert.equal(matching.length, 1, "Pingtung FAQ confirmation boundary");
    assert.ok(bodyText.includes(textOnly(matching[0])), "Pingtung body/schema delivery wording must agree");
  }
  if (url.pathname === "/services/ac-cleaning/") {
    assert.ok(bodyText.includes("請在 LINE 傳送需求，再依實際回覆及現場條件確認清洗方式與排程。"), "Cleaning explicit LINE send boundary required");
  }
  for (const answer of structuredAnswers) assert.equal(hasUnsupportedAfterHours(answer),false,link+" unauthorized structured promise");
  if (["/lp/commercial-ac/","/services/ac-cleaning/","/services/ac-cleaning/kaohsiung-pingtung/"].includes(url.pathname)) {
    assert.ok(bodyText.includes(approvedNightSentence), link+" approved scheduling boundary missing");
    assert.ok(bodyText.includes("營業時間為週一至週五 08:00–17:00"),link+" hours missing");
    if (url.pathname!=="/lp/commercial-ac/") {
      const matching=structuredAnswers.filter(a=>a.includes(approvedNightSentence));
      assert.equal(matching.length,1,link+" missing/ambiguous FAQ answer");
      assert.ok(bodyText.includes(textOnly(matching[0])),link+" structured FAQ answer differs from rendered text");
    }
  }
  if (url.pathname==="/lp/ac-repair/") {
    assert.ok(bodyText.includes(approvedRepairFee), link+" confirmed repair fee missing");
    assert.doesNotMatch(bodyText, /檢測診斷費與車馬費|視距離與危險度|當場委託維修|此檢測費將全額折抵/u, link);
  }
  if (/^\/services\/(?:ac-repair|emergency-plumbing-repair)\//u.test(url.pathname)) {
    assert.doesNotMatch([bodyText, metadata, ...structuredAnswers].join(" "), ambiguousRepairFee, link+" unapproved inspection/attendance fee");
  }
  if (url.pathname === "/services/ac-repair/cost/") {
    assert.ok(bodyText.split(approvedRepairFee).length >= 3, link+" approved inspection fee must be in advice and FAQ");
    const matching = structuredAnswers.filter(a => a.includes(approvedRepairFee));
    assert.equal(matching.length, 1, link+" fee FAQ schema required");
    assert.ok(bodyText.includes(textOnly(matching[0])), link+" fee FAQ/schema mismatch");
  }
  if (url.pathname === "/services/emergency-plumbing-repair/") {
    assert.doesNotMatch([bodyText, metadata, ...structuredAnswers].join(" "), /出勤費|出工費|車馬檢測費/u, link+" extra attendance fee");
    assert.ok(bodyText.split(approvedRepairFee).length >= 4, link+" approved inspection fee must appear in pricing, conditional area, and FAQ/description");
    // The known safe negative phrasing is intentionally retained.
    assert.ok(bodyText.includes("營業時間為週一至週五 08:00–17:00"), link+" approved service hours");
    assert.ok(bodyText.includes("沒有 24 小時或夜間到府服務"), link+" no 24h/night promise");
  }
  if (url.pathname === "/services/plumbing-leak-repair/") {
    // Owner expressly froze this separate fee exception pending confirmation.
    assert.ok(bodyText.includes("找不到漏水點不收費"), link+" pending-owner exemption text must stay unchanged");
    assert.ok(bodyText.includes("若在合理檢測範圍內找不到漏水點，不收出工費。"), link+" pending-owner exemption conditions must stay unchanged");
    assert.ok(bodyText.includes("當次出工費用全額免收"), link+" pending-owner exemption FAQ must stay unchanged");
    assert.ok(structuredAnswers.some(a=>a.includes("若在合理檢測範圍內確實無法判定漏水位置，當次出工費用全額免收。")), link+" pending-owner original FAQ schema");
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
