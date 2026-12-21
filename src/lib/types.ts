// Shapes of the JSON files written by pipeline/run.mjs into public/data/.

export type Category = 'value' | 'growth' | 'activist' | 'macro' | 'quant';

export interface Meta {
  generatedAt: string;
  latestPeriod: string;
  repo: string | null;
  counts: { funds: number; securities: number; etfs: number; cusipsMapped: number };
  params: { cloneTopN: number; displayN: number };
  noData: { id: string; name: string }[];
  warnings: string[];
}

export interface PerfStats {
  since: string;
  months: number;
  r1m: number | null;
  r3m: number | null;
  r6m: number | null;
  ytd: number | null;
  r1y: number | null;
  r3y: number | null;
  r5y: number | null;
  vol3y: number | null;
  mdd5y: number | null;
  sharpe3y: number | null;
  beta3y: number | null;
  coverage?: number | null;
}

export interface FundSummary {
  id: string;
  name: string;
  manager: string;
  category: Category;
  cik: number;
  edgarName: string | null;
  period: string;
  filed: string;
  prevPeriod: string | null;
  value: number;
  equityValue: number;
  positions: number;
  top: { t: string | null; n: string; w: number }[];
  top10w: number;
  newCount: number;
  soldCount: number;
  turnover: number | null;
  perf: PerfStats | null;
  aum: [string, number][];
  stale: boolean;
  /** The fund has a full-filing view (public/data/full/<id>.json). */
  full?: boolean;
}

export type ChangeCode = 'N' | 'A' | 'T' | '=' | 'S' | '' | null;

export interface Holding {
  c: string;
  t: string | null;
  n: string;
  cls: string;
  v: number;
  sh: number;
  w: number;
  pv: number | null;
  psh: number | null;
  chg: ChangeCode;
  chgPct: number | null;
}

export interface SoldHolding {
  c: string;
  t: string | null;
  n: string;
  cls: string;
  pv: number;
  psh: number;
  pw: number;
}

export interface FundDetail {
  id: string;
  period: string;
  filed: string;
  accession: string;
  prevPeriod: string | null;
  positions: number;
  holdings: Holding[];
  sold: SoldHolding[];
  options: { calls: number; puts: number };
  sectors: { s: string; w: number }[];
  history: { p: string; v: number; n: number; top: { t: string | null; n: string; w: number }[] }[];
}

export interface Performance {
  axis: string[];
  series: Record<string, (number | null)[]>;
  labels: Record<string, string>;
  stats: Record<string, PerfStats>;
  coverage: Record<string, number>;
  strategies: Record<string, { label: string; desc: string; holdings: string[]; period: string | null }>;
}

export interface Security {
  n: string | null;
  mc: number | null;
  px: number | null;
  sec: string | null;
  ind: string | null;
  tv: string;
  r1m: number | null;
  ytd: number | null;
  r1y: number | null;
  r3y: number | null;
}

/** [fundIndex, weight, value, change, chgPct (or prior weight when change is 'S')] */
export type HolderTuple = [number, number, number, ChangeCode, number | null];

export interface Consensus {
  period: string;
  funds: string[];
  stocks: { c: string; t: string | null; n: string; h: HolderTuple[] }[];
}

/** Instrument of a 13F line: shares, principal amount (bonds/notes), calls, puts. */
export type FullKind = 'SH' | 'PRN' | 'C' | 'P';

/** [kind, cusip, ticker, name, class, value, amount, priorValue, priorAmount, change, sector index] — 0 where not held. */
export type FullRow = [FullKind, string, string | null, string, string, number, number, number, number, ChangeCode, number | null];

export interface FullKindSummary {
  /** lines and total value in the latest filing (n, v) and the previous one (pn, pv) */
  n: number;
  pn: number;
  v: number;
  pv: number;
  N: number;
  A: number;
  T: number;
  '=': number;
  S: number;
}

/** public/data/full/<id>.json: every share and principal line of the latest 13F vs the previous one. */
export interface FullFiling {
  id: string;
  name: string;
  manager: string;
  cik: number;
  period: string;
  filed: string;
  accession: string;
  prevPeriod: string | null;
  prevFiled: string | null;
  prevAccession: string | null;
  summary: Record<FullKind, FullKindSummary>;
  sectors: string[];
  rows: FullRow[];
}

/** public/data/full/<id>-options.json: the call and put lines, loaded on demand. */
export interface FullFilingOptions {
  period: string;
  prevPeriod: string | null;
  sectors: string[];
  rows: FullRow[];
}

export interface EtfRow extends Partial<PerfStats> {
  t: string;
  n: string;
  cat: string;
  er: number | null;
  px: number | null;
  tv: string;
}

export interface Etfs {
  axis: string[];
  rows: EtfRow[];
  series: Record<string, (number | null)[]>;
}

/**
 * One fund in public/data/all-etfs.json: [ticker, name, exchange, issuer, asset class, leverage factor, flags, price,
 * day change, 1-year price change]. exchange / issuer / asset class index the lookup arrays (null = not known);
 * factor is null when the fund isn't leveraged or its name doesn't state the factor. See ETF_FLAG for flags.
 */
export type AllEtfRow = [string, string, number | null, number | null, number, number | null, number, number | null, number | null, number | null];

/** public/data/all-etfs.json: every US-listed ETF and ETN (Nasdaq Trader symbol directory + Nasdaq ETF screener). */
export interface AllEtfs {
  generatedAt: string;
  /** Trading day the prices are from (YYYY-MM-DD). */
  asOf: string | null;
  sources: string[];
  exchanges: { name: string; tv: string | null }[];
  issuers: string[];
  classes: string[];
  rows: AllEtfRow[];
}
