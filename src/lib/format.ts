export const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);

export function money(x: number | null | undefined, digits = 1): string {
  if (!isNum(x)) return '—';
  const a = Math.abs(x);
  const sign = x < 0 ? '−' : '';
  if (a >= 1e12) return `${sign}$${(a / 1e12).toFixed(digits)}T`;
  if (a >= 1e9) return `${sign}$${(a / 1e9).toFixed(digits)}B`;
  if (a >= 1e6) return `${sign}$${(a / 1e6).toFixed(digits)}M`;
  if (a >= 1e3) return `${sign}$${(a / 1e3).toFixed(digits)}K`;
  return `${sign}$${a.toFixed(0)}`;
}

export function compact(x: number | null | undefined): string {
  if (!isNum(x)) return '—';
  return new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(x);
}

export function pct(x: number | null | undefined, digits = 1, signed = false): string {
  if (!isNum(x)) return '—';
  const v = x * 100;
  const s = `${Math.abs(v).toFixed(digits)}%`;
  if (v < 0) return `−${s}`;
  return signed && v > 0 ? `+${s}` : s;
}

export const signedPct = (x: number | null | undefined, digits = 1) => pct(x, digits, true);

export const toneOf = (x: number | null | undefined) => (!isNum(x) || Math.abs(x) < 1e-9 ? '' : x > 0 ? 'up' : 'down');

export function price(x: number | null | undefined): string {
  if (!isNum(x)) return '—';
  return `$${x.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function periodLabel(p: string | null | undefined): string {
  if (!p) return '—';
  const [y, m] = p.split('-').map(Number);
  return `Q${Math.ceil(m / 3)} ${y}`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function monthLabel(m: string, withYear = true): string {
  const [y, mm] = m.split('-').map(Number);
  return withYear ? `${MONTHS[mm - 1]} ${String(y).slice(2)}` : MONTHS[mm - 1];
}

export function dateLabel(d: string | null | undefined): string {
  if (!d) return '—';
  const [y, m, dd] = d.slice(0, 10).split('-').map(Number);
  return `${MONTHS[m - 1]} ${dd}, ${y}`;
}

export function timeAgo(iso: string | null | undefined): string {
  if (!iso) return '—';
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (s < 90) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400 * 2) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} days ago`;
}

const KEEP_UPPER = new Set(['ETF', 'ETFS', 'SPDR', 'LLC', 'LP', 'ADR', 'ADS', 'PLC', 'NV', 'SA', 'AG', 'SE', 'II', 'III', 'IV', 'REIT', 'US', 'USA', 'MSCI', 'S&P', 'TR', 'CL', 'NY', 'AI', 'ASML', 'AMD', 'IBM', 'UBS', 'HSBC', 'DR', 'BHP', 'ADR', 'N.V.']);
const SMALL = new Set(['OF', 'AND', 'THE', 'TO', 'IN', 'ON', 'FOR', 'DE']);
const FIXED: Record<string, string> = { JPMORGAN: 'JPMorgan', MCDONALDS: "McDonald's", PAYPAL: 'PayPal', ISHARES: 'iShares', ETFS: 'ETFs' };
/** 13F issuer names are upper case ("META PLATFORMS INC"); make them readable. */
export function niceName(s: string | null | undefined): string {
  if (!s) return '—';
  if (/[a-z]/.test(s)) return s;
  let first = true;
  return s
    .split(/(\s+|\/|-)/)
    .map((w) => {
      if (!w.trim() || w === '/' || w === '-') return w;
      const isFirst = first;
      first = false;
      if (FIXED[w]) return FIXED[w];
      if (KEEP_UPPER.has(w) || /\d/.test(w)) return w;
      if (!isFirst && SMALL.has(w)) return w.toLowerCase();
      if (w.length === 1) return w;
      return w.charAt(0) + w.slice(1).toLowerCase();
    })
    .join('');
}

export function shares(x: number | null | undefined): string {
  if (!isNum(x)) return '—';
  return x >= 1e6 ? compact(x) : x.toLocaleString('en-US');
}

export const CATEGORY_LABEL: Record<string, string> = {
  value: 'Value',
  growth: 'Growth',
  activist: 'Activist',
  macro: 'Macro & multi-strat',
  quant: 'Quant',
};
