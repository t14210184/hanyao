import { readFileSync, existsSync } from "node:fs";
import { strict as assert } from "node:assert";
import { join } from "node:path";

const faq = readFileSync("src/components/FAQAccordion.tsx", "utf8");
assert.match(faq, /hidden=\{!isOpen\}/);
assert.match(faq, /aria-controls=/);
assert.match(faq, /aria-labelledby=/);
assert.doesNotMatch(faq, /max-h-\[500px\]/);
for (const p of ["ac-installation/AcInstallationServiceClient.tsx","commercial-ac/CommercialAcServiceClient.tsx","commercial-ac/CommercialAcSubpageTemplate.tsx"]) {
  const s = readFileSync(join("src/app/services",p),"utf8");
  assert.match(s, /<FAQAccordion items=/);
}
const css = readFileSync("src/app/globals.css", "utf8");
const hex = ["166534","14532d","052e16","475569"];
const linear = (x) => (x <= .04045 ? x/12.92 : ((x+.055)/1.055)**2.4);
for (const color of hex) {
  assert.match(css,new RegExp("#"+color));
  const v = color.match(/../g).map(x=>linear(parseInt(x,16)/255));
  const lum = v[0]*.2126 + v[1]*.7152 + v[2]*.0722;
  assert.ok(1.05/(.05+lum) >= 4.5,color);
}
const sitemap = readFileSync("public/sitemap.xml","utf8");
assert.doesNotMatch(sitemap, /<(priority|changefreq)>/);
const urls=[...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(x=>x[1]);
assert.equal(urls.length,54);
const image=readFileSync("public/images/brand-share.png");
assert.equal(image.readUInt32BE(16),1200);
assert.equal(image.readUInt32BE(20),630);
assert.ok(existsSync("out/index.html"), "required static export missing: run npm run build");
{
  for(const url of urls){
    const p=new URL(url).pathname.replace(/^\//,"");
    const html=readFileSync(join("out",p,"index.html"),"utf8");
    assert.match(html,/property="og:image" content="https:\/\/www\.xusen\.pro\/images\/brand-share\.png"/,url);
    const canonical = [...html.matchAll(/<link rel="canonical" href="([^"]+)"/g)].map(x=>x[1]);
    assert.deepEqual(canonical,[url],url+": unique canonical");
    const meta = property => [...html.matchAll(/<meta property="([^"]+)" content="([^"]*)"/g)]
      .filter(x=>x[1]===property).map(x=>x[2]);
    assert.deepEqual(meta("og:site_name"),["焓耀空調工程"],url+": unique site_name");
    assert.deepEqual(meta("og:locale"),["zh_TW"],url+": unique locale");
    assert.deepEqual(meta("og:url"),canonical,url+": OG/canonical identity");
  }
  const paths=urls.filter(x=>x==="https://www.xusen.pro/services/ac-installation/" || x.includes("/services/commercial-ac/"));
  assert.equal(paths.length,8);
  let total=0;
  for(const url of paths){
    const html=readFileSync(join("out",new URL(url).pathname.replace(/^\//,""),"index.html"),"utf8");
    const ids=[...html.matchAll(/aria-controls="([^"]+-answer-[^"]+)"/g)].map(x=>x[1]);
    for(const id of ids) {
      const tag=html.match(new RegExp('<div[^>]+id="'+id+'"[^>]*>'))?.[0];
      assert.ok(tag?.includes(" hidden"),id);
    }
    total+=ids.length;
  }
  assert.equal(total,40);
  console.log("PASS 54 existing routes with brand share image, 40 collapsed FAQ targets across eight routes");
}
console.log("PASS WCAG 4.5:1 LINE palette, 54 routes sitemap, FAQ accessibility source");
