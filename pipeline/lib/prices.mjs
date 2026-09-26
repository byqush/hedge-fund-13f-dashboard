// Monthly adjusted prices (dividends + splits) from Yahoo Finance, Stooq as fallback. Cached between runs.
import { request, createPacer, BROWSER_UA } from './http.mjs';
import { mapLimit, log } from './util.mjs';

const yahooPace = createPacer(220);
const stooqPace = createPacer(400);

const yahooSymbol = (t) => t.replace(/\./g, '-');
const stooqSymbol = (t) => `${t.replace(/\./g, '-').toLowerCase()}.us`;

export function parseYahooChart(json) {
  const r = json?.chart?.result?.[0];
  if (!r || !Array.isArray(r.timestamp)) throw new Error(json?.chart?.error?.description || 'no chart data');
  const adj = r.indicators?.adjclose?.[0]?.adjclose || [];
  const close = r.indicators?.quote?.[0]?.close || [];
  const byMonth = new Map();
  r.timestamp.forEach((t, i) => {
    const v = adj[i] ?? close[i];
    if (v === null || v === undefined || !(v > 0)) return;
    // +12h so month-start bars stamped at 00:00 New York time land in the right UTC month.
    byMonth.set(new Date((t + 43200) * 1000).toISOString().slice(0, 7), v);
  });
  const months = [...byMonth.keys()].sort();
  if (!months.length) throw new Error('empty series');
  const meta = r.meta || {};
  return {
    m: months,
    c: months.map((m) => +byMonth.get(m).toPrecision(8)),
    px: meta.regularMarketPrice ?? byMonth.get(months.at(-1)),
    ex: meta.exchangeName || null,
    fx: meta.fullExchangeName || null,
    ty: meta.instrumentType || null,
    nm: meta.longName || meta.shortName || null,
    src: 'yahoo',
  };
}

export function parseStooqCsv(csv) {
  const lines = String(csv).trim().split(/\r?\n/);
  if (lines.length < 2 || !/^Date,/i.test(lines[0])) throw new Error('no stooq data');
  const byMonth = new Map();
  for (const line of lines.slice(1)) {
    const [date, , , , close] = line.split(',');
    const v = Number(close);
    if (date && v > 0) byMonth.set(date.slice(0, 7), v);
  }
  const months = [...byMonth.keys()].sort();
  if (!months.length) throw new Error('empty stooq series');
  return { m: months, c: months.map((m) => byMonth.get(m)), px: byMonth.get(months.at(-1)), ex: null, fx: null, ty: null, nm: null, src: 'stooq' };
}

async function fetchOne(ticker) {
  try {
    const json = await request(
      `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yahooSymbol(ticker))}?range=10y&interval=1mo&includeAdjustedClose=true&events=div%2Csplit`,
      { headers: { 'User-Agent': BROWSER_UA, Accept: 'application/json' }, pace: yahooPace, retries: 3 },
    );
    return parseYahooChart(json);
  } catch (e1) {
    try {
      const csv = await request(`https://stooq.com/q/d/l/?s=${encodeURIComponent(stooqSymbol(ticker))}&i=m`, {
        headers: { 'User-Agent': BROWSER_UA },
        pace: stooqPace,
        retries: 1,
        as: 'text',
      });
      return parseStooqCsv(csv);
    } catch {
      throw e1;
    }
  }
}

/**
 * Refresh prices for `tickers` in `cache.series` (mutated). Entries younger than maxAgeHours are kept;
 * tickers that failed are retried after `failRetryDays`.
 */
export async function refreshPrices(tickers, cache, { maxAgeHours = 20, failRetryDays = 7, concurrency = 4 } = {}) {
  cache.series ||= {};
  const now = Date.now();
  const todo = [...new Set(tickers)].filter((t) => {
    const e = cache.series[t];
    if (!e) return true;
    const age = now - Date.parse(e.at || 0);
    return e.fail ? age > failRetryDays * 864e5 : age > maxAgeHours * 36e5;
  });
  log(`Prices: ${todo.length} of ${new Set(tickers).size} tickers need refresh`);
  let ok = 0, fail = 0;
  await mapLimit(todo, concurrency, async (t, i) => {
    try {
      cache.series[t] = { ...(await fetchOne(t)), at: new Date().toISOString() };
      ok++;
    } catch (err) {
      // Keep stale data if we had it; otherwise remember the failure.
      if (!cache.series[t] || cache.series[t].fail) cache.series[t] = { fail: true, err: String(err.message).slice(0, 80), at: new Date().toISOString() };
      fail++;
    }
    if ((i + 1) % 200 === 0) log(`  prices ${i + 1}/${todo.length}`);
  });
  log(`Prices: ${ok} refreshed, ${fail} failed`);
  return { ok, fail };
}

/** Month -> price lookup with forward fill up to `maxGap` months. */
export function priceLookup(series) {
  if (!series || series.fail || !series.m?.length) return null;
  const idx = new Map(series.m.map((m, i) => [m, series.c[i]]));
  return { first: series.m[0], last: series.m.at(-1), get: (m) => idx.get(m) ?? null };
}
