import { useMemo, useState } from 'react';
import { navigate, useApp, useChartColors } from '../lib/app';
import { useFundDetail, usePerformance, useSecurities } from '../lib/data';
import { CATEGORY_LABEL, dateLabel, money, niceName, pct, periodLabel, shares, signedPct } from '../lib/format';
import { rebase, windowStart, windowStats, type WindowKey } from '../lib/metrics';
import type { FundSummary, Holding } from '../lib/types';
import { BarList } from '../components/BarList';
import { GrowthChart, QuarterColumns, type LineSeries } from '../components/charts';
import { DataTable } from '../components/DataTable';
import { Card, ChangeBadge, Icon, Ret, Seg, Skeleton, StockLink, Tile } from '../components/ui';

type Filter = 'all' | 'N' | 'A' | 'T';

export function FundDetailView({ fund }: { fund: FundSummary }) {
  const { data: d, error } = useFundDetail(fund.id);
  const { data: securities } = useSecurities();
  const { data: perf } = usePerformance();
  const { openStock } = useApp();
  const colors = useChartColors();
  const [filter, setFilter] = useState<Filter>('all');
  const [q, setQ] = useState('');
  const [win, setWin] = useState<WindowKey>('3y');

  const prevValue = fund.aum.length > 1 ? fund.aum[fund.aum.length - 2][1] : null;
  const valueChg = prevValue ? fund.value / prevValue - 1 : null;

  const holdings = useMemo(() => {
    if (!d) return [];
    const s = q.trim().toUpperCase();
    return d.holdings.filter((h) => (filter === 'all' || h.chg === filter) && (!s || (h.t || '').includes(s) || h.n.toUpperCase().includes(s)));
  }, [d, filter, q]);

  const counts = useMemo(() => {
    const c = { N: 0, A: 0, T: 0 };
    d?.holdings.forEach((h) => { if (h.chg === 'N' || h.chg === 'A' || h.chg === 'T') c[h.chg]++; });
    return c;
  }, [d]);

  const growth = useMemo(() => {
    if (!perf) return null;
    const keys = [`fund:${fund.id}`, 'SPY', 'QQQ'].filter((k) => perf.series[k]);
    if (!perf.series[`fund:${fund.id}`]) return null;
    const start = windowStart(perf.axis.length, keys.map((k) => perf.series[k]), win);
    const bench = perf.series.SPY;
    const series: LineSeries[] = keys.map((k, i) => {
      const values = rebase(perf.series[k], start).slice(start);
      const st = windowStats(perf.series[k], perf.axis, start, bench);
      return { key: k, label: k.startsWith('fund:') ? `${fund.name} clone` : k === 'SPY' ? 'S&P 500' : 'Nasdaq-100', color: colors.series[i], values, legendValue: st ? signedPct(st.total) : undefined };
    });
    return { series, axis: perf.axis.slice(start) };
  }, [perf, fund, win, colors]);

  const filingUrl = d ? `https://www.sec.gov/Archives/edgar/data/${fund.cik}/${d.accession.replace(/-/g, '')}/` : null;

  return (
    <>
      <div style={{ marginTop: 16 }}>
        <button className="btn btn-ghost btn-sm" onClick={() => navigate(['funds'])} style={{ paddingLeft: 4 }}>
          <Icon name="back" size={14} /> All funds
        </button>
      </div>
      <div className="page-head" style={{ marginTop: 8 }}>
        <div>
          <div className="row" style={{ gap: 10 }}>
            <h1>{fund.name}</h1>
            <span className="tag">{CATEGORY_LABEL[fund.category]}</span>
            {fund.stale ? <span className="badge badge-warn">Stale — last filed {periodLabel(fund.period)}</span> : null}
          </div>
          <p>
            {fund.manager} · {periodLabel(fund.period)} 13F filed {dateLabel(fund.filed)}
            {filingUrl ? (
              <>
                {' · '}
                <a href={filingUrl} target="_blank" rel="noreferrer">SEC filing</a>
              </>
            ) : null}
            {' · '}
            <a href={`https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=${fund.cik}&type=13F-HR`} target="_blank" rel="noreferrer">CIK {fund.cik}</a>
          </p>
        </div>
        {fund.full ? (
          <a className="btn btn-primary" href={`#/filing/${fund.id}`}>
            Every line of the 13F: buys, sells, options
          </a>
        ) : null}
      </div>

      <div className="tiles" style={{ marginBottom: 16 }}>
        <Tile k="13F value" v={money(fund.value)} d={valueChg !== null ? <>{signedPct(valueChg)} vs {periodLabel(fund.prevPeriod)}</> : undefined} />
        <Tile k="Positions" v={fund.positions.toLocaleString()} d={d && (d.options.calls || d.options.puts) ? `+ options ${money(d.options.calls + d.options.puts)}` : undefined} />
        <Tile k="Top 10 weight" v={pct(fund.top10w, 0)} d="Concentration" />
        <Tile k="New / sold out" v={fund.prevPeriod ? `${fund.newCount} / ${fund.soldCount}` : '—'} d={fund.turnover !== null ? `Turnover ${pct(fund.turnover, 0)}` : undefined} />
        <Tile k="Clone 3Y / yr" v={<Ret v={fund.perf?.r3y} />} d={perf?.stats.SPY?.r3y !== undefined ? <>S&P 500 {signedPct(perf?.stats.SPY?.r3y)}</> : undefined} />
        <Tile k="Clone 5Y / yr" v={<Ret v={fund.perf?.r5y} />} d={perf?.stats.SPY?.r5y !== undefined ? <>S&P 500 {signedPct(perf?.stats.SPY?.r5y)}</> : undefined} />
      </div>

      {error ? <div className="callout">Couldn't load holdings for this fund.</div> : null}
      {!d ? (
        <div className="grid grid-2"><Skeleton h={320} /><Skeleton h={320} /></div>
      ) : (
        <div className="stack">
          <div className="grid grid-2">
            <Card title="Top holdings" sub={`Share of the long equity portfolio · ${periodLabel(d.period)}`}>
              <BarList
                items={d.holdings.slice(0, 15).map((h) => ({
                  key: h.c,
                  label: (
                    <>
                      <b>{h.t ?? '—'}</b> <span className="muted">{niceName(h.n)}</span>
                    </>
                  ),
                  value: h.w,
                  display: pct(h.w, 1),
                  title: `${h.t ?? h.n}: ${pct(h.w, 2)} · ${money(h.v)}`,
                  onClick: h.t ? () => openStock(h.t!) : undefined,
                }))}
              />
            </Card>
            <Card title="Sector mix" sub="By weight of disclosed long positions">
              <BarList items={d.sectors.slice(0, 12).map((s) => ({ key: s.s, label: s.s, value: s.w, display: pct(s.w, 1), title: `${s.s}: ${pct(s.w, 2)}` }))} />
            </Card>
          </div>

          <div className="grid grid-2">
            <Card
              title="Clone portfolio vs indexes"
              sub="Growth of $10,000 · top 25 positions, rebalanced after each filing"
              right={<Seg<WindowKey> label="Window" value={win} onChange={setWin} options={[{ key: '1y', label: '1Y' }, { key: '3y', label: '3Y' }, { key: '5y', label: '5Y' }]} />}
            >
              {growth ? <GrowthChart axis={growth.axis} series={growth.series} height={260} /> : <Skeleton h={260} />}
              {fund.perf?.coverage !== undefined && fund.perf?.coverage !== null ? (
                <p className="note">Price coverage {pct(fund.perf.coverage, 0)} of clone weight (unpriced positions are skipped).</p>
              ) : null}
            </Card>
            <Card title="Reported 13F value" sub="Per quarter, including options at notional value">
              <QuarterColumns rows={d.history.map((h) => ({ p: h.p, v: h.v }))} height={288} />
            </Card>
          </div>

          <Card
            title="Holdings"
            sub={`${d.positions.toLocaleString()} long positions${d.positions > d.holdings.length ? ` · largest ${d.holdings.length} shown` : ''} · changes vs ${periodLabel(d.prevPeriod)}`}
            right={
              <div className="row">
                <input className="input" style={{ width: 150 }} placeholder="Filter…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Filter holdings" />
                <Seg<Filter>
                  label="Change filter"
                  value={filter}
                  onChange={setFilter}
                  options={[
                    { key: 'all', label: 'All' },
                    { key: 'N', label: `New ${counts.N}` },
                    { key: 'A', label: `Added ${counts.A}` },
                    { key: 'T', label: `Trimmed ${counts.T}` },
                  ]}
                />
              </div>
            }
          >
            <DataTable<Holding>
              rows={holdings}
              rowKey={(h) => h.c}
              initialSort="w"
              limit={50}
              caption={`${fund.name} holdings`}
              cols={[
                { key: 't', label: 'Ticker', sort: (h) => h.t ?? '', render: (h) => <StockLink t={h.t} label={h.t ?? h.c} /> },
                { key: 'n', label: 'Company', className: 'name', sort: (h) => h.n, render: (h) => niceName(h.n) },
                { key: 'w', label: '% port', align: 'r', sort: (h) => h.w, render: (h) => pct(h.w, 2) },
                { key: 'v', label: 'Value', align: 'r', sort: (h) => h.v, render: (h) => money(h.v) },
                { key: 'sh', label: 'Shares', align: 'r', sort: (h) => h.sh, render: (h) => shares(h.sh) },
                { key: 'chg', label: 'Change', align: 'r', sort: (h) => (h.chg === 'N' ? 99 : h.chgPct ?? 0), render: (h) => <ChangeBadge chg={h.chg} chgPct={h.chgPct} /> },
                { key: 'mc', label: 'Mkt cap', align: 'r', sort: (h) => (h.t ? securities?.[h.t]?.mc : null), render: (h) => money(h.t ? securities?.[h.t]?.mc : null) },
                { key: 'r1y', label: '1Y', align: 'r', sort: (h) => (h.t ? securities?.[h.t]?.r1y : null), render: (h) => <Ret v={h.t ? securities?.[h.t]?.r1y : null} /> },
              ]}
            />
          </Card>

          {d.sold.length ? (
            <Card title="Sold out" sub={`Positions held in ${periodLabel(d.prevPeriod)} and gone in ${periodLabel(d.period)}`}>
              <DataTable
                rows={d.sold}
                rowKey={(h) => h.c}
                initialSort="pw"
                limit={20}
                cols={[
                  { key: 't', label: 'Ticker', sort: (h) => h.t ?? '', render: (h) => <StockLink t={h.t} label={h.t ?? h.c} /> },
                  { key: 'n', label: 'Company', className: 'name', sort: (h) => h.n, render: (h) => niceName(h.n) },
                  { key: 'pw', label: 'Prior weight', align: 'r', sort: (h) => h.pw, render: (h) => pct(h.pw, 2) },
                  { key: 'pv', label: 'Prior value', align: 'r', sort: (h) => h.pv, render: (h) => money(h.pv) },
                  { key: 'mc', label: 'Mkt cap', align: 'r', sort: (h) => (h.t ? securities?.[h.t]?.mc : null), render: (h) => money(h.t ? securities?.[h.t]?.mc : null) },
                ]}
              />
            </Card>
          ) : null}
        </div>
      )}
    </>
  );
}
