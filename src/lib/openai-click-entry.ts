import { captureOrRead, type Capture } from "./openai-click.ts";
/** Fixed off in this release. No server or URL override; not a consent mechanism. */
export const OPENAI_BROWSER_CAPTURE_ENABLED = false;
export function captureAuthorizedOpenAIEntry(
  hasVerifiedConsent: () => boolean,
  io: Parameters<typeof captureOrRead>[1],
  now: number
): Capture | null {
  if (!OPENAI_BROWSER_CAPTURE_ENABLED) return null;
  return captureOrRead({ approved: true, consent: hasVerifiedConsent() === true }, io, now);
}
