// Client-side window statistics for indexed series (Strategy lab, ETF compare).
export type WindowKey = '1y' | '3y' | '5y' | 'max';
export const WINDOWS: { key: WindowKey; label: string; months: number }[] = [
  { key: '1y', label: '1Y', months: 12 },
  { key: '3y', label: '3Y', months: 36 },
  { key: '5y', label: '5Y', months: 60 },
  { key: 'max', label: 'Max', months: Infinity },
];

type S = (number | null)[];

export const firstIdx = (s: S) => s.findIndex((v) => v !== null && v !== undefined);
export function lastIdx(s: S) {
  for (let i = s.length - 1; i >= 0; i--) if (s[i] !== null && s[i] !== undefined) return i;
  return -1;
}

/** Start index of the window; 'max' starts where every selected series has data. */
export function windowStart(len: number, list: S[], w: WindowKey): number {
  const end = len - 1;
  if (w === 'max') return Math.max(0, ...list.map((s) => Math.max(0, firstIdx(s))));
  const months = WINDOWS.find((x) => x.key === w)!.months;
  return Math.max(0, end - months);
}

/** Growth of $10,000 from the window start (or the series' first point inside the window). */
export function rebase(s: S, start: number): S {
  let i0 = start;
  while (i0 < s.length && (s[i0] === null || s[i0] === undefined)) i0++;
  const base = s[i0];
  return s.map((v, i) => (i < i0 || v === null || v === undefined || !base ? null : (v / base) * 10000));
}

export interface WindowStats {
  from: string;
  total: number | null;
  cagr: number | null;
  vol: number | null;
  mdd: number | null;
  sharpe: number | null;
  beta: number | null;
  excess: number | null;
}

function rets(s: S, a: number, b: number): (number | null)[] {
  const out: (number | null)[] = [];
  for (let i = a + 1; i <= b; i++) {
    const p = s[i - 1], c = s[i];
    out.push(p && c ? c / p - 1 : null);
  }
  return out;
}

export function windowStats(s: S, axis: string[], start: number, bench?: S): WindowStats | null {
  let a = start;
  while (a < s.length && !s[a]) a++;
  const b = lastIdx(s);
  if (a >= b || b < 0) return null;
  const months = b - a;
  const total = (s[b] as number) / (s[a] as number) - 1;
  const cagr = months >= 12 ? Math.pow(1 + total, 12 / months) - 1 : null;
  const r = rets(s, a, b).filter((x): x is number => x !== null);
  const mean = r.reduce((x, y) => x + y, 0) / (r.length || 1);
  const sd = r.length > 1 ? Math.sqrt(r.reduce((x, y) => x + (y - mean) ** 2, 0) / (r.length - 1)) : null;
  const vol = sd === null ? null : sd * Math.sqrt(12);
  let peak = -Infinity, mdd = 0;
  for (let i = a; i <= b; i++) {
    const v = s[i];
    if (!v) continue;
    peak = Math.max(peak, v);
    mdd = Math.min(mdd, v / peak - 1);
  }
  let beta: number | null = null, excess: number | null = null;
  if (bench) {
    const x = rets(s, a, b), y = rets(bench, a, b);
    const px: number[] = [], py: number[] = [];
    x.forEach((v, i) => { if (v !== null && y[i] !== null) { px.push(v); py.push(y[i] as number); } });
    if (px.length >= 6) {
      const mx = px.reduce((p, q) => p + q, 0) / px.length, my = py.reduce((p, q) => p + q, 0) / py.length;
      let cov = 0, vy = 0;
      px.forEach((v, i) => { cov += (v - mx) * (py[i] - my); vy += (py[i] - my) ** 2; });
      beta = vy ? cov / vy : null;
    }
    const ba = bench[a], bb = bench[b];
    if (ba && bb) {
      const bTotal = bb / ba - 1;
      excess = cagr !== null && months >= 12 ? cagr - (Math.pow(1 + bTotal, 12 / months) - 1) : total - bTotal;
    }
  }
  const annRet = cagr ?? total;
  return { from: axis[a], total, cagr, vol, mdd, sharpe: vol ? annRet / vol : null, beta, excess };
}
