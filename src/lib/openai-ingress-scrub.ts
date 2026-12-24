/**
 * Dormant pre-third-party URL policy candidate. No runtime callers, storage,
 * network, logging, browser globals, or consent/authority configuration.
 * A future caller must explicitly be authorized and suppress all third-party
 * activity on BLOCK. CLEAN is not authorization to load a third party.
 */
export type ScrubResult =
  | Readonly<{ status: "BLOCK" }>
  | Readonly<{ status: "CLEAN" | "SCRUBBED"; url: string }>;

const BLOCK = Object.freeze({ status: "BLOCK" } as const);
const origin = "https://www.xusen.pro";
const controls = /[\u0000-\u0020\u007f]/;
const decodedControls = /[\u0000-\u001f\u007f]/;

function decode(value: string): string {
  return decodeURIComponent(value.replace(/\+/g, " "));
}

/**
 * Strict single form-query parsing, keeping every non-oppref segment byte-for-byte
 * and in order. All casing and singly percent-encoded spellings of oppref are
 * removed; malformed/ambiguous input is blocked without echoing it.
 * Does not authorize or capture an advertising reference, even if unique.
 */
export function scrubUnapprovedOpenAIIngress(raw: string): ScrubResult {
  if (typeof raw !== "string" || controls.test(raw) || raw.includes("\\") ||
      !raw.startsWith(origin + "/") || raw.startsWith(origin + "//")) return BLOCK;
  try {
    // Reject fragments that aren't unambiguous plain anchors. They may otherwise
    // be consumed as an alternate query by scripts. Preserve ordinary anchors.
    const hashAt = raw.indexOf("#");
    const fragment = hashAt === -1 ? "" : raw.slice(hashAt);
    if (fragment && !/^#[A-Za-z0-9_-]*$/.test(fragment)) return BLOCK;
    const main = hashAt === -1 ? raw : raw.slice(0, hashAt);
    const q = main.indexOf("?");
    const base = q === -1 ? main : main.slice(0, q);
    const parsed = new URL(base);
    if (parsed.origin !== origin || parsed.href !== base || decodedControls.test(decodeURIComponent(parsed.pathname))) return BLOCK;
    if (q === -1) return { status: "CLEAN", url: raw };
    const parts = main.slice(q + 1).split("&");
    const retained: string[] = [];
    let removed = false;
    for (const part of parts) {
      if (part === "") { retained.push(part); continue; }
      // A raw semicolon can be interpreted as a second separator in other parsers.
      if (part.includes(";")) return BLOCK;
      const eq = part.indexOf("=");
      const name = decode(eq === -1 ? part : part.slice(0, eq));
      const value = decode(eq === -1 ? "" : part.slice(eq + 1));
      // Reject nested escapes, alternative bracket/dot-like traversal syntax and
      // non-ASCII names rather than silently passing ambiguous keys to another parser.
      if (!/^[A-Za-z0-9_-]+$/.test(name) || decodedControls.test(value)) return BLOCK;
      if (name.toLowerCase() === "oppref") { removed = true; continue; }
      retained.push(part);
    }
    if (!removed) return { status: "CLEAN", url: raw };
    const query = retained.join("&");
    return { status: "SCRUBBED", url: base + (query ? "?" + query : "") + fragment };
  } catch {
    // Never return error details or raw input.
    return BLOCK;
  }
}
