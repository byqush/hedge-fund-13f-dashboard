// CUSIP -> ticker mapping via OpenFIGI (free; faster with OPENFIGI_API_KEY), with an SEC name-match fallback.
import { request, createPacer } from './http.mjs';
import { canonTicker, todayISO, addDays, log } from './util.mjs';

const RETRY_UNMAPPED_DAYS = 30;

const STOP = new Set(
  'INC INCORPORATED CORP CORPORATION CO COMPANY LTD LIMITED PLC HOLDINGS HOLDING HLDGS HLDG GROUP GRP THE SA NV AG SE LP LLC TR TRUST NEW COM CL CLASS ORD SHS DEL DE INTL INTERNATIONAL ADR ADS SPONSORED SPON NA N V S A'.split(' '),
);
export function normName(s) {
  return String(s || '')
    .toUpperCase()
    .replace(/\/[A-Z]{2,3}\/?/g, ' ') // "/DE/"
    .replace(/&/g, ' AND ')
    .replace(/[^A-Z0-9 ]+/g, ' ')
    .split(/\s+/)
    .filter((w) => w && !STOP.has(w))
    .join(' ');
}

function needsLookup(entry) {
  if (!entry) return true;
  if (entry.t) return false;
  return !entry.at || entry.at < addDays(todayISO(), -RETRY_UNMAPPED_DAYS);
}

function pickFigi(data) {
  if (!Array.isArray(data) || !data.length) return null;
  const rank = (d) => (d.marketSector === 'Equity' ? 0 : 1) + (d.ticker ? 0 : 5);
  return [...data].sort((a, b) => rank(a) - rank(b))[0];
}

/**
 * @param {string[]} cusips
 * @param {Record<string, any>} cache mutated in place
 * @param {{nameHints: Map<string,string>, secTickers: {ticker:string,name:string}[]}} ctx
 */
export async function mapCusips(cusips, cache, { nameHints = new Map(), secTickers = [] } = {}) {
  const todo = [...new Set(cusips)].filter((c) => needsLookup(cache[c]));
  if (!todo.length) return { looked: 0, mapped: 0 };
  const apiKey = process.env.OPENFIGI_API_KEY;
  const batch = apiKey ? 100 : 10;
  // Free tier: 25 requests / minute (no key) or 25 / 6 seconds (with key).
  const pace = createPacer(apiKey ? 260 : 2500);
  const headers = { 'Content-Type': 'application/json', ...(apiKey ? { 'X-OPENFIGI-APIKEY': apiKey } : {}) };
  log(`OpenFIGI: mapping ${todo.length} CUSIPs (${apiKey ? 'with' : 'without'} API key)`);

  let mapped = 0;
  const at = todayISO();
  for (let i = 0; i < todo.length; i += batch) {
    const chunk = todo.slice(i, i + batch);
    let res;
    try {
      res = await request('https://api.openfigi.com/v3/mapping', {
        method: 'POST',
        headers,
        body: JSON.stringify(chunk.map((c) => ({ idType: 'ID_CUSIP', idValue: c, exchCode: 'US' }))),
        pace,
        retries: 6,
      });
    } catch (err) {
      log(`OpenFIGI batch failed: ${err.message}`);
      continue;
    }
    chunk.forEach((c, j) => {
      const d = pickFigi(res?.[j]?.data);
      if (d?.ticker) {
        cache[c] = { t: canonTicker(d.ticker), n: d.name || null, st: d.securityType2 || d.securityType || null, src: 'figi', at };
        mapped++;
      } else {
        cache[c] = { t: null, src: 'none', at };
      }
    });
    if ((i / batch) % 20 === 0) log(`  OpenFIGI ${Math.min(i + batch, todo.length)}/${todo.length}`);
  }

  // Fallback: exact normalised-name match against SEC's ticker list (only when unambiguous).
  if (secTickers.length) {
    const byName = new Map();
    for (const s of secTickers) {
      const k = normName(s.name);
      if (!k) continue;
      if (!byName.has(k)) byName.set(k, new Set());
      byName.get(k).add(canonTicker(s.ticker));
    }
    for (const c of todo) {
      if (cache[c]?.t) continue;
      const hint = nameHints.get(c);
      const hits = hint ? byName.get(normName(hint)) : null;
      if (hits && hits.size === 1) {
        cache[c] = { t: [...hits][0], n: hint, src: 'name', at };
        mapped++;
      }
    }
  }
  return { looked: todo.length, mapped };
}
