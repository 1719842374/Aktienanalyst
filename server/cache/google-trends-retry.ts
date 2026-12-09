/**
 * Bounded retry for the one SerpApi Google Trends call inside scoreGoogleTrends.
 * The score formula stays in googleReading. This module does not parse a print
 * and does not write the cache.
 *
 * From #371: at most 3 attempts, pause 400 ms then 800 ms, cap 2000 ms.
 * A 200 with an empty timeline and any 4xx other than 429 is not retried.
 * From #298: the whole run, including pauses, stays inside 15 s. Retry-After
 * on 429 or 503 is used only when the wait and one more attempt still fit.
 * After a final retryable miss, SerpApi is not asked again for 15 minutes.
 * The caller still continues to pytrends. A last-good print is left untouched.
 */
export const GOOGLE_TRENDS_MAX_ATTEMPTS = 3;
export const GOOGLE_TRENDS_BACKOFF_BASE_MS = 400;
export const GOOGLE_TRENDS_BACKOFF_FACTOR = 2;
export const GOOGLE_TRENDS_BACKOFF_CAP_MS = 2_000;
export const GOOGLE_TRENDS_TOTAL_BUDGET_MS = 15_000;
export const GOOGLE_TRENDS_ATTEMPT_TIMEOUT_MS = 12_000;
export const GOOGLE_TRENDS_MIN_ATTEMPT_MS = 1_000;
export const GOOGLE_TRENDS_COOLDOWN_MS = 15 * 60 * 1000;

export interface TrendsAttempt {
  status: number;
  body: string;
  retryAfter?: string;
}

export type TrendsRetryReason =
  | "ok"
  | "cooldown"
  | "busy"
  | "budget"
  | "retry-after-over-budget"
  | "exhausted";

export interface TrendsRetryOutcome {
  status: number;
  body: string;
  attempts: number;
  reason: TrendsRetryReason;
}

let cooldownUntil = 0;
let inFlight = false;

export function resetGoogleTrendsRetryState(): void {
  cooldownUntil = 0;
  inFlight = false;
}

/** 429, 5xx, and a transport failure (status 0). Not an empty 200 and not a 4xx other than 429. */
export function isRetryableTrendsStatus(status: number): boolean {
  return status === 0 || status === 429 || status >= 500;
}

/** Pause after a failed attempt. The first pause is 400 ms, then 800 ms, never above 2000 ms. */
export function googleTrendsBackoffMs(failedAttempt: number): number {
  const exponent = Math.max(0, failedAttempt - 1);
  return Math.min(
    GOOGLE_TRENDS_BACKOFF_CAP_MS,
    GOOGLE_TRENDS_BACKOFF_BASE_MS * GOOGLE_TRENDS_BACKOFF_FACTOR ** exponent,
  );
}

/** Retry-After as delta-seconds or an HTTP date. Null when absent or unparseable. */
export function parseRetryAfterMs(raw: string | undefined, nowMs: number): number | null {
  if (raw == null) return null;
  const value = raw.trim();
  if (value === "") return null;
  if (/^\d+$/.test(value)) return parseInt(value, 10) * 1000;
  const at = Date.parse(value);
  if (!Number.isFinite(at)) return null;
  return Math.max(0, at - nowMs);
}

export async function fetchGoogleTrendsWithRetry(
  fetchOnce: (timeoutMs: number) => TrendsAttempt,
  sleep: (ms: number) => void | Promise<void>,
  now: () => number = Date.now,
): Promise<TrendsRetryOutcome> {
  if (now() < cooldownUntil) return { status: 0, body: "", attempts: 0, reason: "cooldown" };
  if (inFlight) return { status: 0, body: "", attempts: 0, reason: "busy" };
  inFlight = true;
  try {
    const started = now();
    const remaining = () => GOOGLE_TRENDS_TOTAL_BUDGET_MS - (now() - started);
    let attempts = 0;
    let last: TrendsAttempt = { status: 0, body: "" };
    while (attempts < GOOGLE_TRENDS_MAX_ATTEMPTS) {
      const left = remaining();
      if (left < GOOGLE_TRENDS_MIN_ATTEMPT_MS) {
        cooldownUntil = now() + GOOGLE_TRENDS_COOLDOWN_MS;
        return { status: last.status, body: last.body, attempts, reason: "budget" };
      }
      attempts += 1;
      const res = fetchOnce(Math.min(GOOGLE_TRENDS_ATTEMPT_TIMEOUT_MS, left));
      last = res;
      if (!isRetryableTrendsStatus(res.status)) {
        return { status: res.status, body: res.body, attempts, reason: "ok" };
      }
      if (attempts >= GOOGLE_TRENDS_MAX_ATTEMPTS) break;
      const retryAfter = res.status === 429 || res.status === 503
        ? parseRetryAfterMs(res.retryAfter, now())
        : null;
      const wait = retryAfter ?? googleTrendsBackoffMs(attempts);
      if (wait + GOOGLE_TRENDS_MIN_ATTEMPT_MS > remaining()) {
        cooldownUntil = now() + GOOGLE_TRENDS_COOLDOWN_MS;
        return {
          status: res.status,
          body: res.body,
          attempts,
          reason: retryAfter != null ? "retry-after-over-budget" : "budget",
        };
      }
      await sleep(wait);
    }
    cooldownUntil = now() + GOOGLE_TRENDS_COOLDOWN_MS;
    return { status: last.status, body: last.body, attempts, reason: "exhausted" };
  } finally {
    inFlight = false;
  }
}
