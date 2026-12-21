// Every US-listed ETF and ETN, for the "All ETFs" tab. Three public bulk requests, no per-fund calls:
//   - Nasdaq Trader symbol directory (nasdaqlisted.txt + otherlisted.txt): every listed security, its exchange and an ETF flag
//   - Nasdaq's ETF screener: last price, day change and 1-year change for ~5,500 exchange-traded products
// Issuer, asset class, leverage and ETN are read from each fund's name (pure functions below, unit-tested).
import { request, BROWSER_UA } from './http.mjs';
import { canonTicker, num, round, log } from './util.mjs';

const SYMBOL_DIRECTORY = 'https://www.nasdaqtrader.com/dynamic/SymDir';
const ETF_SCREENER = 'https://api.nasdaq.com/api/screener/etf?tableonly=true&limit=25000&offset=0&download=true';
const NASDAQ_HEADERS = {
  'User-Agent': BROWSER_UA,
  Accept: 'application/json, text/plain, */*',
  'Accept-Language': 'en-US,en;q=0.9',
  Origin: 'https://www.nasdaq.com',
  Referer: 'https://www.nasdaq.com/',
};

/**
 * Listing exchanges, in filter order. Codes are the symbol directory's own (otherlisted.txt "Exchange";
 * nasdaqlisted.txt is all Nasdaq, coded Q here). F and M are not in Nasdaq Trader's published definitions;
 * the directory's own test issues name them ("TXSE Test Stk", "NYSE Texas, Inc. TEST"). tv = TradingView prefix.
 */
export const EXCHANGES = [
  { code: 'P', name: 'NYSE Arca', tv: 'AMEX' },
  { code: 'Q', name: 'Nasdaq', tv: 'NASDAQ' },
  { code: 'Z', name: 'Cboe BZX', tv: 'CBOE' },
  { code: 'N', name: 'NYSE', tv: 'NYSE' },
  { code: 'A', name: 'NYSE American', tv: 'AMEX' },
  { code: 'V', name: 'IEX', tv: null },
  { code: 'F', name: 'TXSE', tv: null },
  { code: 'M', name: 'NYSE Texas', tv: null },
];

export const ASSET_CLASSES = ['Equity', 'Fixed income', 'Commodities', 'Crypto', 'Currency', 'Volatility', 'Real estate', 'Multi-asset', 'Alternatives'];

// ---------- parsing ----------

/**
 * Parse nasdaqlisted.txt / otherlisted.txt (pipe-delimited, header row, "File Creation Time" footer).
 * Columns are found by header name. Test issues are dropped.
 * @returns {{t:string, n:string, ex:string, etf:boolean}[]}
 */
export function parseSymbolDirectory(text) {
  const lines = String(text).split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 2) throw new Error('symbol directory: empty file');
  const head = lines[0].split('|').map((h) => h.trim());
  const col = (...names) => head.findIndex((h) => names.includes(h));
  const iSym = col('Symbol', 'ACT Symbol');
  const iName = col('Security Name');
  const iEx = col('Exchange');
  const iEtf = col('ETF');
  const iTest = col('Test Issue');
  if (iSym < 0 || iName < 0 || iEtf < 0) throw new Error(`symbol directory: unexpected header "${lines[0].slice(0, 80)}"`);
  const out = [];
  for (const line of lines.slice(1)) {
    if (line.startsWith('File Creation Time')) continue;
    const c = line.split('|');
    if (iTest >= 0 && c[iTest] === 'Y') continue;
    const t = canonTicker(c[iSym]);
    if (!t) continue;
    out.push({ t, n: (c[iName] || '').replace(/\s+/g, ' ').trim(), ex: iEx >= 0 ? (c[iEx] || '').trim() : 'Q', etf: c[iEtf] === 'Y' });
  }
  return out;
}

const pctNum = (s) => {
  if (s === null || s === undefined) return null;
  const str = String(s).trim();
  if (!str || /^(UNCH|NA|N\/A|--)$/i.test(str)) return str.toUpperCase() === 'UNCH' ? 0 : null;
  const v = num(str);
  return v === null ? null : v / 100;
};

/**
 * Parse Nasdaq's ETF screener JSON (download form: data.data.rows; table form: data.records.data.rows).
 * @returns {{asOf: string|null, rows: Map<string, {n:string|null, px:number|null, chg:number|null, r1y:number|null}>}}
 */
export function parseEtfScreener(json) {
  const d = json?.data || {};
  const rows = d.data?.rows || d.records?.data?.rows || d.rows;
  if (!Array.isArray(rows)) throw new Error('ETF screener: no rows');
  const out = new Map();
  for (const r of rows) {
    const t = canonTicker(r.symbol);
    if (!t) continue;
    const px = num(r.lastSalePrice);
    out.set(t, {
      n: r.companyName || null,
      px: px && px > 0 ? round(px, 4) : null,
      chg: round(pctNum(r.percentageChange), 4),
      r1y: round(pctNum(r.oneYearPercentage), 4),
    });
  }
  return { asOf: parseNasdaqTime(d.dataAsOf || d.asOf || null), rows: out };
}

/** "12/18/2026 7:59:00 PM" (US Eastern) -> "2026-12-18"; anything else -> null. */
export function parseNasdaqTime(s) {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(String(s || ''));
  return m ? `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}` : null;
}

// ---------- reading a fund's name ----------

const clean = (name) =>
  String(name || '')
    .replace(/[\u2010-\u2015\u2212]/g, '-') // dashes and minus signs
    .replace(/(\d)\s*[×?]/g, '$1x') // "3×", and "3?" where the × was lost in encoding
    .replace(/\s+/g, ' ')
    .trim();

const PROSHARES = /^ProShares\b/i;
// Words that make "short"/"ultra short" a bond maturity, not a bet against something.
const MATURITY = /\b(?:ultra[- ]?short|short)[- ](?:term|duration|maturity|dated|horizon)\b|\bultra[- ]?short (?:income|bond|treasury|t-bill|muni|municipal|government|fixed|investment|tax|tips|cash|credit|core|option)\b|\blong[\/ -]short\b/gi;
const BOND_WORD = /^(?:Income|Bond|Bonds|Treasury|Treasuries|T-Bill|Muni|Municipal|Government|Fixed|Investment|Tax|TIPS|Cash|Credit|Core|Duration|Term|Maturity)\b/;
const INVERSE_WORD = /\b(?:Bear|Inverse|Short)\b/i;

/**
 * Daily leverage factor from a fund's name: 2 = 2x, -1 = inverse, -3 = 3x inverse; null when the name states
 * no factor (then `type` may still say leveraged/inverse). Rules, in order:
 *  1. ProShares wording: UltraPro 3, UltraPro Short -3, UltraShort -2, Ultra 2, Short -1 (ProShares names only,
 *     except UltraPro / UltraShort which no other family uses as fund words).
 *  2. An explicit factor: "3X", "2x", "-3x", "1.5X", "3×", "3 Leveraged"; negative with Bear / Inverse / Short.
 *  3. "Double Long/Short", "Triple Long/Short".
 *  4. "Leveraged" with no number (not "Leveraged Loan"): leveraged, factor unknown.
 *  5. Bear / Inverse / Short together with "Daily": -1.
 * Short-term, short-duration and ultra-short bond funds and long/short funds are not inverse.
 * `reset` is how often the fund resets to its factor: daily unless the name says monthly, quarterly or weekly.
 * @param {string} name
 * @param {string} [ticker] for the few funds whose factor isn't in their name (see FACTOR_OVERRIDES)
 * @returns {{factor: number|null, type: 'leveraged'|'inverse'|null, reset: 'daily'|'weekly'|'monthly'|'quarterly'|null}}
 */
export function leverageOf(name, ticker) {
  const none = { factor: null, type: null, reset: null };
  const n = clean(name);
  if (!n) return none;
  const reset = /\bMonthly\b/i.test(n) ? 'monthly' : /\bQuarterly\b/i.test(n) ? 'quarterly' : /\bWeekly\b/i.test(n) ? 'weekly' : 'daily';
  const typed = (factor, type) => (type ? { factor, type, reset } : none);
  const result = (f) => typed(f, f === null ? null : f < 0 ? 'inverse' : f > 1 ? 'leveraged' : null);
  if (ticker && FACTOR_OVERRIDES[ticker] && FACTOR_OVERRIDES[ticker].match.test(n)) return result(FACTOR_OVERRIDES[ticker].factor);

  // 1. ProShares
  const pro = PROSHARES.test(n);
  if (/\bUltraPro Short\b/.test(n)) return result(-3);
  if (/\bUltraPro\b/.test(n)) return result(3);
  const us = /\bUltraShort\b\s*(\S*)/.exec(n);
  if (us && (pro || !BOND_WORD.test(us[1]))) return result(-2);
  if (pro && /^ProShares Ultra\b/i.test(n)) return result(2);
  if (pro && /^ProShares Short\b(?![- ](?:Term|Duration|Maturity))/i.test(n)) return result(-1);

  const text = n.replace(MATURITY, ' ');
  const inverse = INVERSE_WORD.test(text);

  // 2. explicit factor
  const m =
    /(?:^|[\s(\/])([-+]?)(\d+(?:\.\d+)?)x(?=$|[^a-z0-9])/i.exec(text) ||
    /(?:^|\s)([-+]?)(\d+(?:\.\d+)?)\s+(?:Inverse\s+)?Leveraged\b/i.exec(text);
  if (m) {
    const k = Number(m[2]);
    if (k > 0 && k <= 10) {
      const neg = m[1] === '-' || inverse;
      if (neg) return result(-k);
      if (k > 1) return result(k);
      return none; // "1x" long: not leveraged
    }
  }

  // 3. double / triple
  const dt = /\b(Double|Triple)\s+(Long|Short)\b/i.exec(text);
  if (dt) return result((dt[1].toLowerCase() === 'double' ? 2 : 3) * (dt[2].toLowerCase() === 'short' ? -1 : 1));

  // 4. "Leveraged" without a number
  if (/\bLeveraged\b(?!\s+Loans?\b)/i.test(text)) return typed(null, inverse ? 'inverse' : 'leveraged');

  // 5. daily inverse
  if (inverse && /\bDaily\b/i.test(text)) return result(-1);
  return none;
}

/** Funds whose names don't carry their factor (the issuer changed it later). `match` guards against ticker reuse. */
export const FACTOR_OVERRIDES = {
  // ProShares prospectus: since 2018 these target 1.5x and -0.5x the daily return of the VIX short-term futures index.
  UVXY: { factor: 1.5, match: /Ultra VIX/i },
  SVXY: { factor: -0.5, match: /Short VIX/i },
};

/** Exchange-traded note: the name says ETN / exchange-traded notes (a fund named for the stock ETN is not one). */
export function isEtn(name) {
  const n = clean(name);
  if (/\bExchange[- ]Traded Notes?\b/i.test(n)) return true;
  if (!/\bETNs?\b/.test(n)) return false;
  return !/\b(?:ETF|Fund)\b/i.test(n);
}

/** Fund families by the start of the name, longest first where one is a prefix of another. */
const ISSUERS = [
  [/^iShares\b/i, 'iShares'],
  [/^(?:State Street )?SPDR\b|^State Street\b/i, 'State Street SPDR'],
  [/^Invesco\b/i, 'Invesco'],
  [/^Vanguard\b/i, 'Vanguard'],
  [/^Schwab\b/i, 'Schwab'],
  [/^(?:First Trust|FT Vest|FT Cboe Vest|FT\b)/i, 'First Trust'],
  [/^ProShares\b|^UltraPro\b|^UltraShort\b/i, 'ProShares'],
  [/^Direxion\b/i, 'Direxion'],
  [/^Global X\b/i, 'Global X'],
  [/^WisdomTree\b/i, 'WisdomTree'],
  [/^VanEck\b/i, 'VanEck'],
  [/^(?:JPMorgan|J\.P\. Morgan)\b/i, 'JPMorgan'],
  [/^Fidelity\b/i, 'Fidelity'],
  [/^Pacer\b/i, 'Pacer'],
  [/^PGIM\b/i, 'PGIM'],
  [/^Franklin\b/i, 'Franklin Templeton'],
  [/^YieldMax\b/i, 'YieldMax'],
  [/^AllianzIM\b/i, 'AllianzIM'],
  [/^Northern Trust\b|^FlexShares\b/i, 'Northern Trust'],
  [/^Goldman Sachs\b/i, 'Goldman Sachs'],
  [/^Amplify\b/i, 'Amplify'],
  [/^Calamos\b/i, 'Calamos'],
  [/^Roundhill\b/i, 'Roundhill'],
  [/^Xtrackers\b/i, 'Xtrackers'],
  [/^T\. ?Rowe Price\b/i, 'T. Rowe Price'],
  [/^Simplify\b/i, 'Simplify'],
  [/^MicroSectors\b|^MAX\b/i, 'MicroSectors'],
  [/^Harbor\b/i, 'Harbor'],
  [/^Dimensional\b/i, 'Dimensional'],
  [/^Avantis\b/i, 'Avantis'],
  [/^T-Rex\b/i, 'T-Rex'],
  [/^REX\b/i, 'REX'],
  [/^Nuveen\b/i, 'Nuveen'],
  [/^KraneShares\b/i, 'KraneShares'],
  [/^Capital Group\b/i, 'Capital Group'],
  [/^Virtus\b/i, 'Virtus'],
  [/^American Century\b/i, 'American Century'],
  [/^AB\b/, 'AllianceBernstein'],
  [/^VictoryShares\b/i, 'VictoryShares'],
  [/^Columbia\b/i, 'Columbia'],
  [/^BNY Mellon\b|^BNY\b/i, 'BNY'],
  [/^PIMCO\b/i, 'PIMCO'],
  [/^John Hancock\b/i, 'John Hancock'],
  [/^TrueShares\b/i, 'TrueShares'],
  [/^NYLI\b|^NYLIM\b/i, 'New York Life'],
  [/^Hartford\b/i, 'Hartford'],
  [/^BondBloxx\b/i, 'BondBloxx'],
  [/^ALPS\b/i, 'ALPS'],
  [/^NEOS\b/i, 'NEOS'],
  [/^Cambria\b/i, 'Cambria'],
  [/^Janus Henderson\b/i, 'Janus Henderson'],
  [/^Sprott\b/i, 'Sprott'],
  [/^Principal\b/i, 'Principal'],
  [/^Aptus\b/i, 'Aptus'],
  [/^Grayscale\b/i, 'Grayscale'],
  [/^Kurv\b/i, 'Kurv'],
  [/^Alpha Architect\b|^EA\b/i, 'Alpha Architect'],
  [/^Tema\b/i, 'Tema'],
  [/^Neuberger\b/i, 'Neuberger Berman'],
  [/^VistaShares\b/i, 'VistaShares'],
  [/^AdvisorShares\b/i, 'AdvisorShares'],
  [/^Themes\b/i, 'Themes'],
  [/^TCW\b/i, 'TCW'],
  [/^Nomura\b/i, 'Nomura'],
  [/^MFS\b/i, 'MFS'],
  [/^F\/m\b/i, 'F/m'],
  [/^Allspring\b/i, 'Allspring'],
  [/^Tuttle\b/i, 'Tuttle'],
  [/^Matthews\b/i, 'Matthews'],
  [/^Federated Hermes\b/i, 'Federated Hermes'],
  [/^ARK\b/, 'ARK'],
  [/^abrdn\b/i, 'abrdn'],
  [/^Strive\b/i, 'Strive'],
  [/^SEI\b/, 'SEI'],
  [/^Eaton Vance\b/i, 'Eaton Vance'],
  [/^21Shares\b/i, '21Shares'],
  [/^Touchstone\b/i, 'Touchstone'],
  [/^Teucrium\b/i, 'Teucrium'],
  [/^Lazard\b/i, 'Lazard'],
  [/^GMO\b/, 'GMO'],
  [/^DoubleLine\b/i, 'DoubleLine'],
  [/^Bitwise\b/i, 'Bitwise'],
  [/^Thrivent\b/i, 'Thrivent'],
  [/^Motley Fool\b/i, 'Motley Fool'],
  [/^Morgan Stanley\b/i, 'Morgan Stanley'],
  [/^Corgi\b/i, 'Corgi'],
  [/^Leverage Shares\b/i, 'Leverage Shares'],
  [/^Defiance\b/i, 'Defiance'],
  [/^GraniteShares\b/i, 'GraniteShares'],
  [/^Tradr\b/i, 'Tradr'],
  [/^Innovator\b/i, 'Innovator'],
  [/^iPath\b/i, 'iPath'],
  [/^ETRACS\b/i, 'ETRACS'],
  [/^Volatility Shares\b/i, 'Volatility Shares'],
  [/^United States\b|^US Commodity\b/i, 'US Commodity Funds'],
  [/^Horizon Kinetics\b/i, 'Horizon Kinetics'],
  [/^Cohen & Steers\b/i, 'Cohen & Steers'],
  [/^Texas Capital\b/i, 'Texas Capital'],
  [/^Sterling Capital\b/i, 'Sterling Capital'],
  [/^Russell Investments\b/i, 'Russell Investments'],
  [/^Overlay Shares\b/i, 'Overlay Shares'],
  [/^Return Stacked\b/i, 'Return Stacked'],
  [/^Timothy Plan\b/i, 'Timothy Plan'],
  [/^Guinness Atkinson\b/i, 'Guinness Atkinson'],
  [/^First Eagle\b/i, 'First Eagle'],
  [/^Hotchkis\b/i, 'Hotchkis & Wiley'],
  [/^American Beacon\b/i, 'American Beacon'],
  [/^Angel Oak\b/i, 'Angel Oak'],
  [/^Baillie Gifford\b/i, 'Baillie Gifford'],
  [/^Man\b/, 'Man Group'],
  [/^Brown Advisory\b/i, 'Brown Advisory'],
  [/^Natixis\b/i, 'Natixis'],
  [/^Putnam\b/i, 'Putnam'],
  [/^William Blair\b/i, 'William Blair'],
  [/^Pictet\b/i, 'Pictet'],
  [/^Calvert\b/i, 'Calvert'],
  [/^Davis\b/i, 'Davis'],
  [/^Strategy Shares\b/i, 'Strategy Shares'],
  [/^Canary\b/i, 'Canary'],
  [/^Nicholas\b/i, 'Nicholas'],
  [/^Rareview\b/i, 'Rareview'],
  [/^DB\b/, 'Deutsche Bank'],
  [/^USCF\b/i, 'US Commodity Funds'],
];

/** Fund family from the name, or null when it isn't one of the families above. */
export function issuerOf(name) {
  // Some trusts and notes put their legal form first: "Common Shares of Beneficial Interest of Bitwise ...".
  const n = clean(name).replace(/^(?:Common Shares of Beneficial Interest of|Medium-Term Senior Notes, Series \w+,)\s+/i, '');
  for (const [re, label] of ISSUERS) if (re.test(n)) return label;
  return null;
}

const CRYPTO =
  /\b(?:Bitcoin|Ether|Ethereum|Solana|Crypto(?:currency)?|Dogecoin|Litecoin|Cardano|Avalanche|Chainlink|Polkadot|Hedera|Stellar|Sui|Hyperliquid|Zcash|Tron|Ripple|Bittensor|Aptos)\b/i;
const CRYPTO_TICKER = /\b(?:BTC|ETH|SOL|XRP|DOGE|LTC|AVAX|LINK|HBAR|SUI|TRX|XLM|HYPE|ZEC|TAO)\b/;
const CRYPTO_EQUITY = /\b(?:Miners?|Mining|Industry|Innovators|Adopters|Equit(?:y|ies)|Stocks|Companies|Blockchain|Economy|Infrastructure|Treasury Compan)/i;
const COMMODITY =
  /\b(?:Gold|Silver|Platinum|Palladium|Copper|Crude|Oil|Natural Gas|Commodit(?:y|ies)|Agricultur\w*|Grains?|Wheat|Corn|Soybeans?|Sugar|Coffee|Cocoa|Cattle|Livestock|Carbon (?:Allowances?|Credits?|Strategy|Futures)|Metals?|Brent|Gasoline|Precious)\b|\bCarbon Exchange-Traded/i;
const COMMODITY_EQUITY =
  /\b(?:Miners?|Mining|Producers?|Explorers?|Exploration|E&P|Royalt\w*|Compan\w*|Equit(?:y|ies)|Stocks?|Services|Equipment|Drilling|Refin\w*|Midstream|Pipelines?|Infrastructure|Energy|Transition|Battery|Clean|Big Oil|Rare Earths?|Oil & Gas|Power|Electrification)\b|\bExp\.|\bProd\./i;
const BOND =
  /\b(?:Bonds?|Debt|Fixed Income|Treasur(?:y|ies)|T-Bills?|Bills|Munis?|Municipal|Corporate|Credit|High Yield|Aggregate|TIPS|Inflation[- ]Protected|Mortgage|MBS|CMBS|ABS|CLOs?|Loans?|Floating Rate|Duration|Securitized|Convertibles?|Preferred|Government|Agency|Sovereign|Money Market|Ultra[- ]?Short|Short[- ]Term|Maturity|Box)\b/i;
const ALT_STRONG = /\b(?:Managed Futures|Long[\/ -]Short|Market Neutral|Merger Arbitrage|Arbitrage|Hedge Fund|Absolute Return|Tail Risk|Trend Following|Event[- ]Driven|Multi-Strategy)\b/i;
const MULTI_STRONG = /\b(?:Multi[- ]Asset|Balanced|Target Date|Target Risk|Risk Parity|All Weather|\d0\/\d0)\b/i;
const CURRENCY =
  /\bCurrenc(?:y|ies)\b|\bCurrencyShares\b|\b(?:US |U\.S\. )?Dollar (?:Index|Bullish|Bearish)\b|\b(?:Euro|Yen|Yuan|Swiss Franc|British Pound|Renminbi)\b(?!\s*(?:Stoxx|STOXX|Zone|pe))/i;
const BOND_AFTER_ULTRASHORT = /\bUltraShort\b(?!\s+(?:Income|Bond|Bonds|Treasury|T-Bill|Muni|Municipal|Government|Fixed|Investment|Tax|TIPS|Cash|Credit|Core|Duration|Term|Maturity)\b)/g;

/**
 * Coarse asset class from the name: Equity when nothing else fits. Funds about a commodity's or crypto's companies
 * ("Gold Miners", "Bitcoin Miners", "Oil & Gas Exp. & Prod.") are Equity.
 */
export function assetClassOf(name) {
  // Leverage wording says nothing about the asset ("ProShares UltraShort Dow30" is not an ultra-short bond fund).
  const n = clean(name).replace(/\bUltraPro(?: Short)?\b/g, ' ').replace(BOND_AFTER_ULTRASHORT, ' ');
  if (/\bVIX\b|\bVolatility (?:Futures|Index Futures|Premium)\b|\b(?:Long|Short) Volatility\b/i.test(n)) return 'Volatility';
  if (CRYPTO.test(n) || CRYPTO_TICKER.test(n)) return CRYPTO_EQUITY.test(n) ? 'Equity' : 'Crypto';
  const bond = BOND.test(n);
  const equity = /\b(?:Equit(?:y|ies)|Stocks?)\b/i.test(n);
  if (ALT_STRONG.test(n) || (/\bAlternatives?\b/i.test(n) && !bond)) return 'Alternatives';
  if (MULTI_STRONG.test(n) || (/\bAllocation\b/i.test(n) && !bond && !equity && !/\bCapital Allocation\b/i.test(n))) return 'Multi-asset';
  if (CURRENCY.test(n) && !/\bHedged\b/i.test(n)) return bond ? 'Fixed income' : equity ? 'Equity' : 'Currency';
  if (COMMODITY.test(n)) return COMMODITY_EQUITY.test(n) ? 'Equity' : 'Commodities';
  if (/\b(?:Debt|Bonds?)\b/i.test(n)) return 'Fixed income';
  if (/\b(?:Real Estate|REITs?|Realty)\b/i.test(n)) return 'Real estate';
  return bond ? 'Fixed income' : 'Equity';
}

/** Words that are tickers of listed companies but, inside a fund name, mean something else. */
const NOT_A_STOCK = new Set(['AI', 'ETF', 'ETNS', 'MSCI', 'CSI', 'WTI', 'FTSE', 'ICE', 'DOW', 'FANG', 'MAX', 'REX', 'USA', 'US', 'BTC', 'ETH', 'SOL', 'XRP', 'VIX', 'NYSE', 'CBOE', 'CME', 'LP', 'II', 'III', 'NEW', 'AND', 'ESG', 'EM', 'EAFE', 'REIT', 'TIPS', 'MLP', 'CLO', 'ADR', 'IPO', 'SPAC', 'ARK', 'KBW', 'ONE', 'ALL', 'CEO', 'TOP', 'BIG', 'NEXT', 'LONG', 'HYPE', 'MANGOS']);
// Sector, region, asset and index words: a fund built on one of these is not a single-stock fund, even where a
// listed company's name starts with the same word ("Gold Fields", "Energy Transfer", "Bitcoin Depot").
const GENERIC = new Set(
  ('gold|silver|copper|corn|wheat|soybeans|sugar|coffee|cocoa|cattle|energy|materials|utilities|financial|financials|industrials|technology|tech|' +
    'retail|transportation|airlines|travel|innovation|quantum|quantum computing|memory|space|bitcoin|ether|ethereum|solana|xrp|dogecoin|cardano|' +
    'avalanche|stellar|sui|hype|chainlink|litecoin|crypto|cryptocurrency|blockchain|india|china|chinese|japan|brazil|taiwan|korea|south korea|mexico|' +
    'europe|euro|yen|dollar|world|global|international|emerging|emerging markets|healthcare|health care|biotech|biotechnology|real estate|reit|' +
    'regional banks|banks|semiconductor|semiconductors|natural gas|crude oil|oil|platinum|palladium|uranium|lithium|nuclear|cannabis|treasury|' +
    'homebuilders|pharmaceutical|robotics|cloud|cloud computing|internet|software|cybersecurity|defense|aerospace|magnificent|magnificent seven|' +
    'mid cap|small cap|large cap|micro cap|high yield|consumer staples|consumer discretionary|communication services|growth|value|dividend|' +
    'momentum|quality|income|bond|bonds|credit|commodities|commodity|metals|infrastructure|transports|auto|autos|electric vehicles|solar|' +
    'clean energy|water|agriculture|gaming|sports|media|telecom|insurance|fintech|payments|data|big data|private|private companies|founders|' +
    'vix|volatility|futures|natural resources|precious metals|silver miners|gold miners|miners|mining|oil and gas|oil & gas|' +
    's&p|s&p500|nasdaq|dow|russell|nyse|msci|ftse|bloomberg|cboe|qqq|spy|innovation|world stock|all world|total market')
    .split('|'),
);
const BRAND_PREFIX = /^\S+(?:\s+(?:Shares|Daily|Capital|Target))*\s+/;
const LEVERAGE_WORDS =
  /(?:^|\s)(?:[-+]?\d+(?:\.\d+)?x|Ultra|UltraPro|UltraShort|Short|Long|Bull|Bear|Inverse|Leveraged|Daily|Target|Monthly|Quarterly|Weekly|ETFs?|ETNs?|Shares|Shrs|Fund|Trust|Index|Strategy|Plus|Income|\+|Inc\.?|T-REX|REX|MAX|Triple Threat|Pure|K-1 Free|No K-1)(?=$|\s)/gi;

/** What a leveraged fund's name is built on, once the brand and the leverage words are gone ("SK hynix", "S&P500"). */
export function underlyingOf(name) {
  let n = ` ${clean(name).replace(BRAND_PREFIX, ' ').replace(/\bdue\b.*$/i, '')} `;
  for (let i = 0; i < 3; i++) n = n.replace(LEVERAGE_WORDS, ' ');
  return n.replace(/[,.;:]+(?=\s|$)/g, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * The listed company a leveraged or inverse fund is built on, or null: a ticker in its name ("Direxion Daily TSLA
 * Bull 2X", "ProShares Ultra COIN", "Corgi BRKB 2x Daily"), or what's left of the name once the brand and the
 * leverage words are gone, when that is a listed company's name ("T-Rex 2X Long Apple Daily Target") or a one-word
 * brand like "SpaceX". `isStock(t)`: t is a listed company (not a fund). `isCompany(words)`: a listed company's
 * name starts with these words.
 */
export function singleStockOf(name, isStock, isCompany = () => false) {
  const etn = isEtn(name); // in an ETN's name "ETN" is the product; in "2X Long ETN Daily ETF" it is Eaton's ticker
  const n = clean(name).replace(BRAND_PREFIX, ' '); // the brand is never the underlying
  for (const m of n.matchAll(/(?:^|[\s(])([A-Z][A-Z0-9]{1,4}(?:\.[A-Z])?)(?=$|[\s),])/g)) {
    const t = m[1];
    if (NOT_A_STOCK.has(t) || (etn && t === 'ETN')) continue;
    if (isStock(t)) return t;
  }
  const rest = underlyingOf(name);
  if (!rest || /\d/.test(rest) || rest.split(' ').length > 3 || GENERIC.has(rest.toLowerCase()) || NOT_A_STOCK.has(rest)) return null;
  if (/^[A-Z]{1,5}$/.test(rest)) {
    if (isStock(rest)) return rest; // one-letter tickers ("2x Long P Daily")
    const cls = rest.replace(/^([A-Z]{2,4})([AB])$/, '$1.$2'); // BRKB -> BRK.B
    return cls !== rest && isStock(cls) ? cls : null;
  }
  if (isCompany(rest)) return rest;
  return /^[A-Z][a-z]+[A-Z][A-Za-z]*$/.test(rest) ? rest : null; // SpaceX
}

// ---------- the list ----------

/**
 * Build the compact list written to public/data/all-etfs.json.
 * Universe: directory rows flagged ETF, plus listed rows the ETF screener carries or whose name says ETN.
 * Row: [ticker, name, exchange, issuer, asset class, factor, flags, price, day change, 1-year change]
 * exchange / issuer / asset class index the lookup arrays; factor is the leverage factor or null when the name doesn't
 * state one; flags: 1 = ETN, 2 = single-stock, 4 = leveraged, 8 = inverse, 16 / 32 / 64 = resets monthly / quarterly /
 * weekly instead of daily.
 */
export function buildAllEtfs({ directory, screener, asOf = null, generatedAt = new Date().toISOString() }) {
  const listed = new Map();
  for (const r of directory) if (!listed.has(r.t)) listed.set(r.t, r);
  const stock = (t) => {
    const r = listed.get(t);
    return !!r && !r.etf && !isEtn(r.n) && !screener.has(t);
  };
  // Leading words of every listed company's name, to recognise "Apple", "SK hynix", "Anthropic" in fund names.
  const leads = new Set();
  for (const r of listed.values()) {
    if (!stock(r.t)) continue;
    const w = r.n.toLowerCase().replace(/[,.]/g, ' ').split(/\s+/).filter(Boolean);
    leads.add(w[0]);
    if (w.length > 1) leads.add(`${w[0]} ${w[1]}`);
  }
  const company = (words) => leads.has(words.toLowerCase().replace(/[,.]/g, ' ').replace(/\s+/g, ' ').trim());
  const exIdx = new Map(EXCHANGES.map((e, i) => [e.code, i]));
  const issuers = [];
  const issuerIdx = new Map();
  const rows = [];
  for (const r of listed.values()) {
    const q = screener.get(r.t);
    const etn = isEtn(r.n);
    if (!r.etf && !q && !etn) continue;
    const lev = leverageOf(r.n, r.t);
    const single = lev.type ? singleStockOf(r.n, stock, company) : null;
    const iss = issuerOf(r.n);
    if (iss && !issuerIdx.has(iss)) { issuerIdx.set(iss, issuers.length); issuers.push(iss); }
    const flags =
      (etn ? 1 : 0) |
      (single ? 2 : 0) |
      (lev.type === 'leveraged' ? 4 : 0) |
      (lev.type === 'inverse' ? 8 : 0) |
      ({ monthly: 16, quarterly: 32, weekly: 64 }[lev.reset] || 0);
    rows.push([
      r.t,
      r.n,
      exIdx.has(r.ex) ? exIdx.get(r.ex) : null,
      iss ? issuerIdx.get(iss) : null,
      ASSET_CLASSES.indexOf(assetClassOf(r.n)),
      lev.type ? lev.factor : null,
      flags,
      q?.px ?? null,
      q?.chg ?? null,
      q?.r1y ?? null,
    ]);
  }
  rows.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  return {
    generatedAt,
    asOf,
    sources: ['Nasdaq Trader symbol directory', 'Nasdaq ETF screener'],
    exchanges: EXCHANGES.map(({ name, tv }) => ({ name, tv })),
    issuers,
    classes: ASSET_CLASSES,
    rows,
  };
}

/** Download the three source files and build the list. Throws if the symbol directory can't be read. */
export async function fetchAllEtfs() {
  const get = (file) => request(`${SYMBOL_DIRECTORY}/${file}`, { headers: { 'User-Agent': BROWSER_UA }, as: 'text', retries: 3, timeoutMs: 60000 });
  const [nasdaq, other] = await Promise.all([get('nasdaqlisted.txt'), get('otherlisted.txt')]);
  const directory = [...parseSymbolDirectory(nasdaq), ...parseSymbolDirectory(other)];
  let screener = new Map();
  let asOf = null;
  try {
    const parsed = parseEtfScreener(await request(ETF_SCREENER, { headers: NASDAQ_HEADERS, retries: 3, timeoutMs: 90000 }));
    screener = parsed.rows;
    asOf = parsed.asOf;
  } catch (err) {
    log(`Nasdaq ETF screener unavailable (${err.message}); listing ETFs without prices`);
  }
  const out = buildAllEtfs({ directory, screener, asOf });
  const priced = out.rows.filter((r) => r[7] !== null).length;
  const lev = out.rows.filter((r) => r[6] & 12).length;
  log(`All ETFs: ${out.rows.length} listed (${priced} priced, ${lev} leveraged or inverse, ${out.rows.filter((r) => r[6] & 1).length} ETNs) from ${directory.length} directory rows and ${screener.size} screener rows`);
  return out;
}
