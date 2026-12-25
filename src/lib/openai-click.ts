/** Inert library: no import-time capture, listeners, fetch, or configuration binding. */
export const OPENAI_CLICK_STORAGE_KEY = "hy_oai_click_v1";
export const CLICK_TTL_MS = 30 * 86_400_000;
export type Gate = Readonly<{ approved: boolean; consent: boolean }>;
export type Capture = Readonly<{ oppref: string; capturedAt: number; expiresAt: number }>;
const allowed = (gate: Gate) => gate.approved === true && gate.consent === true;
const validTime = (n: unknown): n is number =>
  typeof n === "number" && Number.isSafeInteger(n) && n >= 0;
const validRef = (s: unknown): s is string =>
  typeof s === "string" && s.length > 0 && s.length <= 2048 && s.trim().length > 0 && !/[\u0000-\u001f\u007f]/.test(s);
/**
 * Optional authority seam for a future reviewed, independently verified original click occurrence.
 * It must return the immutable first occurrence of this exact opaque ref, never the current URL's visit time.
 * No production authority/provider is configured. An unknown or replay-only URL must fail closed.
 */
type VerifiedOccurrence = Readonly<{ oppref: string; capturedAt: number }>;
interface Access {
  url: () => string;
  storage: () => Pick<Storage, "getItem" | "setItem" | "removeItem">;
  readVerifiedOccurrence?: (oppref: string) => VerifiedOccurrence | null;
}
function readCapture(raw: string | null, now: number): Capture | null {
  if (!raw) return null;
  let data: Partial<Capture> | null;
  try { data = JSON.parse(raw) as Partial<Capture> | null; } catch { return null; }
  if (!data || typeof data !== "object" || !validRef(data.oppref) ||
      !validTime(data.capturedAt) || !validTime(data.expiresAt) ||
      data.capturedAt > now || data.expiresAt !== data.capturedAt + CLICK_TTL_MS || now >= data.expiresAt) return null;
  return { oppref: data.oppref, capturedAt: data.capturedAt, expiresAt: data.expiresAt };
}
/** Call only after verified measurement consent; no side effect when either gate is off. */
export function captureOrRead(gate: Gate, io: Access, now: number): Capture | null {
  if (!allowed(gate) || !validTime(now)) return null;
  try {
    const url = new URL(io.url());
    if (url.origin !== "https://www.xusen.pro") return null;
    const refs = url.searchParams.getAll("oppref");
    const storage = io.storage();
    if (refs.length > 1 || (refs.length === 1 && !validRef(refs[0]))) {
      storage.removeItem(OPENAI_CLICK_STORAGE_KEY);
      return null;
    }
    const raw = storage.getItem(OPENAI_CLICK_STORAGE_KEY);
    const previous = readCapture(raw, now);
    if (raw !== null && previous === null) storage.removeItem(OPENAI_CLICK_STORAGE_KEY);
    if (refs.length === 0) return previous;
    // The same exact ref may be read again but can never move its original expiry.
    if (previous?.oppref === refs[0]) return previous;

    // Never infer issuance from a URL or a browser timestamp. Expired data was removed above,
    // and no tombstone is retained beyond the privacy window. A re-opened old link cannot
    // silently become a new click; a different ref needs a trusted, genuinely newer occurrence.
    let occurrence: VerifiedOccurrence | null = null;
    try { occurrence = io.readVerifiedOccurrence?.(refs[0]) ?? null; } catch { /* fail closed */ }
    if (!occurrence || occurrence.oppref !== refs[0] || !validTime(occurrence.capturedAt) ||
        occurrence.capturedAt > now || !validTime(occurrence.capturedAt + CLICK_TTL_MS) ||
        now >= occurrence.capturedAt + CLICK_TTL_MS ||
        (previous && occurrence.capturedAt <= previous.capturedAt)) {
      // A different unverified ref must not cause later attribution to the previous click.
      if (previous) storage.removeItem(OPENAI_CLICK_STORAGE_KEY);
      return null;
    }
    const fresh = { oppref: refs[0], capturedAt: occurrence.capturedAt, expiresAt: occurrence.capturedAt + CLICK_TTL_MS };
    storage.setItem(OPENAI_CLICK_STORAGE_KEY, JSON.stringify(fresh));
    return fresh;
  } catch { return null; }
}
/** Explicit withdrawal/signout/disable housekeeping. Deletes only this isolated key, never reads it. */
export function purgeOpenAIClick(storage: () => Pick<Storage, "removeItem">): boolean {
  try { storage().removeItem(OPENAI_CLICK_STORAGE_KEY); return true; } catch { return false; }
}
