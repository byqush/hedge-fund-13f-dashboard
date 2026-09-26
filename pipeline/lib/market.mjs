// Market caps, sectors, exchanges. Nasdaq's public screener (one call for ~7k US stocks) with SEC data as fallback.
import { request, BROWSER_UA } from './http.mjs';
import { secGet } from './sec.mjs';
import { canonTicker, num, quarterEnd, todayISO, log } from './util.mjs';

const NASDAQ_HEADERS = {
  'User-Agent': BROWSER_UA,
  Accept: 'application/json, text/plain, */*',
  'Accept-Language': 'en-US,en;q=0.9',
  Origin: 'https://www.nasdaq.com',
  Referer: 'https://www.nasdaq.com/',
};

/** ticker -> { mc, px, sec, ind, n } */
export async function nasdaqScreener() {
  const out = new Map();
  try {
    const json = await request('https://api.nasdaq.com/api/screener/stocks?tableonly=true&limit=25000&offset=0&download=true', {
      headers: NASDAQ_HEADERS,
      retries: 3,
      timeoutMs: 90000,
    });
    for (const r of json?.data?.rows || []) {
      const t = canonTicker(r.symbol);
      if (!t) continue;
      out.set(t, {
        n: r.name || null,
        mc: num(r.marketCap) || null,
        px: num(r.lastsale),
        sec: r.sector || null,
        ind: r.industry || null,
      });
    }
    log(`Nasdaq screener: ${out.size} rows`);
  } catch (err) {
    log(`Nasdaq screener unavailable (${err.message}); falling back to SEC share counts`);
  }
  return out;
}

/** SEC list of all listed tickers with CIK + exchange. */
export async function secTickerList() {
  try {
    const json = await secGet('https://www.sec.gov/files/company_tickers_exchange.json');
    const f = json.fields;
    const iC = f.indexOf('cik'), iN = f.indexOf('name'), iT = f.indexOf('ticker'), iE = f.indexOf('exchange');
    return json.data.map((r) => ({ cik: r[iC], name: r[iN], ticker: r[iT], exchange: r[iE] }));
  } catch (err) {
    log(`SEC ticker list unavailable: ${err.message}`);
    return [];
  }
}

/** cik -> latest reported common shares outstanding (dei cover-page tag), from SEC XBRL frames. */
export async function secSharesOutstanding() {
  const shares = new Map();
  const today = todayISO();
  for (let back = 0; back < 3; back++) {
    const qe = quarterEnd(today, back);
    const [y, m] = qe.split('-').map(Number);
    const frame = `CY${y}Q${Math.ceil(m / 3)}I`;
    try {
      const json = await secGet(`https://data.sec.gov/api/xbrl/frames/dei/EntityCommonStockSharesOutstanding/shares/${frame}.json`);
      for (const d of json.data || []) if (!shares.has(d.cik) && d.val > 0) shares.set(d.cik, d.val);
    } catch {
      /* frame not published yet */
    }
  }
  log(`SEC shares outstanding: ${shares.size} companies`);
  return shares;
}

const TV_EXCHANGE = { Nasdaq: 'NASDAQ', NYSE: 'NYSE', CBOE: 'CBOE', OTC: 'OTC' };
const YAHOO_EXCHANGE = { NMS: 'NASDAQ', NGM: 'NASDAQ', NCM: 'NASDAQ', NAS: 'NASDAQ', NYQ: 'NYSE', NYS: 'NYSE', PCX: 'AMEX', ASE: 'AMEX', AMX: 'AMEX', BTS: 'CBOE', BATS: 'CBOE', PNK: 'OTC', OQB: 'OTC', OQX: 'OTC' };

/** TradingView symbol like NASDAQ:AAPL or NYSE:BRK.B (falls back to the bare ticker, which TradingView resolves). */
export function tradingViewSymbol(ticker, { secExchange, yahooExchange } = {}) {
  const ex = TV_EXCHANGE[secExchange] || YAHOO_EXCHANGE[yahooExchange];
  return ex ? `${ex}:${ticker}` : ticker;
}
