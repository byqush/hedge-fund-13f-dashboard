// HTTP with per-host pacing and retry/backoff. `setFetchImpl` lets tests swap in fixtures.
import { sleep } from './util.mjs';

let fetchImpl = (...args) => globalThis.fetch(...args);
export function setFetchImpl(fn) { fetchImpl = fn; }

/** Serialises requests so they start at least `intervalMs` apart. */
export function createPacer(intervalMs) {
  if (process.env.PIPELINE_NO_PACE) intervalMs = 0; // tests only
  let last = 0;
  let chain = Promise.resolve();
  return function pace() {
    const p = chain.then(async () => {
      const wait = last + intervalMs - Date.now();
      if (wait > 0) await sleep(wait);
      last = Date.now();
    });
    chain = p.catch(() => {});
    return p;
  };
}

export class HttpError extends Error {
  constructor(status, url, body = '') {
    super(`HTTP ${status} for ${url}${body ? ` — ${body.slice(0, 160)}` : ''}`);
    this.status = status;
    this.url = url;
  }
}

/**
 * fetch + retry on 429/5xx/network errors.
 * @param {string} url
 * @param {{headers?:object, method?:string, body?:string, pace?:Function, retries?:number, as?:'json'|'text', timeoutMs?:number}} o
 */
export async function request(url, o = {}) {
  const { headers = {}, method = 'GET', body, pace, retries = 4, as = 'json', timeoutMs = 60000 } = o;
  let attempt = 0;
  for (;;) {
    if (pace) await pace();
    let res;
    try {
      res = await fetchImpl(url, { method, headers, body, signal: AbortSignal.timeout(timeoutMs) });
    } catch (err) {
      if (attempt >= retries) throw err;
      await sleep(1000 * 2 ** attempt++);
      continue;
    }
    if (res.ok) return as === 'text' ? res.text() : res.json();
    const retryable = res.status === 429 || res.status >= 500;
    if (!retryable || attempt >= retries) {
      let text = '';
      try { text = await res.text(); } catch {}
      throw new HttpError(res.status, url, text);
    }
    const ra = Number(res.headers?.get?.('retry-after'));
    const wait = Number.isFinite(ra) && ra > 0 ? ra * 1000 : Math.min(60000, 1500 * 2 ** attempt);
    attempt++;
    await sleep(wait);
  }
}

export const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36';
