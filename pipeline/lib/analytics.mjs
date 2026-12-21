// Holdings changes, consensus aggregation and strategy weight schedules.
import { addDays, monthOf } from './util.mjs';

export const DISPLAY_N = 200; // holdings shown per fund
export const CLONE_TOP_N = 25; // positions used for clone-portfolio performance
export const CONSENSUS_CATEGORIES = new Set(['value', 'growth', 'activist', 'macro']);

const CHANGE_EPS = 0.01; // share changes under 1% count as unchanged

/** Compare a snapshot with the previous one. Positions are [cusip, name, class, value, shares]. */
export function diffSnapshots(latest, prior, tickerOf) {
  const eq = latest.equityValue || latest.positions.reduce((s, p) => s + p[3], 0) || 1;
  const priorEq = prior ? prior.equityValue || prior.positions.reduce((s, p) => s + p[3], 0) || 1 : 1;
  const priorMap = new Map((prior?.positions || []).map((p) => [p[0], p]));
  const latestSet = new Set(latest.positions.map((p) => p[0]));

  const holdings = latest.positions.slice(0, DISPLAY_N).map(([cusip, name, cls, value, shares]) => {
    const pp = priorMap.get(cusip);
    let chg = null, chgPct = null;
    if (prior) {
      if (!pp) chg = 'N';
      else if (pp[4] > 0) {
        chgPct = shares / pp[4] - 1;
        chg = Math.abs(chgPct) < CHANGE_EPS ? '=' : chgPct > 0 ? 'A' : 'T';
      } else chg = '=';
    }
    return {
      c: cusip,
      t: tickerOf(cusip),
      n: name,
      cls,
      v: Math.round(value),
      sh: shares,
      w: value / eq,
      pv: pp ? Math.round(pp[3]) : null,
      psh: pp ? pp[4] : null,
      chg,
      chgPct: chgPct === null ? null : Math.round(chgPct * 10000) / 10000,
    };
  });

  const sold = prior
    ? prior.positions
        .slice(0, DISPLAY_N)
        .filter((p) => !latestSet.has(p[0]))
        .map(([cusip, name, cls, value, shares]) => ({ c: cusip, t: tickerOf(cusip), n: name, cls, pv: Math.round(value), psh: shares, pw: value / priorEq }))
    : [];

  // Count across every position, not just the DISPLAY_N shown, so it matches soldCount.
  const newCount = prior ? latest.positions.filter((p) => !priorMap.has(p[0])).length : 0;
  // Turnover: half the sum of absolute weight changes between the two filings.
  let turnover = null;
  if (prior) {
    const wNow = new Map(latest.positions.map((p) => [p[0], p[3] / eq]));
    const wPrev = new Map(prior.positions.map((p) => [p[0], p[3] / priorEq]));
    const keys = new Set([...wNow.keys(), ...wPrev.keys()]);
    let s = 0;
    for (const k of keys) s += Math.abs((wNow.get(k) || 0) - (wPrev.get(k) || 0));
    turnover = s / 2;
  }
  return { holdings, sold, newCount, soldCount: prior ? prior.positions.filter((p) => !latestSet.has(p[0])).length : 0, turnover };
}

export const FULL_KINDS = ['SH', 'PRN', 'C', 'P']; // shares, principal amounts, calls, puts

/**
 * Every line of a filing compared with the previous filing (the full-filing view).
 * Shares come from `positions`; calls, puts and principal amounts from `other`.
 * Row: [kind, cusip, ticker, name, class, value, amount, priorValue, priorAmount, change]
 * change: N new · A increased · T reduced · = amount within 1% · S sold out (null without a prior filing).
 */
export function fullFilingDiff(latest, prior, tickerOf) {
  const lines = (s) => {
    const m = new Map();
    for (const p of s?.positions || []) m.set(`SH|${p[0]}`, ['SH', p]);
    for (const o of s?.other || []) m.set(`${o[5]}|${o[0]}`, [o[5], o]);
    return m;
  };
  const now = lines(latest);
  const prev = lines(prior);
  const rows = [];
  for (const [key, [kind, p]] of now) {
    const q = prev.get(key)?.[1];
    let chg = null;
    if (prior) {
      if (!q) chg = 'N';
      else if (q[4] > 0) {
        const d = p[4] / q[4] - 1;
        chg = Math.abs(d) < CHANGE_EPS ? '=' : d > 0 ? 'A' : 'T';
      } else chg = '=';
    }
    rows.push([kind, p[0], tickerOf(p[0]), p[1], p[2], Math.round(p[3]), p[4], q ? Math.round(q[3]) : 0, q ? q[4] : 0, chg]);
  }
  if (prior) {
    for (const [key, [kind, q]] of prev) {
      if (!now.has(key)) rows.push([kind, q[0], tickerOf(q[0]), q[1], q[2], 0, 0, Math.round(q[3]), q[4], 'S']);
    }
  }
  const order = (k) => FULL_KINDS.indexOf(k);
  rows.sort((a, b) => order(a[0]) - order(b[0]) || Math.max(b[5], b[7]) - Math.max(a[5], a[7]));

  const summary = Object.fromEntries(FULL_KINDS.map((k) => [k, { n: 0, pn: 0, v: 0, pv: 0, N: 0, A: 0, T: 0, '=': 0, S: 0 }]));
  for (const [kind, p] of now.values()) { summary[kind].n++; summary[kind].v += p[3]; }
  for (const [kind, q] of prev.values()) { summary[kind].pn++; summary[kind].pv += q[3]; }
  for (const r of rows) if (r[9]) summary[r[0]][r[9]]++;
  for (const s of Object.values(summary)) { s.v = Math.round(s.v); s.pv = Math.round(s.pv); }
  return { rows, summary };
}

/** Rebalance schedule for a fund's clone portfolio: top N long positions, weighted by reported value. */
export function fundRebalances(snapshots, tickerOf, topN = CLONE_TOP_N) {
  return snapshots.map((s) => {
    const top = s.positions.slice(0, topN);
    const total = top.reduce((a, p) => a + p[3], 0) || 1;
    const weights = new Map();
    for (const p of top) {
      const t = tickerOf(p[0]);
      const key = t || `?${p[0]}`; // unmapped CUSIPs stay in the denominator and lower coverage
      weights.set(key, (weights.get(key) || 0) + p[3] / total);
    }
    return { month: monthOf(s.filed), period: s.period, weights };
  });
}

/** 13F deadline month for a report period (45 days after quarter end). */
export const deadlineMonth = (period) => monthOf(addDays(period, 46));

/**
 * Consensus strategies built from all conviction funds' filings for each period.
 * - consensus10: the 10 stocks held by the most funds (tie-break: summed weight), equal weight
 * - bestIdeas: each fund's largest position, equal weight
 */
export function strategyRebalances(fundSnaps, tickerOf, { minFunds = 8, lookTop = 50 } = {}) {
  const byPeriod = new Map();
  for (const { snapshots } of fundSnaps) {
    for (const s of snapshots) {
      if (!byPeriod.has(s.period)) byPeriod.set(s.period, []);
      byPeriod.get(s.period).push(s);
    }
  }
  const consensus10 = [], bestIdeas = [];
  for (const [period, snaps] of [...byPeriod].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    if (snaps.length < minFunds) continue;
    const month = deadlineMonth(period);
    const score = new Map();
    const best = new Set();
    for (const s of snaps) {
      const eq = s.equityValue || 1;
      const seen = new Set();
      for (const p of s.positions.slice(0, lookTop)) {
        const t = tickerOf(p[0]);
        if (!t || seen.has(t)) continue;
        seen.add(t);
        const cur = score.get(t) || { n: 0, w: 0 };
        cur.n += 1;
        cur.w += p[3] / eq;
        score.set(t, cur);
      }
      const top = s.positions.find((p) => tickerOf(p[0]));
      if (top) best.add(tickerOf(top[0]));
    }
    const top10 = [...score].sort((a, b) => b[1].n - a[1].n || b[1].w - a[1].w).slice(0, 10).map(([t]) => t);
    consensus10.push({ month, period, weights: new Map(top10.map((t) => [t, 1 / top10.length])) });
    bestIdeas.push({ month, period, weights: new Map([...best].map((t) => [t, 1 / best.size])) });
  }
  return { consensus10, bestIdeas };
}
