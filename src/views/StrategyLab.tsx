import { useEffect, useMemo, useState } from 'react';
import { setQuery, useChartColors } from '../lib/app';
import { usePerformance } from '../lib/data';
import { money, pct, periodLabel, signedPct } from '../lib/format';
import { rebase, windowStart, windowStats, WINDOWS, type WindowKey } from '../lib/metrics';
import type { FundSummary } from '../lib/types';
import { GrowthChart, type LineSeries } from '../components/charts';
import { DataTable } from '../components/DataTable';
import { Card, Ret, Seg, Skeleton, StockLink } from '../components/ui';

const MAX_SERIES = 8;
const BENCH_LABEL: Record<string, string> = { SPY: 'S&P 500 (SPY)', QQQ: 'Nasdaq-100 (QQQ)' };

/** Keeps a stable colour slot per series: removing one never repaints the others. */
function useSlots(initial: string[]) {
  const [slots, setSlots] = useState<(string | null)[]>(() => {
    const s: (string | null)[] = Array(MAX_SERIES).fill(null);
    initial.slice(0, MAX_SERIES).forEach((k, i) => (s[i] = k));
    return s;
  });
  const toggle = (k: string) =>
    setSlots((s) => {
      const i = s.indexOf(k);
      const next = [...s];
      if (i >= 0) next[i] = null;
      else {
        const free = next.indexOf(null);
        if (free < 0) return s;
        next[free] = k;
      }
      return next;
    });
  return { slots, toggle, selected: slots.filter((x): x is string => !!x), full: !slots.includes(null) };
}

export function StrategyLab({ funds, initialKeys, initialWindow, initialBench }: { funds: FundSummary[]; initialKeys: string[]; initialWindow: WindowKey; initialBench: string }) {
  const { data: perf } = usePerformance();
  const colors = useChartColors();
  const defaults = useMemo(() => {
    if (initialKeys.length) return initialKeys;
    const best = [...funds].filter((f) => f.perf?.r3y !== null && f.perf?.r3y !== undefined && f.category !== 'quant').sort((a, b) => (b.perf!.r3y as number) - (a.perf!.r3y as number))[0];
    return ['SPY', 'QQQ', 'strat:consensus10', 'strat:bestIdeas', 'fund:berkshire', best ? `fund:${best.id}` : ''].filter((k, i, a) => k && a.indexOf(k) === i);
  }, [funds, initialKeys]);
  const { slots, toggle, selected, full } = useSlots(defaults);
  const [win, setWin] = useState<WindowKey>(initialWindow);
  const [bench, setBench] = useState(initialBench);
  const [filter, setFilter] = useState('');
  const [showFunds, setShowFunds] = useState(false);

  useEffect(() => {
    setQuery({ s: selected.join(','), w: win, b: bench });
  }, [selected.join(','), win, bench]); // eslint-disable-line react-hooks/exhaustive-deps

  const computed = useMemo(() => {
    if (!perf) return null;
    const avail = selected.filter((k) => perf.series[k]);
    const start = windowStart(perf.axis.length, avail.map((k) => perf.series[k]), win);
    const b = perf.series[bench];
    const series: LineSeries[] = [];
    const stats = avail.map((k) => {
      const st = windowStats(perf.series[k], perf.axis, start, b);
      series.push({ key: k, label: perf.labels[k] ?? k, color: colors.series[slots.indexOf(k)], values: rebase(perf.series[k], start).slice(start), legendValue: st ? signedPct(st.total, 0) : undefined });
      return { key: k, label: perf.labels[k] ?? k, color: colors.series[slots.indexOf(k)], st, coverage: perf.coverage[k] };
    });
    return { series, stats, axis: perf.axis.slice(start), start };
  }, [perf, selected, slots, win, bench, colors]);

  if (!perf) return <Skeleton h={480} />;

  const chip = (k: string, label: string) => {
    const on = slots.includes(k);
    return (
      <button key={k} className="chip" aria-pressed={on} disabled={!on && full} onClick={() => toggle(k)} title={!on && full ? `Up to ${MAX_SERIES} lines` : undefined}>
        {on ? <span className="swatch" style={{ background: colors.series[slots.indexOf(k)] }} /> : null}
        {label}
      </button>
    );
  };

  const fundKeys = funds
    .filter((f) => perf.series[`fund:${f.id}`])
    .filter((f) => !filter || f.name.toLowerCase().includes(filter.toLowerCase()) || f.manager.toLowerCase().includes(filter.toLowerCase()))
    .sort((a, b) => a.name.localeCompare(b.name));

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Strategy lab</h1>
          <p>
            Put fund clone portfolios and 13F-based strategies side by side with the S&P 500 and Nasdaq-100. All lines are total return (dividends reinvested), monthly,
            starting at $10,000.
          </p>
        </div>
      </div>
      <div className="stack">
        <Card>
          <div className="stack" style={{ gap: 12 }}>
            <div className="row">
              <span className="label" style={{ width: 92 }}>Indexes</span>
              <div className="chips">{Object.keys(BENCH_LABEL).filter((k) => perf.series[k]).map((k) => chip(k, BENCH_LABEL[k]))}</div>
            </div>
            <div className="row">
              <span className="label" style={{ width: 92 }}>Strategies</span>
              <div className="chips">{Object.entries(perf.strategies).map(([k, s]) => chip(`strat:${k}`, s.label))}</div>
            </div>
            <div className="row" style={{ alignItems: 'flex-start' }}>
              <span className="label" style={{ width: 92, paddingTop: 6 }}>Funds</span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="chips">
                  {selected.filter((k) => k.startsWith('fund:')).map((k) => chip(k, perf.labels[k] ?? k))}
                  <button className="chip" aria-expanded={showFunds} onClick={() => setShowFunds(!showFunds)} style={{ borderStyle: 'dashed' }}>
                    {showFunds ? 'Done' : `+ Add funds`}
                  </button>
                </div>
                {showFunds ? (
                  <div style={{ marginTop: 10 }}>
                    <input className="input" placeholder="Filter funds…" value={filter} onChange={(e) => setFilter(e.target.value)} style={{ width: 200, marginBottom: 8 }} aria-label="Filter funds" autoFocus />
                    <div className="chips">{fundKeys.map((f) => chip(`fund:${f.id}`, f.name))}</div>
                  </div>
                ) : null}
              </div>
            </div>
          </div>
        </Card>

        <Card
          title="Growth of $10,000"
          sub={computed && computed.axis[0] ? `From ${computed.axis[0]} · lines that start later begin at their first month` : undefined}
          right={
            <div className="row">
              <Seg<WindowKey> label="Window" value={win} onChange={setWin} options={WINDOWS.map((w) => ({ key: w.key, label: w.label }))} />
            </div>
          }
        >
          {computed ? <GrowthChart axis={computed.axis} series={computed.series} height={360} fmt={(v) => money(v, 1)} /> : null}
        </Card>

        <Card
          title="Scorecard"
          sub={`Excess = annualized return minus the ${bench === 'QQQ' ? 'Nasdaq-100' : 'S&P 500'} over the same months (plain difference under 1 year).`}
          right={<Seg label="Compare against" value={bench} onChange={setBench} options={[{ key: 'SPY', label: 'vs S&P 500' }, { key: 'QQQ', label: 'vs Nasdaq-100' }]} />}
        >
          <DataTable
            rows={computed?.stats ?? []}
            rowKey={(r) => r.key}
            initialSort="cagr"
            cols={[
              { key: 'name', label: 'Series', sort: (r) => r.label, render: (r) => <span className="row" style={{ gap: 8, flexWrap: 'nowrap' }}><span style={{ width: 12, height: 3, borderRadius: 2, background: r.color, display: 'inline-block' }} /><b className="nowrap">{r.label}</b></span> },
              { key: 'total', label: 'Total', align: 'r', sort: (r) => r.st?.total, render: (r) => <Ret v={r.st?.total} /> },
              { key: 'cagr', label: 'Per year', align: 'r', sort: (r) => r.st?.cagr, render: (r) => <Ret v={r.st?.cagr} /> },
              { key: 'excess', label: 'Excess', align: 'r', sort: (r) => r.st?.excess, render: (r) => (r.key === bench ? <span className="muted">—</span> : <Ret v={r.st?.excess} />) },
              { key: 'vol', label: 'Volatility', align: 'r', sort: (r) => r.st?.vol, render: (r) => pct(r.st?.vol, 1) },
              { key: 'mdd', label: 'Max DD', align: 'r', sort: (r) => r.st?.mdd, render: (r) => <Ret v={r.st?.mdd} signed={false} /> },
              { key: 'sharpe', label: 'Ret/risk', align: 'r', sort: (r) => r.st?.sharpe, render: (r) => r.st?.sharpe?.toFixed(2) ?? '—' },
              { key: 'beta', label: 'Beta', align: 'r', sort: (r) => r.st?.beta, render: (r) => r.st?.beta?.toFixed(2) ?? '—' },
              { key: 'from', label: 'From', align: 'r', render: (r) => <span className="muted">{r.st?.from ?? '—'}</span> },
            ]}
          />
        </Card>

        <div className="grid grid-2">
          {Object.entries(perf.strategies).map(([k, s]) => (
            <Card key={k} title={s.label} sub={s.desc}>
              <div className="holdings-mini" style={{ gap: '6px 12px' }}>
                {s.holdings.map((t) => (
                  <StockLink key={t} t={t} />
                ))}
              </div>
              <p className="note">Current basket from {periodLabel(s.period)} filings · coverage {pct(perf.coverage[`strat:${k}`], 0)}</p>
            </Card>
          ))}
        </div>
        <p className="note">
          Clone portfolios hold each fund's top 25 long positions at reported weights, bought at the month-end after the filing date and held until the next filing. They
          ignore shorts, cash, bonds, non-US holdings and trading between filings, so they differ from the funds' actual results. Positions without price history (e.g.
          delisted names) are skipped.
        </p>
      </div>
    </>
  );
}
