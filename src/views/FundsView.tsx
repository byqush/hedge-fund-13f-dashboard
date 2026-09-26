import { useMemo, useState } from 'react';
import { navigate } from '../lib/app';
import { usePerformance } from '../lib/data';
import { CATEGORY_LABEL, money, pct, periodLabel } from '../lib/format';
import type { Category, FundSummary, Meta } from '../lib/types';
import { Sparkline } from '../components/charts';
import { Ret, Seg, StockLink } from '../components/ui';

type SortKey = 'value' | 'r3y' | 'new' | 'name';

export function FundsView({ funds, meta }: { funds: FundSummary[]; meta: Meta }) {
  const [cat, setCat] = useState<Category | 'all'>('all');
  const [sort, setSort] = useState<SortKey>('value');
  const { data: perf } = usePerformance();

  const cats = useMemo(() => {
    const m = new Map<string, number>();
    funds.forEach((f) => m.set(f.category, (m.get(f.category) || 0) + 1));
    return (['value', 'growth', 'activist', 'macro', 'quant'] as Category[]).filter((c) => m.has(c)).map((c) => ({ c, n: m.get(c)! }));
  }, [funds]);

  const list = useMemo(() => {
    const l = funds.filter((f) => cat === 'all' || f.category === cat);
    const by: Record<SortKey, (a: FundSummary, b: FundSummary) => number> = {
      value: (a, b) => b.value - a.value,
      r3y: (a, b) => (b.perf?.r3y ?? -9) - (a.perf?.r3y ?? -9),
      new: (a, b) => b.newCount - a.newCount,
      name: (a, b) => a.name.localeCompare(b.name),
    };
    return [...l].sort(by[sort]);
  }, [funds, cat, sort]);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Popular hedge funds</h1>
          <p>
            Latest 13F holdings for {funds.length} well-known managers ({periodLabel(meta.latestPeriod)} is the newest filing period). Tap a fund for positions,
            quarter-over-quarter changes and clone-portfolio performance.
          </p>
        </div>
      </div>
      <div className="toolbar">
        <div className="chips" role="group" aria-label="Category">
          <button className="chip" aria-pressed={cat === 'all'} onClick={() => setCat('all')}>All · {funds.length}</button>
          {cats.map(({ c, n }) => (
            <button key={c} className="chip" aria-pressed={cat === c} onClick={() => setCat(c)}>
              {CATEGORY_LABEL[c]} · {n}
            </button>
          ))}
        </div>
        <div className="spacer" />
        <Seg<SortKey>
          label="Sort funds"
          value={sort}
          onChange={setSort}
          options={[
            { key: 'value', label: 'Size' },
            { key: 'r3y', label: '3Y return' },
            { key: 'new', label: 'New buys' },
            { key: 'name', label: 'A–Z' },
          ]}
        />
      </div>
      <div className="grid grid-cards">
        {list.map((f) => (
          <FundCard key={f.id} f={f} latest={meta.latestPeriod} spark={perf?.series[`fund:${f.id}`]?.slice(-37) ?? []} />
        ))}
      </div>
      {meta.noData.length ? (
        <p className="note">No recent 13F data for: {meta.noData.map((n) => n.name).join(', ')}.</p>
      ) : null}
    </>
  );
}

function FundCard({ f, latest, spark }: { f: FundSummary; latest: string; spark: (number | null)[] }) {
  const go = () => navigate(['fund', f.id]);
  const topW = f.top.reduce((s, t) => s + t.w, 0);
  return (
    <div className="card fund-card" role="link" tabIndex={0} onClick={go} onKeyDown={(e) => e.key === 'Enter' && go()} aria-label={`${f.name} details`}>
      <div className="top">
        <div style={{ minWidth: 0 }}>
          <h3 style={{ fontSize: 15 }}>{f.name}</h3>
          <div className="mgr">{f.manager}</div>
        </div>
        <div className="row" style={{ justifyContent: 'flex-end', flexShrink: 0 }}>
          {f.stale ? <span className="badge badge-warn">Stale · {periodLabel(f.period)}</span> : f.period !== latest ? <span className="badge badge-flat">{periodLabel(f.period)}</span> : null}
          <span className="tag">{CATEGORY_LABEL[f.category]}</span>
        </div>
      </div>
      <div className="figs">
        <div>
          <div className="k">13F value</div>
          <div className="v">{money(f.value)}</div>
        </div>
        <div>
          <div className="k">Positions</div>
          <div className="v">{f.positions.toLocaleString()}</div>
        </div>
        <div>
          <div className="k">3Y clone / yr</div>
          <div className="v"><Ret v={f.perf?.r3y} /></div>
        </div>
      </div>
      <div>
        <div className="weights" title={`Top 5 = ${pct(topW)} of the portfolio`}>
          {f.top.map((t, i) => (
            <span key={i} style={{ width: `${t.w * 100}%`, background: 'var(--s1)' }} />
          ))}
        </div>
        <div className="holdings-mini" style={{ marginTop: 8 }}>
          {f.top.slice(0, 4).map((t, i) => (
            <span key={i}>
              <StockLink t={t.t} label={t.t ?? t.n.split(' ')[0]} /> <span className="muted">{pct(t.w, 1)}</span>
            </span>
          ))}
        </div>
      </div>
      <div className="row" style={{ justifyContent: 'space-between', marginTop: 'auto' }}>
        <span className="small ink2">
          {f.prevPeriod ? (
            <>
              <b className="num" style={{ color: 'var(--accent-ink)' }}>{f.newCount}</b> new · <b className="num">{f.soldCount}</b> sold out
            </>
          ) : (
            'First filing tracked'
          )}
        </span>
        <Sparkline values={spark} />
      </div>
    </div>
  );
}
