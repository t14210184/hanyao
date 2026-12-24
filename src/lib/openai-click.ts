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
interface Access {
  url: () => string;
  storage: () => Pick<Storage, "getItem" | "setItem" | "removeItem">;
}
/** Call only after verified measurement consent; no side effect when either gate is off. */
export function captureOrRead(gate: Gate, io: Access, now: number): Capture | null {
  if (!allowed(gate) || !validTime(now)) return null;
  try {
    const url = new URL(io.url());
    if (url.origin !== "https://www.xusen.pro") return null;
    const refs = url.searchParams.getAll("oppref");
    const storage = io.storage();
    if (refs.length !== 0) {
      if (refs.length !== 1 || !validRef(refs[0])) {
        storage.removeItem(OPENAI_CLICK_STORAGE_KEY);
        return null;
      }
      const fresh = { oppref: refs[0], capturedAt: now, expiresAt: now + CLICK_TTL_MS };
      storage.setItem(OPENAI_CLICK_STORAGE_KEY, JSON.stringify(fresh));
      return fresh;
    }
    const raw = storage.getItem(OPENAI_CLICK_STORAGE_KEY);
    if (!raw) return null;
    let data: Partial<Capture> | null;
    try { data = JSON.parse(raw) as Partial<Capture> | null; }
    catch { storage.removeItem(OPENAI_CLICK_STORAGE_KEY); return null; }
    if (!data || typeof data !== "object" || !validRef(data.oppref) || !validTime(data.capturedAt) || !validTime(data.expiresAt) ||
        data.capturedAt > now || data.expiresAt !== data.capturedAt + CLICK_TTL_MS || now >= data.expiresAt) {
      storage.removeItem(OPENAI_CLICK_STORAGE_KEY);
      return null;
    }
    return { oppref: data.oppref, capturedAt: data.capturedAt, expiresAt: data.expiresAt };
  } catch { return null; }
}
/** Explicit withdrawal/signout/disable housekeeping. Deletes only this isolated key, never reads it. */
export function purgeOpenAIClick(storage: () => Pick<Storage, "removeItem">): boolean {
  try { storage().removeItem(OPENAI_CLICK_STORAGE_KEY); return true; } catch { return false; }
}
