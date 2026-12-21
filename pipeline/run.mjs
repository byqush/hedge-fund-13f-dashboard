#!/usr/bin/env node
// Data pipeline: SEC 13F filings -> holdings, changes, consensus, clone-portfolio performance; ETF rankings;
// the list of every US-listed ETF.
// Usage: node pipeline/run.mjs [--funds=id,id] [--skip-prices] [--offline]
import { readdir, rm } from 'node:fs/promises';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getFilings, list13F, fetchFiling, snapshotsByPeriod } from './lib/sec.mjs';
import { mapCusips } from './lib/cusip.mjs';
import { refreshPrices, priceLookup } from './lib/prices.mjs';
import { nasdaqScreener, secTickerList, secSharesOutstanding, tradingViewSymbol } from './lib/market.mjs';
import { simulate, metrics } from './lib/backtest.mjs';
import { fetchAllEtfs } from './lib/etfs.mjs';
import { diffSnapshots, fullFilingDiff, fundRebalances, strategyRebalances, DISPLAY_N, CLONE_TOP_N, CONSENSUS_CATEGORIES } from './lib/analytics.mjs';
import { readJson, writeJson, quarterEnd, quartersBetween, monthOf, addMonths, monthRange, todayISO, canonTicker, round, log } from './lib/util.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CACHE = join(ROOT, 'data-cache');
const OUT = join(ROOT, 'public', 'data');

const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const [k, v] = a.replace(/^--/, '').split('=');
    return [k, v ?? true];
  }),
);
const OFFLINE = !!args.offline;
const QUARTERS_BACK = 23; // ~5.75 years of filings -> 5-year clone performance
const KEEP_FULL_PERIODS = 2; // latest N periods keep every position (needed for change detection)
const TRIM_TO = 100;
// Funds with "fullFiling": true list every line, so their CUSIPs are mapped too: largest first, at most this many
// new lookups per run (OpenFIGI without a key does ~250 a minute; the rest follow on later runs).
const FULL_LOOKUP_BUDGET = process.env.OPENFIGI_API_KEY ? 50000 : 4000;

const warnings = [];
const warn = (msg) => { warnings.push(msg); log(`WARN ${msg}`); };

async function loadCachedFilings(cik) {
  const dir = join(CACHE, 'filings', String(cik));
  let files = [];
  try { files = await readdir(dir); } catch { return []; }
  const out = [];
  for (const f of files) if (f.endsWith('.json')) out.push(await readJson(join(dir, f)));
  return out.filter(Boolean);
}

async function loadFund(cfg, minPeriod) {
  const dir = join(CACHE, 'filings', String(cfg.cik));
  if (OFFLINE) {
    const filings = (await loadCachedFilings(cfg.cik)).filter((f) => !f.empty && f.period >= minPeriod);
    return { edgarName: null, filings };
  }
  const { name, rows } = await getFilings(cfg.cik, minPeriod);
  const list = list13F(rows, minPeriod);
  // Full-filing funds need every line (options and principal amounts too) of their latest periods.
  const recent = new Set([...new Set(list.map((f) => f.period))].sort().slice(-KEEP_FULL_PERIODS));
  const filings = [];
  let fetched = 0;
  for (const f of list) {
    const path = join(dir, `${f.accession}.json`);
    let cached = await readJson(path);
    if (cached && cfg.fullFiling && !cached.empty && recent.has(f.period) && (cached.trimmed || !cached.other)) cached = null;
    if (!cached) {
      try {
        const parsed = await fetchFiling(cfg.cik, f);
        if (parsed && !cfg.fullFiling) delete parsed.other;
        cached = parsed ? { ...parsed, positionCount: parsed.positions.length } : { v: 1, ...f, empty: true };
        await writeJson(path, cached);
        fetched++;
      } catch (err) {
        warn(`${cfg.id}: could not load ${f.form} ${f.accession} (${err.message})`);
        continue;
      }
    }
    if (!cached.empty) filings.push(cached);
  }
  if (fetched) log(`  ${cfg.id}: downloaded ${fetched} new filing(s)`);
  return { edgarName: name, filings };
}

async function pruneCache(fundStates) {
  for (const fs of fundStates) {
    const periods = [...new Set(fs.filings.map((f) => f.period))].sort().reverse();
    const keep = new Set(periods.slice(0, KEEP_FULL_PERIODS));
    for (const f of fs.filings) {
      if (keep.has(f.period)) continue;
      const cut = !f.trimmed && f.positions.length > TRIM_TO;
      if (!cut && f.other === undefined) continue;
      const slim = { ...f };
      if (cut) { slim.positions = f.positions.slice(0, TRIM_TO); slim.trimmed = true; }
      delete slim.other; // option and principal lines are only kept for the latest periods
      await writeJson(join(CACHE, 'filings', String(fs.cfg.cik), `${f.accession}.json`), slim);
    }
  }
}

function seriesOnAxis(lookup, axis) {
  if (!lookup) return null;
  let base = null;
  return axis.map((m) => {
    const p = lookup.get(m);
    if (!p) return base === null ? null : undefined; // gap: fill below
    if (base === null) base = p;
    return +((p / base) * 100).toPrecision(7);
  }).map((v, i, arr) => (v === undefined ? arr.slice(0, i).reverse().find((x) => x != null) ?? null : v));
}

async function main() {
  const t0 = Date.now();
  const { funds: allFunds } = await readJson(join(ROOT, 'config', 'funds.json'));
  const etfCfg = await readJson(join(ROOT, 'config', 'etfs.json'));
  const only = args.funds ? new Set(String(args.funds).split(',')) : null;
  const funds = only ? allFunds.filter((f) => only.has(f.id)) : allFunds;

  const today = todayISO();
  const minPeriod = quarterEnd(today, QUARTERS_BACK);
  log(`Pipeline start — ${funds.length} funds, filings for periods >= ${minPeriod}${OFFLINE ? ' (offline)' : ''}`);

  const cusipCache = (await readJson(join(CACHE, 'cusip-map.json'))) || {};
  const priceCache = (await readJson(join(CACHE, 'prices.json'))) || { series: {} };

  // 1) Filings
  const fundStates = [];
  for (const cfg of funds) {
    try {
      const { edgarName, filings } = await loadFund(cfg, minPeriod);
      const snapshots = snapshotsByPeriod(filings);
      if (!snapshots.length) warn(`${cfg.id}: no 13F holdings found since ${minPeriod}`);
      fundStates.push({ cfg, edgarName, filings, snapshots });
    } catch (err) {
      warn(`${cfg.id}: EDGAR request failed (${err.message}) — using cached filings`);
      const filings = (await loadCachedFilings(cfg.cik)).filter((f) => !f.empty && f.period >= minPeriod);
      fundStates.push({ cfg, edgarName: null, filings, snapshots: snapshotsByPeriod(filings) });
    }
  }
  const live = fundStates.filter((f) => f.snapshots.length);
  const latestPeriod = live.map((f) => f.snapshots.at(-1).period).sort().at(-1);
  if (!latestPeriod) throw new Error('No 13F data could be loaded for any fund.');
  for (const fs of live) {
    fs.latest = fs.snapshots.at(-1);
    fs.prior = fs.snapshots.at(-2) || null;
    fs.stale = quartersBetween(fs.latest.period, latestPeriod) >= 2;
  }
  log(`Filings loaded. Latest period ${latestPeriod}`);

  // 2) CUSIP -> ticker
  const needed = new Set();
  const nameHints = new Map();
  const note = (p) => { needed.add(p[0]); if (!nameHints.has(p[0])) nameHints.set(p[0], p[1]); };
  for (const fs of live) {
    fs.latest.positions.slice(0, DISPLAY_N).forEach(note);
    fs.prior?.positions.slice(0, DISPLAY_N).forEach(note);
    for (const s of fs.snapshots) s.positions.slice(0, Math.max(CLONE_TOP_N, 50)).forEach(note);
  }
  const secTickers = OFFLINE ? [] : await secTickerList();
  if (!OFFLINE) {
    const r = await mapCusips([...needed], cusipCache, { nameHints, secTickers });
    log(`CUSIPs: looked up ${r.looked}, mapped ${r.mapped}`);
    const extra = new Map(); // CUSIP -> largest value, for full-filing funds' lines never looked up before
    for (const fs of live) {
      if (!fs.cfg.fullFiling) continue;
      for (const s of [fs.latest, fs.prior]) {
        for (const p of [...(s?.positions || []), ...(s?.other || [])]) {
          if (needed.has(p[0]) || cusipCache[p[0]]) continue;
          extra.set(p[0], Math.max(extra.get(p[0]) || 0, p[3]));
          if (!nameHints.has(p[0])) nameHints.set(p[0], p[1]);
        }
      }
    }
    if (extra.size) {
      const batch = [...extra].sort((a, b) => b[1] - a[1]).slice(0, FULL_LOOKUP_BUDGET).map(([c]) => c);
      const r2 = await mapCusips(batch, cusipCache, { nameHints, secTickers });
      log(`Full-filing CUSIPs: looked up ${r2.looked} of ${extra.size} new, mapped ${r2.mapped}`);
    }
    await writeJson(join(CACHE, 'cusip-map.json'), cusipCache);
  }
  const tickerOf = (c) => cusipCache[c]?.t || null;

  // 3) Strategy schedules (need tickers before pricing)
  const conviction = live.filter((f) => CONSENSUS_CATEGORIES.has(f.cfg.category));
  const strat = strategyRebalances(conviction, tickerOf);
  const fundReb = new Map(live.map((fs) => [fs.cfg.id, fundRebalances(fs.snapshots, tickerOf)]));

  // 4) Prices
  const benchTickers = etfCfg.benchmarks.map((b) => b.t);
  const priceTickers = new Set([...benchTickers, ...etfCfg.etfs.map((e) => e.t)]);
  for (const reb of [...fundReb.values(), strat.consensus10, strat.bestIdeas]) {
    for (const r of reb) for (const t of r.weights.keys()) if (!t.startsWith('?')) priceTickers.add(t);
  }
  for (const fs of live) for (const p of fs.latest.positions.slice(0, 60)) { const t = tickerOf(p[0]); if (t) priceTickers.add(t); }
  if (!OFFLINE && !args['skip-prices']) {
    await refreshPrices([...priceTickers], priceCache);
    await writeJson(join(CACHE, 'prices.json'), priceCache);
  }
  const lookups = new Map();
  const px = (t) => {
    if (!lookups.has(t)) lookups.set(t, priceLookup(priceCache.series?.[t]));
    return lookups.get(t);
  };

  // 5) Monthly axis: 5.5 years ending at the latest benchmark month
  const spy = px(benchTickers[0]);
  const axisEnd = spy?.last || monthOf(today);
  const axis = monthRange(addMonths(axisEnd, -66), axisEnd);
  const benchNav = Object.fromEntries(benchTickers.map((t) => [t, seriesOnAxis(px(t), axis)]));
  const spyNav = benchNav[benchTickers[0]];

  const perf = { axis, series: {}, labels: {}, stats: {}, coverage: {} };
  for (const b of etfCfg.benchmarks) {
    if (!benchNav[b.t]) { warn(`benchmark ${b.t}: no prices`); continue; }
    perf.series[b.t] = benchNav[b.t];
    perf.labels[b.t] = `${b.label} (${b.t})`;
    perf.stats[b.t] = metrics(benchNav[b.t], axis, spyNav);
  }
  for (const fs of live) {
    const { nav, coverage } = simulate(fundReb.get(fs.cfg.id), px, axis);
    const key = `fund:${fs.cfg.id}`;
    if (nav.some((v) => v !== null)) {
      perf.series[key] = nav;
      perf.labels[key] = fs.cfg.name;
      perf.stats[key] = metrics(nav, axis, spyNav);
      perf.coverage[key] = round(coverage, 3);
    }
  }
  const stratDefs = {
    consensus10: { label: 'Consensus Top 10', desc: 'Equal-weight the 10 stocks owned by the most tracked conviction funds; rebalanced each 13F deadline.' },
    bestIdeas: { label: 'Best Ideas', desc: "Equal-weight every conviction fund's largest position; rebalanced each 13F deadline." },
  };
  perf.strategies = {};
  for (const [k, def] of Object.entries(stratDefs)) {
    const { nav, coverage } = simulate(strat[k], px, axis);
    const key = `strat:${k}`;
    if (!nav.some((v) => v !== null)) continue;
    perf.series[key] = nav;
    perf.labels[key] = def.label;
    perf.stats[key] = metrics(nav, axis, spyNav);
    perf.coverage[key] = round(coverage, 3);
    perf.strategies[k] = { ...def, holdings: [...(strat[k].at(-1)?.weights.keys() || [])], period: strat[k].at(-1)?.period || null };
  }

  // 6) Market data for every ticker we show
  const shown = new Set();
  const fundOut = [];
  const detailOut = [];
  for (const fs of live) {
    const d = diffSnapshots(fs.latest, fs.prior, tickerOf);
    fs.diff = d;
    d.holdings.forEach((h) => h.t && shown.add(h.t));
    d.sold.forEach((h) => h.t && shown.add(h.t));
  }
  for (const r of Object.values(perf.strategies)) r.holdings.forEach((t) => shown.add(t));

  const nasdaq = OFFLINE ? new Map() : await nasdaqScreener();
  const secByTicker = new Map(secTickers.map((s) => [canonTicker(s.ticker), s]));
  const shares = !OFFLINE && nasdaq.size < 1000 ? await secSharesOutstanding() : new Map();
  const etfSet = new Set(etfCfg.etfs.map((e) => e.t));
  const cusipByTicker = new Map();
  for (const e of Object.values(cusipCache)) if (e.t && !cusipByTicker.has(e.t)) cusipByTicker.set(e.t, e);

  const securities = {};
  for (const t of shown) {
    const nq = nasdaq.get(t);
    const sec = secByTicker.get(t);
    const ps = priceCache.series?.[t];
    const lk = px(t);
    const cusipEntry = cusipByTicker.get(t);
    const isFund = etfSet.has(t) || /ETP|Mutual Fund|ETF|Closed-End/i.test(cusipEntry?.st || '') || ps?.ty === 'ETF';
    const price = nq?.px ?? (ps && !ps.fail ? ps.px : null);
    let mc = nq?.mc ?? null;
    if (!mc && sec && shares.has(sec.cik) && price) mc = shares.get(sec.cik) * price;
    const stats = lk ? metrics(seriesOnAxis(lk, axis), axis) : null;
    securities[t] = {
      n: nq?.n || sec?.name || cusipEntry?.n || ps?.nm || null,
      mc: mc ? Math.round(mc) : null,
      px: price ? round(price, 2) : null,
      sec: isFund ? 'ETFs & Funds' : nq?.sec || null,
      ind: nq?.ind || null,
      tv: tradingViewSymbol(t, { secExchange: sec?.exchange, yahooExchange: ps?.ex }),
      r1m: stats?.r1m ?? null,
      ytd: stats?.ytd ?? null,
      r1y: stats?.r1y ?? null,
      r3y: stats?.r3y ?? null,
    };
  }

  // 7) Fund outputs
  for (const fs of live) {
    const { cfg, latest, prior, diff } = fs;
    const eq = latest.equityValue || 1;
    const sectorW = new Map();
    let shownW = 0;
    for (const h of diff.holdings) {
      const s = (h.t && securities[h.t]?.sec) || 'Unclassified';
      sectorW.set(s, (sectorW.get(s) || 0) + h.w);
      shownW += h.w;
    }
    if (shownW < 0.999) sectorW.set('Unclassified', (sectorW.get('Unclassified') || 0) + (1 - shownW));
    const key = `fund:${cfg.id}`;
    fundOut.push({
      id: cfg.id,
      name: cfg.name,
      manager: cfg.manager,
      category: cfg.category,
      cik: cfg.cik,
      edgarName: fs.edgarName,
      period: latest.period,
      filed: latest.filed,
      prevPeriod: prior?.period || null,
      value: Math.round(latest.totalValue),
      equityValue: Math.round(eq),
      positions: latest.positionCount,
      top: diff.holdings.slice(0, 5).map((h) => ({ t: h.t, n: h.n, w: round(h.w, 4) })),
      top10w: round(diff.holdings.slice(0, 10).reduce((s, h) => s + h.w, 0), 4),
      newCount: diff.newCount,
      soldCount: diff.soldCount,
      turnover: round(diff.turnover, 4),
      perf: perf.stats[key] ? { ...perf.stats[key], coverage: perf.coverage[key] } : null,
      aum: fs.snapshots.map((s) => [s.period, Math.round(s.totalValue)]),
      stale: fs.stale,
      ...(cfg.fullFiling ? { full: true } : {}),
    });
    detailOut.push([
      cfg.id,
      {
        id: cfg.id,
        period: latest.period,
        filed: latest.filed,
        accession: latest.accession,
        prevPeriod: prior?.period || null,
        positions: latest.positionCount,
        holdings: diff.holdings.map((h) => ({ ...h, w: round(h.w, 5) })),
        sold: diff.sold.map((h) => ({ ...h, pw: round(h.pw, 5) })),
        options: { calls: Math.round(latest.calls || 0), puts: Math.round(latest.puts || 0) },
        sectors: [...sectorW].map(([s, w]) => ({ s, w: round(w, 4) })).sort((a, b) => b.w - a.w),
        history: fs.snapshots.map((s) => ({ p: s.period, v: Math.round(s.totalValue), n: s.positionCount, top: s.positions.slice(0, 10).map((p) => ({ t: tickerOf(p[0]), n: p[1], w: round(p[3] / (s.equityValue || 1), 4) })) })),
      },
    ]);
  }
  const noData = fundStates.filter((f) => !f.snapshots.length).map((f) => ({ id: f.cfg.id, name: f.cfg.name }));

  // 8) Consensus matrix: every stock in any fund's latest top holdings (plus recent sells)
  const fundIndex = fundOut.map((f) => f.id);
  const stocks = new Map();
  live.forEach((fs) => {
    const fi = fundIndex.indexOf(fs.cfg.id);
    for (const h of fs.diff.holdings) {
      const e = stocks.get(h.c) || { c: h.c, t: h.t, n: h.n, h: [] };
      e.h.push([fi, round(h.w, 5), h.v, h.chg || '', h.chgPct]);
      stocks.set(h.c, e);
    }
    for (const s of fs.diff.sold) {
      const e = stocks.get(s.c) || { c: s.c, t: s.t, n: s.n, h: [] };
      e.h.push([fi, 0, 0, 'S', round(s.pw, 5)]);
      stocks.set(s.c, e);
    }
  });

  // 9) ETFs
  const etfAxis = monthRange(addMonths(axisEnd, -120), axisEnd);
  const etfRows = [];
  const etfSeries = {};
  const etfBench = seriesOnAxis(px(benchTickers[0]), etfAxis);
  for (const e of etfCfg.etfs) {
    const lk = px(e.t);
    const ps = priceCache.series?.[e.t];
    const nav = lk ? seriesOnAxis(lk, etfAxis) : null;
    const m = nav ? metrics(nav, etfAxis, etfBench) : null;
    etfRows.push({ ...e, px: ps && !ps.fail ? round(ps.px, 2) : null, tv: tradingViewSymbol(e.t, { yahooExchange: ps?.ex }), ...(m || {}) });
    if (nav) etfSeries[e.t] = nav;
  }

  // 9b) Full-filing view: every line of the latest 13F against the previous one. Options go in a second file
  //     that the site loads only when someone opens calls or puts.
  const fundish = (t, c) => (t && etfSet.has(t)) || /ETP|Mutual Fund|ETF|Closed-End/i.test(cusipCache[c]?.st || '');
  const fullOut = [];
  for (const fs of live) {
    if (!fs.cfg.fullFiling) continue;
    const { rows, summary } = fullFilingDiff(fs.latest, fs.prior, tickerOf);
    const sectors = [];
    const sectorIdx = new Map();
    for (const r of rows) {
      const t = r[2];
      const s = (t && securities[t]?.sec) || (fundish(t, r[1]) ? 'ETFs & Funds' : (t && nasdaq.get(t)?.sec) || null);
      if (s && !sectorIdx.has(s)) { sectorIdx.set(s, sectors.length); sectors.push(s); }
      r.push(s ? sectorIdx.get(s) : null);
    }
    const isOption = (r) => r[0] === 'C' || r[0] === 'P';
    const head = {
      id: fs.cfg.id,
      name: fs.cfg.name,
      manager: fs.cfg.manager,
      cik: fs.cfg.cik,
      period: fs.latest.period,
      filed: fs.latest.filed,
      accession: fs.latest.accession,
      prevPeriod: fs.prior?.period || null,
      prevFiled: fs.prior?.filed || null,
      prevAccession: fs.prior?.accession || null,
    };
    fullOut.push([fs.cfg.id, { ...head, summary, sectors, rows: rows.filter((r) => !isOption(r)) }, { period: head.period, prevPeriod: head.prevPeriod, sectors, rows: rows.filter(isOption) }]);
  }

  // 9c) Every US-listed ETF and ETN for the "All ETFs" tab: three bulk requests to Nasdaq. If they fail, or prices
  //     don't come back, the last list stays as it is.
  let allEtfs = null;
  if (!OFFLINE) {
    try {
      const list = await fetchAllEtfs();
      const prev = await readJson(join(OUT, 'all-etfs.json'));
      if (list.rows.some((r) => r[7] !== null) || !prev?.rows?.some((r) => r[7] !== null)) allEtfs = list;
      else warn('All ETFs: Nasdaq prices unavailable, kept the previous list');
    } catch (err) {
      warn(`All ETFs list not updated (${err.message})`);
    }
  }

  // 10) Write
  await rm(join(OUT, 'funds'), { recursive: true, force: true });
  await writeJson(join(OUT, 'funds.json'), fundOut);
  for (const [id, d] of detailOut) await writeJson(join(OUT, 'funds', `${id}.json`), d);
  await rm(join(OUT, 'full'), { recursive: true, force: true });
  for (const [id, main, options] of fullOut) {
    await writeJson(join(OUT, 'full', `${id}.json`), main);
    await writeJson(join(OUT, 'full', `${id}-options.json`), options);
    log(`Full filing ${id}: ${main.rows.length} share/principal lines, ${options.rows.length} option lines`);
  }
  await writeJson(join(OUT, 'performance.json'), perf);
  await writeJson(join(OUT, 'securities.json'), securities);
  await writeJson(join(OUT, 'consensus.json'), { period: latestPeriod, funds: fundIndex, stocks: [...stocks.values()] });
  await writeJson(join(OUT, 'etfs.json'), { axis: etfAxis, rows: etfRows, series: etfSeries });
  if (allEtfs) await writeJson(join(OUT, 'all-etfs.json'), allEtfs);
  await writeJson(
    join(OUT, 'meta.json'),
    {
      generatedAt: new Date().toISOString(),
      latestPeriod,
      repo: process.env.GITHUB_REPOSITORY || null,
      counts: { funds: fundOut.length, securities: Object.keys(securities).length, etfs: etfRows.length, cusipsMapped: Object.values(cusipCache).filter((e) => e.t).length },
      params: { cloneTopN: CLONE_TOP_N, displayN: DISPLAY_N },
      noData,
      warnings: warnings.slice(0, 50),
    },
    { pretty: true },
  );
  if (!OFFLINE) await pruneCache(fundStates);
  log(`Done in ${((Date.now() - t0) / 1000).toFixed(0)}s — ${fundOut.length} funds, ${Object.keys(securities).length} securities, ${warnings.length} warnings`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
