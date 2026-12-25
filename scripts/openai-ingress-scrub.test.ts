import test from "node:test";
import assert from "node:assert/strict";
import { scrubUnapprovedOpenAIIngress as scrub } from "../src/lib/openai-ingress-scrub.ts";

const base = "https://www.xusen.pro/lp/ac-repair/";
test("raw Google query spelling, duplicates, empty and ordered values survive unchanged", () => {
  const retained = "gclid=G%2B1&gbraid=a+b&wbraid=%20&gclid=G2&utm_campaign=%E7%A9%BA%E8%AA%BF&utm_source=&foo&x=a%26b%3Dc";
  const raw = base + "?" + retained + "&oppref=SYNTHETIC-REF#details";
  const result = scrub(raw);
  assert.deepEqual(result, {status:"SCRUBBED",url:base+"?"+retained+"#details"});
  assert.deepEqual([...new URL(result.url).searchParams], [...new URL(raw).searchParams].filter(([k])=>k!=="oppref"));
});
test("all case aliases, single encoding, duplicates and bare refs are removed", () => {
  for (const q of ["oppref=FAKE", "OPPREF=FAKE", "%6fppref=FAKE", "opp%72ef=FAKE", "oppref=&oppref=FAKE", "oppref", "oppref=FAKE&oPpReF=OTHER"]) {
    assert.deepEqual(scrub(base+"?gclid=G&"+q+"&utm_source=ads"),{status:"SCRUBBED",url:base+"?gclid=G&utm_source=ads"});
  }
  assert.deepEqual(scrub(base+"?oppref=FAKE"),{status:"SCRUBBED",url:base});
});
test("ordinary Google-only and fragment links are byte-identical", () => {
  for (const q of ["","?","?gclid=G%2bQ&&utm_medium=cpc","?gclid=G#form","#form"]) assert.deepEqual(scrub(base+q),{status:"CLEAN",url:base+q});
});
test("ambiguity, noncanonical origin and malformed encodings block without echoing input", () => {
  for (const raw of [
    base+"?gclid=G&oppref=%XX", base+"?oppref=%FF",base+"?%256fppref=X",
    base+"?oppref[]=X",base+"?gclid=G;oppref=X",base+"?x=%0A",base+"?x=1#oppref=X",
    base+"?oppref=X#%6Fppref%3DX",base+"?oppref=X#one#two",
    "https://www.xusen.pro.evil.test/?oppref=X","http://www.xusen.pro/?oppref=X",
    "https://www.xusen.pro//evil.test/?oppref=X","https://www.xusen.pro/a/../?oppref=X",
    "https://www.xusen.pro/\\evil.test/?oppref=X",base+"?gclid=G&oppref=X\n",
  ]) assert.deepEqual(scrub(raw),{status:"BLOCK"});
});
