// Helpers for public/data/all-etfs.json (see AllEtfs in types.ts and pipeline/lib/etfs.mjs).
import type { AllEtfRow, AllEtfs } from './types';

// Positions in an AllEtfRow.
export const T = 0, NAME = 1, EX = 2, ISS = 3, CLS = 4, FACTOR = 5, FLAGS = 6, PX = 7, CHG = 8, R1Y = 9;

/** Bits of AllEtfRow[FLAGS]. */
export const ETF_FLAG = { etn: 1, single: 2, leveraged: 4, inverse: 8, monthly: 16, quarterly: 32, weekly: 64 } as const;

const has = (r: AllEtfRow, bit: number) => (r[FLAGS] & bit) !== 0;
export const isEtnRow = (r: AllEtfRow) => has(r, ETF_FLAG.etn);
export const isSingleStock = (r: AllEtfRow) => has(r, ETF_FLAG.single);
export const isLeveraged = (r: AllEtfRow) => has(r, ETF_FLAG.leveraged);
export const isInverse = (r: AllEtfRow) => has(r, ETF_FLAG.inverse);
export const isGeared = (r: AllEtfRow) => has(r, ETF_FLAG.leveraged | ETF_FLAG.inverse);

/** How often a leveraged or inverse fund resets to its factor. */
export function resetOf(r: AllEtfRow): 'daily' | 'weekly' | 'monthly' | 'quarterly' | null {
  if (!isGeared(r)) return null;
  return has(r, ETF_FLAG.monthly) ? 'monthly' : has(r, ETF_FLAG.quarterly) ? 'quarterly' : has(r, ETF_FLAG.weekly) ? 'weekly' : 'daily';
}

/** 3 -> "3x", -2 -> "−2x", 1.25 -> "1.25x"; null -> "—". */
export function factorLabel(f: number | null | undefined): string {
  if (f === null || f === undefined) return '—';
  return `${f < 0 ? '−' : ''}${Math.abs(f)}x`;
}

/** "Leveraged", "Inverse", "Single-stock leveraged"…; null for plain funds. */
export function leverageKind(r: AllEtfRow): string | null {
  if (!isGeared(r)) return null;
  const kind = isInverse(r) ? 'inverse' : 'leveraged';
  return isSingleStock(r) ? `Single-stock ${kind}` : kind[0].toUpperCase() + kind.slice(1);
}

/** Two plain sentences on what a leveraged or inverse fund aims for and why holding it long is different. */
export function leverageSentence(r: AllEtfRow): string | null {
  if (!isGeared(r)) return null;
  const f = r[FACTOR];
  const period = resetOf(r) ?? 'daily';
  const unit = { daily: 'day', weekly: 'week', monthly: 'month', quarterly: 'quarter' }[period];
  const what = isSingleStock(r) ? 'the stock it is built on' : 'what it tracks';
  if (f === null)
    return `It uses leverage${isInverse(r) ? ` to go against ${what}` : ''}, but its name doesn't say how much. It resets every ${unit}, so over longer periods its return can drift far from ${what}.`;
  return `It aims for ${factorLabel(f)} the ${period} return of ${what}${f < 0 ? ': it rises when that falls' : ''}. It resets every ${unit}, so over longer periods it can return much more or much less than ${factorLabel(f)} that.`;
}

/** TradingView symbol from the listing exchange ("AMEX:SPY"), or the bare ticker. */
export function tvSymbolOf(d: AllEtfs, r: AllEtfRow): string {
  const tv = r[EX] === null ? null : d.exchanges[r[EX]]?.tv;
  return tv ? `${tv}:${r[T]}` : r[T];
}

const index = new WeakMap<AllEtfs, Map<string, AllEtfRow>>();
/** The list's row for a ticker, or null. */
export function findEtf(d: AllEtfs | null | undefined, ticker: string): AllEtfRow | null {
  if (!d) return null;
  let m = index.get(d);
  if (!m) {
    m = new Map(d.rows.map((r) => [r[T], r]));
    index.set(d, m);
  }
  return m.get(ticker) ?? null;
}
