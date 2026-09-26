import { useMemo, useState } from 'react';
import { navigate, useApp } from '../lib/app';
import { useConsensus, useSecurities } from '../lib/data';
import { CATEGORY_LABEL, money, niceName, pct, periodLabel } from '../lib/format';
import type { Category, ChangeCode, FundSummary } from '../lib/types';
import { BarList } from '../components/BarList';
import { DataTable } from '../components/DataTable';
import { Card, Ret, Seg, Skeleton, StockLink } from '../components/ui';

export type ConsensusMode = 'owned' | 'new' | 'adding' | 'trimming' | 'sold';

const MODES: { key: ConsensusMode; label: string; codes: ChangeCode[]; blurb: string }[] = [
  { key: 'owned', label: 'Most owned', codes: ['N', 'A', 'T', '=', ''], blurb: 'Stocks held by the most funds in their latest 13F.' },
  { key: 'new', label: 'New buys', codes: ['N'], blurb: 'Brand-new positions opened last quarter — the clearest signal of fresh conviction.' },
  { key: 'adding', label: 'Adding', codes: ['N', 'A'], blurb: 'New positions plus share-count increases of 1% or more.' },
  { key: 'trimming', label: 'Trimming', codes: ['T'], blurb: 'Share counts cut by 1% or more (still held).' },
  { key: 'sold', label: 'Sold out', codes: ['S'], blurb: 'Positions fully exited last quarter.' },
];

interface Row {
  c: string;
  t: string | null;
  n: string;
  funds: { f: FundSummary; w: number; v: number; chg: ChangeCode }[];
  aggValue: number;
  avgW: number;
}

export function ConsensusView({ funds, mode }: { funds: FundSummary[]; mode: ConsensusMode }) {
  const { data, error } = useConsensus();
  const { data: securities } = useSecurities();
  const { openStock } = useApp();
  const [cats, setCats] = useState<Set<Category>>(new Set(['value', 'growth', 'activist', 'macro']));
  const [minFunds, setMinFunds] = useState(2);
  const m = MODES.find((x) => x.key === mode)!;

  const eligible = useMemo(() => funds.filter((f) => cats.has(f.category) && !f.stale), [funds, cats]);

  const rows = useMemo<Row[]>(() => {
    if (!data) return [];
    const byId = new Map(eligible.map((f) => [f.id, f]));
    const codes = new Set(m.codes);
    const out: Row[] = [];
    for (const s of data.stocks) {
      const fs: Row['funds'] = [];
      for (const [fi, w, v, chg, extra] of s.h) {
        const f = byId.get(data.funds[fi]);
        if (!f || !codes.has(chg ?? '')) continue;
        fs.push({ f, w: chg === 'S' ? extra ?? 0 : w, v: chg === 'S' ? 0 : v, chg });
      }
      if (fs.length < minFunds) continue;
      out.push({ c: s.c, t: s.t, n: s.n, funds: fs.sort((a, b) => b.w - a.w), aggValue: fs.reduce((a, x) => a + x.v, 0), avgW: fs.reduce((a, x) => a + x.w, 0) / fs.length });
    }
    return out.sort((a, b) => b.funds.length - a.funds.length || b.avgW - a.avgW);
  }, [data, eligible, m, minFunds]);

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
          <h1>What the funds are buying</h1>
          <p>
            {m.blurb} Compares each fund's latest 13F ({data ? periodLabel(data.period) : '…'} for most) with the quarter before. Funds more than a quarter behind are left out.
          </p>
        </div>
      </div>
      <div className="toolbar">
        <Seg<ConsensusMode> label="View" value={mode} onChange={(v) => navigate(['consensus', v])} options={MODES.map((x) => ({ key: x.key, label: x.label }))} />
        <div className="chips" role="group" aria-label="Fund styles">
          {(['value', 'growth', 'activist', 'macro', 'quant'] as Category[]).map((c) => (
            <button key={c} className="chip" aria-pressed={cats.has(c)} onClick={() => toggle(c)}>
              {CATEGORY_LABEL[c]}
            </button>
          ))}
        </div>
        <label className="row small ink2">
          At least
          <select className="select" value={minFunds} onChange={(e) => setMinFunds(Number(e.target.value))}>
            {[1, 2, 3, 4, 5, 6, 8, 10].map((n) => (
              <option key={n} value={n}>{n}</option>
            ))}
          </select>
          fund{minFunds === 1 ? '' : 's'}
        </label>
      </div>
      {error ? <div className="callout">Couldn't load consensus data.</div> : null}
      {!data ? (
        <Skeleton h={400} />
      ) : (
        <div className="stack">
          <Card title={`${m.label}: number of funds`} sub={`${eligible.length} funds in scope · tap a bar for the chart`}>
            {rows.length ? (
              <BarList
                items={rows.slice(0, 20).map((r) => ({
                  key: r.c,
                  label: (
                    <>
                      <b>{r.t ?? '—'}</b> <span className="muted">{niceName(r.n)}</span>
                    </>
                  ),
                  value: r.funds.length,
                  display: `${r.funds.length} fund${r.funds.length === 1 ? '' : 's'}`,
                  title: `${r.t ?? r.n}: ${r.funds.map((x) => x.f.name).join(', ')}`,
                  onClick: r.t ? () => openStock(r.t!) : undefined,
                }))}
              />
            ) : (
              <p className="muted">No stocks match — try lowering the minimum number of funds or adding styles.</p>
            )}
          </Card>
          <Card title="Detail" sub={mode === 'sold' ? 'Weight = weight in the prior quarter.' : 'Avg weight = average share of each holding fund\'s portfolio.'}>
            <DataTable<Row>
              rows={rows}
              rowKey={(r) => r.c}
              initialSort="n"
              limit={50}
              cols={[
                { key: 't', label: 'Ticker', sort: (r) => r.t ?? '', render: (r) => <StockLink t={r.t} label={r.t ?? r.c} /> },
                { key: 'name', label: 'Company', className: 'name', sort: (r) => r.n, render: (r) => niceName(r.n) },
                { key: 'n', label: 'Funds', align: 'r', sort: (r) => r.funds.length * 1000 + r.avgW, render: (r) => <b>{r.funds.length}</b> },
                {
                  key: 'who',
                  label: 'Who',
                  render: (r) => (
                    <span className="small ink2" style={{ display: 'inline-block', maxWidth: 360, whiteSpace: 'normal' }}>
                      {r.funds.slice(0, 6).map((x, i) => (
                        <span key={x.f.id}>
                          {i ? ', ' : ''}
                          <a href={`#/fund/${x.f.id}`} onClick={(e) => e.stopPropagation()}>{x.f.name}</a>
                        </span>
                      ))}
                      {r.funds.length > 6 ? ` +${r.funds.length - 6}` : ''}
                    </span>
                  ),
                },
                { key: 'avgw', label: 'Avg weight', align: 'r', sort: (r) => r.avgW, render: (r) => pct(r.avgW, 2) },
                ...(mode === 'sold' ? [] : [{ key: 'agg', label: 'Combined value', align: 'r' as const, sort: (r: Row) => r.aggValue, render: (r: Row) => money(r.aggValue) }]),
                { key: 'mc', label: 'Mkt cap', align: 'r', sort: (r) => (r.t ? securities?.[r.t]?.mc : null), render: (r) => money(r.t ? securities?.[r.t]?.mc : null) },
                { key: 'sec', label: 'Sector', sort: (r) => (r.t ? securities?.[r.t]?.sec : null), render: (r) => <span className="small ink2 nowrap">{(r.t && securities?.[r.t]?.sec) || '—'}</span> },
                { key: 'r1y', label: '1Y', align: 'r', sort: (r) => (r.t ? securities?.[r.t]?.r1y : null), render: (r) => <Ret v={r.t ? securities?.[r.t]?.r1y : null} /> },
              ]}
            />
          </Card>
        </div>
      )}
    </>
  );
}
