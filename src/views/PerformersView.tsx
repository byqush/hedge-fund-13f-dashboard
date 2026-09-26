import { useMemo, useState } from 'react';
import { navigate, useChartColors } from '../lib/app';
import { usePerformance } from '../lib/data';
import { CATEGORY_LABEL, money, pct, signedPct } from '../lib/format';
import type { Category, FundSummary } from '../lib/types';
import { BarList } from '../components/BarList';
import { DataTable } from '../components/DataTable';
import { Card, Ret, Seg } from '../components/ui';

export type RankBy = '3y' | '5y' | 'size';

export function PerformersView({ funds, by }: { funds: FundSummary[]; by: RankBy }) {
  const { data: perf } = usePerformance();
  const colors = useChartColors();
  const [cats, setCats] = useState<Set<Category>>(new Set(['value', 'growth', 'activist', 'macro', 'quant']));

  const metric = (f: FundSummary) => (by === 'size' ? f.value : by === '3y' ? f.perf?.r3y ?? null : f.perf?.r5y ?? null);
  const ranked = useMemo(
    () =>
      funds
        .filter((f) => cats.has(f.category))
        .filter((f) => metric(f) !== null)
        .sort((a, b) => (metric(b) as number) - (metric(a) as number)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [funds, by, cats],
  );
  const missing = funds.filter((f) => cats.has(f.category) && metric(f) === null);

  const refs =
    by === 'size' || !perf
      ? []
      : [
          { label: 'S&P 500', value: (by === '3y' ? perf.stats.SPY?.r3y : perf.stats.SPY?.r5y) ?? null, color: colors.series[1] },
          { label: 'Nasdaq-100', value: (by === '3y' ? perf.stats.QQQ?.r3y : perf.stats.QQQ?.r5y) ?? null, color: colors.series[2] },
        ].filter((r): r is { label: string; value: number; color: string } => r.value !== null);

  const toggle = (c: Category) => {
    const next = new Set(cats);
    if (next.has(c)) next.delete(c);
    else next.add(c);
    if (next.size) setCats(next);
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Top performers</h1>
          <p>
            {by === 'size'
              ? 'Largest funds by reported 13F value (long US equities and options at notional, as filed with the SEC).'
              : `Annualized ${by === '3y' ? '3' : '5'}-year return of each fund's 13F clone portfolio: its top 25 disclosed positions, weighted as reported and rebalanced at the month-end after each filing. It is what a follower could have earned, not the fund's own reported return.`}
          </p>
        </div>
        <div className="spacer" />
        <Seg<RankBy>
          label="Rank by"
          value={by}
          onChange={(v) => navigate(['top', v])}
          options={[
            { key: '3y', label: '3-year' },
            { key: '5y', label: '5-year' },
            { key: 'size', label: 'Size' },
          ]}
        />
      </div>
      <div className="toolbar">
        <div className="chips" role="group" aria-label="Categories">
          {(['value', 'growth', 'activist', 'macro', 'quant'] as Category[]).map((c) => (
            <button key={c} className="chip" aria-pressed={cats.has(c)} onClick={() => toggle(c)}>
              {CATEGORY_LABEL[c]}
            </button>
          ))}
        </div>
      </div>
      <div className="stack">
        <Card title={by === 'size' ? 'Reported 13F value' : `${by === '3y' ? '3' : '5'}-year annualized clone return`} sub={by === 'size' ? undefined : 'Markers show the S&P 500 and Nasdaq-100 over the same window'}>
          <BarList
            refs={refs}
            refLegendFmt={(v) => signedPct(v)}
            items={ranked.map((f) => ({
              key: f.id,
              label: f.name,
              value: metric(f),
              display: by === 'size' ? money(f.value) : signedPct(metric(f)),
              title: `${f.name} (${f.manager})`,
              onClick: () => navigate(['fund', f.id]),
            }))}
          />
          {missing.length ? <p className="note">Not enough history for: {missing.map((f) => f.name).join(', ')}.</p> : null}
        </Card>
        <Card title="Scorecard" sub="Risk figures use monthly clone returns. Coverage = share of clone weight with price data.">
          <DataTable
            rows={ranked}
            rowKey={(f) => f.id}
            initialSort={by === 'size' ? 'value' : by}
            onRowClick={(f) => navigate(['fund', f.id])}
            cols={[
              { key: 'rank', label: '#', render: (_f, i) => <span className="rank">{i + 1}</span> },
              { key: 'name', label: 'Fund', sort: (f) => f.name, render: (f) => <b>{f.name}</b> },
              { key: 'cat', label: 'Style', sort: (f) => f.category, render: (f) => <span className="tag">{CATEGORY_LABEL[f.category]}</span> },
              { key: '1y', label: '1Y', align: 'r', sort: (f) => f.perf?.r1y, render: (f) => <Ret v={f.perf?.r1y} /> },
              { key: '3y', label: '3Y/yr', align: 'r', sort: (f) => f.perf?.r3y, render: (f) => <Ret v={f.perf?.r3y} /> },
              { key: '5y', label: '5Y/yr', align: 'r', sort: (f) => f.perf?.r5y, render: (f) => <Ret v={f.perf?.r5y} /> },
              { key: 'vol', label: 'Vol', align: 'r', sort: (f) => f.perf?.vol3y, render: (f) => pct(f.perf?.vol3y, 0), title: '3-year annualized volatility' },
              { key: 'mdd', label: 'Max DD', align: 'r', sort: (f) => f.perf?.mdd5y, render: (f) => <Ret v={f.perf?.mdd5y} digits={0} signed={false} />, title: 'Largest peak-to-trough drop, 5 years (monthly)' },
              { key: 'sharpe', label: 'Ret/risk', align: 'r', sort: (f) => f.perf?.sharpe3y, render: (f) => f.perf?.sharpe3y?.toFixed(2) ?? '—', title: '3Y annual return ÷ 3Y volatility' },
              { key: 'beta', label: 'Beta', align: 'r', sort: (f) => f.perf?.beta3y, render: (f) => f.perf?.beta3y?.toFixed(2) ?? '—', title: '3-year beta vs S&P 500' },
              { key: 'value', label: '13F value', align: 'r', sort: (f) => f.value, render: (f) => money(f.value) },
              { key: 'cov', label: 'Coverage', align: 'r', sort: (f) => f.perf?.coverage, render: (f) => pct(f.perf?.coverage, 0) },
            ]}
          />
        </Card>
      </div>
    </>
  );
}
