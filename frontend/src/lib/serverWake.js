/**
 * Requests that survive a sleeping server.
 *
 * On Render's free plan the backend sleeps when nobody uses it. While it wakes,
 * requests can hang, fail, or be refused for a few minutes (Render answers 429
 * "hibernate-rate-limited", without CORS headers, so the browser only reports a
 * network error). Those are worth retrying, slowly: hammering a waking server
 * keeps the limit going.
 */
const RETRY_STATUS = new Set([429, 502, 503, 504]);
export const WAKE_DELAYS_MS = [4000, 8000, 15000, 25000, 30000, 30000, 45000, 45000];

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function fetchWhenAwake(url, options = {}, { onWaiting, delays = WAKE_DELAYS_MS, timeoutMs = 60000 } = {}) {
  for (let attempt = 0; ; attempt++) {
    let error = null;
    let res = null;
    try {
      res = await fetch(url, { ...options, signal: AbortSignal.timeout(timeoutMs) });
      if (!RETRY_STATUS.has(res.status)) return res;
    } catch (err) {
      error = err;
    }
    // No internet: say so at once instead of waiting minutes for nothing.
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      throw new Error("offline");
    }
    if (attempt >= delays.length) {
      if (res) return res;
      throw error;
    }
    onWaiting?.(attempt + 1);
    await wait(delays[attempt]);
  }
}
