// Clone-portfolio simulation and risk/return metrics on a monthly grid.

/**
 * Simulate a portfolio that rebalances to `weights` in each rebalance month and drifts in between.
 * Prices are adjusted closes (total return). Positions without a price at rebalance are skipped and
 * the rest renormalised; a position that stops trading is held at its last price (treated as cash).
 * @param {{month:string, weights:Map<string,number>}[]} rebalances sorted by month
 * @param {(t:string)=>({get:(m:string)=>number|null}|null)} px
 * @param {string[]} axis consecutive months
 */
export function simulate(rebalances, px, axis) {
  const nav = new Array(axis.length).fill(null);
  const last = new Map();
  let units = null;
  let ri = 0;
  let covSum = 0, covN = 0;
  // Skip rebalances that happen before the axis starts except the most recent one.
  while (ri + 1 < rebalances.length && rebalances[ri + 1].month <= axis[0]) ri++;

  for (let i = 0; i < axis.length; i++) {
    const m = axis[i];
    let value = null;
    if (units) {
      value = 0;
      for (const [t, u] of units) {
        const p = px(t)?.get(m) ?? last.get(t);
        if (p) { last.set(t, p); value += u * p; }
      }
    }
    let reb = null;
    while (ri < rebalances.length && rebalances[ri].month <= m) reb = rebalances[ri++];
    if (reb) {
      const base = value ?? 100;
      const priced = [...reb.weights].filter(([t, w]) => w > 0 && px(t)?.get(m) > 0);
      const covered = priced.reduce((s, [, w]) => s + w, 0);
      const total = [...reb.weights.values()].reduce((s, w) => s + w, 0) || 1;
      if (covered > 0) {
        units = new Map();
        for (const [t, w] of priced) {
          const p = px(t).get(m);
          units.set(t, ((w / covered) * base) / p);
          last.set(t, p);
        }
        covSum += covered / total;
        covN++;
        value = base;
      }
    }
    nav[i] = value === null ? null : +value.toPrecision(7);
  }
  return { nav, coverage: covN ? covSum / covN : null, rebalances: covN };
}

const ann = (r, months) => (r === null ? null : Math.pow(1 + r, 12 / months) - 1);

function lastIdx(nav) {
  for (let i = nav.length - 1; i >= 0; i--) if (nav[i] !== null) return i;
  return -1;
}

function periodReturn(nav, end, k) {
  if (end - k < 0) return null;
  const a = nav[end - k], b = nav[end];
  return a && b ? b / a - 1 : null;
}

function monthlyReturns(nav, from, to) {
  const out = [];
  for (let i = Math.max(from, 1); i <= to; i++) {
    if (nav[i - 1] && nav[i]) out.push(nav[i] / nav[i - 1] - 1);
  }
  return out;
}

const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;
function stdev(a) {
  if (a.length < 2) return null;
  const m = mean(a);
  return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1));
}

/**
 * @param {(number|null)[]} nav
 * @param {string[]} axis
 * @param {(number|null)[]} [bench] benchmark nav on the same axis (for beta)
 */
export function metrics(nav, axis, bench) {
  const end = lastIdx(nav);
  if (end < 0) return null;
  let start = nav.findIndex((v) => v !== null);
  const r = (k) => periodReturn(nav, end, k);
  const lastMonth = axis[end];
  const decIdx = axis.indexOf(`${Number(lastMonth.slice(0, 4)) - 1}-12`);
  const ytd = decIdx >= 0 && nav[decIdx] ? nav[end] / nav[decIdx] - 1 : null;

  const from3 = Math.max(start, end - 36);
  const rets3 = monthlyReturns(nav, from3 + 1, end);
  const sd = stdev(rets3);
  const vol3y = sd === null ? null : sd * Math.sqrt(12);

  let peak = -Infinity, mdd = 0;
  for (let i = Math.max(start, end - 60); i <= end; i++) {
    if (nav[i] === null) continue;
    peak = Math.max(peak, nav[i]);
    mdd = Math.min(mdd, nav[i] / peak - 1);
  }

  let beta3y = null;
  if (bench) {
    const a = [], b = [];
    for (let i = from3 + 1; i <= end; i++) {
      if (nav[i - 1] && nav[i] && bench[i - 1] && bench[i]) {
        a.push(nav[i] / nav[i - 1] - 1);
        b.push(bench[i] / bench[i - 1] - 1);
      }
    }
    if (a.length >= 12) {
      const ma = mean(a), mb = mean(b);
      let cov = 0, vb = 0;
      for (let i = 0; i < a.length; i++) { cov += (a[i] - ma) * (b[i] - mb); vb += (b[i] - mb) ** 2; }
      beta3y = vb ? cov / vb : null;
    }
  }

  const r3 = ann(r(36), 36);
  const rd = (x, d = 4) => (x === null || !Number.isFinite(x) ? null : Math.round(x * 10 ** d) / 10 ** d);
  return {
    since: axis[start],
    months: end - start,
    r1m: rd(r(1)),
    r3m: rd(r(3)),
    r6m: rd(r(6)),
    ytd: rd(ytd),
    r1y: rd(r(12)),
    r3y: rd(r3),
    r5y: rd(ann(r(60), 60)),
    vol3y: rd(vol3y),
    mdd5y: rd(mdd),
    sharpe3y: rd(r3 !== null && vol3y ? r3 / vol3y : null, 2),
    beta3y: rd(beta3y, 2),
  };
}
