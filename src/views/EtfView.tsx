import { useMemo, useState } from 'react';
import { useApp, useChartColors } from '../lib/app';
import { useEtfs } from '../lib/data';
import { pct, price, signedPct } from '../lib/format';
import { rebase, windowStart, windowStats, WINDOWS, type WindowKey } from '../lib/metrics';
import type { EtfRow } from '../lib/types';
import { BarList } from '../components/BarList';
import { GrowthChart, type LineSeries } from '../components/charts';
import { DataTable } from '../components/DataTable';
import { TradingViewChart } from '../components/TradingViewChart';
import { Card, Ret, Seg, Skeleton, StockLink } from '../components/ui';

type RankKey = 'r1m' | 'r3m' | 'ytd' | 'r1y' | 'r3y' | 'r5y';
const RANKS: { key: RankKey; label: string }[] = [
  { key: 'r1m', label: '1M' },
  { key: 'r3m', label: '3M' },
  { key: 'ytd', label: 'YTD' },
  { key: 'r1y', label: '1Y' },
  { key: 'r3y', label: '3Y' },
  { key: 'r5y', label: '5Y' },
];
const MAX_COMPARE = 6;

export function EtfView() {
  const { data, error } = useEtfs();
  const { openStock } = useApp();
  const colors = useChartColors();
  const [cat, setCat] = useState('all');
  const [rank, setRank] = useState<RankKey>('r1y');
  const [picked, setPicked] = useState<(string | null)[]>(['SPY', 'QQQ', null, null, null, null]);
  const [win, setWin] = useState<WindowKey>('3y');
  const [chartKind, setChartKind] = useState<'ours' | 'tv'>('ours');

  const cats = useMemo(() => [...new Set((data?.rows ?? []).map((r) => r.cat))], [data]);
  const rows = useMemo(() => (data?.rows ?? []).filter((r) => cat === 'all' || r.cat === cat), [data, cat]);
  const top = useMemo(() => [...rows].filter((r) => r[rank] !== null && r[rank] !== undefined).sort((a, b) => (b[rank] as number) - (a[rank] as number)).slice(0, 15), [rows, rank]);
  const selected = picked.filter((x): x is string => !!x);

  const toggle = (t: string) =>
    setPicked((p) => {
      const i = p.indexOf(t);
      const next = [...p];
      if (i >= 0) next[i] = null;
      else {
        const free = next.indexOf(null);
        if (free < 0) return p;
        next[free] = t;
      }
      return next;
    });

  const compare = useMemo(() => {
    if (!data) return null;
    const keys = selected.filter((t) => data.series[t]);
    const start = windowStart(data.axis.length, keys.map((k) => data.series[k]), win);
    const series: LineSeries[] = keys.map((t) => {
      const st = windowStats(data.series[t], data.axis, start);
      return { key: t, label: t, color: colors.series[picked.indexOf(t)], values: rebase(data.series[t], start).slice(start), legendValue: st ? signedPct(st.total, 0) : undefined };
    });
    return { series, axis: data.axis.slice(start) };
  }, [data, selected.join(','), picked, win, colors]); // eslint-disable-line react-hooks/exhaustive-deps

  if (error) return <div className="callout" style={{ marginTop: 24 }}>ETF data isn't available yet — it's built by the data pipeline.</div>;
  if (!data) return <Skeleton h={480} />;
  const tvOf = (t: string) => data.rows.find((r) => r.t === t)?.tv || t;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>ETF rankings</h1>
          <p>{data.rows.length} popular ETFs ranked on total return (dividends reinvested). Tick up to {MAX_COMPARE} to compare; tap a ticker for its live chart.</p>
        </div>
        <div className="spacer" />
        <Seg<RankKey> label="Rank by" value={rank} onChange={setRank} options={RANKS} />
      </div>
      <div className="toolbar">
        <div className="chips" role="group" aria-label="ETF category">
          <button className="chip" aria-pressed={cat === 'all'} onClick={() => setCat('all')}>All</button>
          {cats.map((c) => (
            <button key={c} className="chip" aria-pressed={cat === c} onClick={() => setCat(c)}>{c}</button>
          ))}
        </div>
      </div>
      <div className="stack">
        <div className="grid grid-2">
          <Card title={`Top 15 · ${RANKS.find((r) => r.key === rank)!.label} return`} sub={cat === 'all' ? 'All categories' : cat}>
            <BarList
              items={top.map((r) => ({
                key: r.t,
                label: (
                  <>
                    <b>{r.t}</b> <span className="muted">{r.cat}</span>
                  </>
                ),
                value: r[rank] as number,
                display: signedPct(r[rank]),
                title: r.n,
                onClick: () => openStock(r.t),
              }))}
            />
          </Card>
          <Card
            title="Compare"
            sub={selected.length ? `${selected.join(' · ')}` : 'Tick ETFs in the table below'}
            right={
              <div className="row">
                <Seg label="Chart" value={chartKind} onChange={setChartKind} options={[{ key: 'ours', label: 'Growth' }, { key: 'tv', label: 'TradingView' }]} />
                {chartKind === 'ours' ? <Seg<WindowKey> label="Window" value={win} onChange={setWin} options={WINDOWS.map((w) => ({ key: w.key, label: w.label }))} /> : null}
              </div>
            }
          >
            {chartKind === 'ours' ? (
              compare ? <GrowthChart axis={compare.axis} series={compare.series} height={300} /> : null
            ) : selected.length ? (
              <div className="tv-box" style={{ height: 360 }}>
                <TradingViewChart symbol={tvOf(selected[0])} compare={selected.slice(1).map(tvOf)} range="60M" interval="W" />
              </div>
            ) : (
              <p className="muted">Pick at least one ETF.</p>
            )}
          </Card>
        </div>

        <Card title="All ETFs" sub="Expense ratios are approximate — confirm on the issuer's site.">
          <DataTable<EtfRow>
            rows={rows}
            rowKey={(r) => r.t}
            initialSort={rank}
            limit={40}
            cols={[
              {
                key: 'pick',
                label: <span className="sr-only">Compare</span>,
                render: (r) => (
                  <input
                    type="checkbox"
                    aria-label={`Compare ${r.t}`}
                    checked={picked.includes(r.t)}
                    disabled={!picked.includes(r.t) && !picked.includes(null)}
                    onChange={() => toggle(r.t)}
                    onClick={(e) => e.stopPropagation()}
                    style={{ accentColor: picked.includes(r.t) ? colors.series[picked.indexOf(r.t)] : undefined }}
                  />
                ),
              },
              { key: 't', label: 'Ticker', sort: (r) => r.t, render: (r) => <StockLink t={r.t} /> },
              { key: 'n', label: 'Name', className: 'name', sort: (r) => r.n, render: (r) => r.n },
              { key: 'cat', label: 'Category', sort: (r) => r.cat, render: (r) => <span className="small ink2 nowrap">{r.cat}</span> },
              { key: 'er', label: 'Fee', align: 'r', sort: (r) => r.er, render: (r) => (r.er !== null ? `${r.er.toFixed(2)}%` : '—'), title: 'Expense ratio (approx.)' },
              { key: 'px', label: 'Price', align: 'r', sort: (r) => r.px, render: (r) => price(r.px) },
              ...RANKS.map((k) => ({ key: k.key, label: k.key === 'r3y' || k.key === 'r5y' ? `${k.label}/yr` : k.label, align: 'r' as const, sort: (r: EtfRow) => r[k.key], render: (r: EtfRow) => <Ret v={r[k.key]} /> })),
              { key: 'vol', label: 'Vol', align: 'r', sort: (r) => r.vol3y, render: (r) => pct(r.vol3y, 0), title: '3-year annualized volatility' },
              { key: 'mdd', label: 'Max DD', align: 'r', sort: (r) => r.mdd5y, render: (r) => <Ret v={r.mdd5y} digits={0} signed={false} />, title: '5-year max drawdown (monthly)' },
              { key: 'sh', label: 'Ret/risk', align: 'r', sort: (r) => r.sharpe3y, render: (r) => r.sharpe3y?.toFixed(2) ?? '—' },
            ]}
          />
        </Card>
      </div>
    </>
  );
}
