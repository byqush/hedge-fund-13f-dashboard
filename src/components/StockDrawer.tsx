import { useEffect, useMemo, useState } from 'react';
import { navigate } from '../lib/app';
import { useConsensus, useEtfs, useFunds, useSecurities } from '../lib/data';
import { money, niceName, pct, price } from '../lib/format';
import type { HolderTuple } from '../lib/types';
import { DataTable } from './DataTable';
import { TradingViewChart, TradingViewProfile, tradingViewSymbolUrl, tradingViewUrl } from './TradingViewChart';
import { ChangeBadge, Icon, Ret, Seg, Tile } from './ui';

type Cmp = 'none' | 'SPY' | 'QQQ';

export function StockDrawer({ ticker, onClose }: { ticker: string; onClose: () => void }) {
  const { data: securities } = useSecurities();
  const { data: consensus } = useConsensus();
  const { data: funds } = useFunds();
  const { data: etfs } = useEtfs();
  const [cmp, setCmp] = useState<Cmp>('none');

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
    };
  }, [onClose]);

  const sec = securities?.[ticker];
  const etf = etfs?.rows.find((r) => r.t === ticker);
  const tv = sec?.tv || etf?.tv || ticker;
  const name = niceName(sec?.n || etf?.n || null);
  const isFund = !!etf || sec?.sec === 'ETFs & Funds';

  const holders = useMemo(() => {
    if (!consensus || !funds) return [];
    const byId = new Map(funds.map((f) => [f.id, f]));
    const rows: { fund: (typeof funds)[number]; h: HolderTuple }[] = [];
    for (const s of consensus.stocks) {
      if (s.t !== ticker) continue;
      for (const h of s.h) {
        const fund = byId.get(consensus.funds[h[0]]);
        if (fund) rows.push({ fund, h });
      }
    }
    return rows;
  }, [consensus, funds, ticker]);
  const holding = holders.filter((r) => r.h[3] !== 'S');
  const sold = holders.filter((r) => r.h[3] === 'S');

  const tvCompare = cmp === 'none' ? [] : [cmp === 'SPY' ? 'AMEX:SPY' : 'NASDAQ:QQQ'];

  return (
    <>
      <div className="scrim" onClick={onClose} />
      <aside className="drawer" role="dialog" aria-modal="true" aria-label={`${ticker} details`}>
        <div className="drawer-head">
          <button className="btn btn-icon btn-ghost" onClick={onClose} aria-label="Close">
            <Icon name="close" />
          </button>
          <div style={{ minWidth: 0 }}>
            <h1 style={{ fontSize: 20 }}>{ticker}</h1>
            <div className="muted small" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {name}
              {sec?.sec ? ` · ${sec.sec}` : etf ? ` · ${etf.cat}` : ''}
              {sec?.ind ? ` · ${sec.ind}` : ''}
            </div>
          </div>
          <div className="spacer" />
          <a className="btn btn-sm" href={tradingViewUrl(tv)} target="_blank" rel="noreferrer">
            TradingView <Icon name="external" size={14} />
          </a>
        </div>
        <div className="drawer-body">
          <div className="tiles">
            <Tile k="Price" v={price(sec?.px ?? etf?.px)} />
            {etf && !sec?.mc ? <Tile k="Expense ratio" v={etf.er !== null ? `${etf.er.toFixed(2)}%` : '—'} /> : <Tile k="Market cap" v={money(sec?.mc, 2)} />}
            <Tile k="YTD" v={<Ret v={sec?.ytd ?? etf?.ytd} />} />
            <Tile k="1 year" v={<Ret v={sec?.r1y ?? etf?.r1y} />} />
            <Tile k="3 years (ann.)" v={<Ret v={sec?.r3y ?? etf?.r3y} />} />
          </div>

          <div className="row" style={{ justifyContent: 'space-between' }}>
            <span className="label">Chart</span>
            <Seg<Cmp> label="Compare with" value={cmp} onChange={setCmp} options={[{ key: 'none', label: 'Solo' }, { key: 'SPY', label: 'vs S&P 500' }, { key: 'QQQ', label: 'vs Nasdaq-100' }]} />
          </div>
          <div className="tv-box">
            <TradingViewChart symbol={tv} compare={tvCompare} />
          </div>

          <section className="card">
            <div className="card-head">
              <div>
                <h2>Tracked funds holding {ticker}</h2>
                <p>From each fund's latest 13F{consensus ? '' : ' (loading…)'}. Weight = share of the fund's long equity book.</p>
              </div>
            </div>
            <DataTable
              rows={holding}
              rowKey={(r) => r.fund.id}
              initialSort="w"
              empty={etf ? 'None of the tracked funds report this ETF in their top holdings.' : 'None of the tracked funds hold this in their top positions.'}
              onRowClick={(r) => { onClose(); navigate(['fund', r.fund.id]); }}
              cols={[
                { key: 'fund', label: 'Fund', sort: (r) => r.fund.name, render: (r) => <span style={{ fontWeight: 600 }}>{r.fund.name}</span> },
                { key: 'w', label: 'Weight', align: 'r', sort: (r) => r.h[1], render: (r) => pct(r.h[1], 2) },
                { key: 'v', label: 'Value', align: 'r', sort: (r) => r.h[2], render: (r) => money(r.h[2]) },
                { key: 'chg', label: 'Last quarter', align: 'r', sort: (r) => (r.h[3] === 'N' ? 9 : r.h[4] ?? 0), render: (r) => <ChangeBadge chg={r.h[3]} chgPct={r.h[4]} /> },
                { key: 'p', label: 'As of', align: 'r', render: (r) => <span className="muted">{r.fund.period.slice(0, 7)}</span> },
              ]}
            />
            {sold.length ? (
              <p className="note">
                Sold out last quarter: {sold.map((r) => r.fund.name).join(', ')}.
              </p>
            ) : null}
          </section>

          <section className="card">
            <div className="card-head">
              <div>
                <h2>{isFund ? `What ${ticker} is` : `What ${ticker} does`}</h2>
                <p>
                  {isFund
                    ? `Fund · ${etf?.cat ?? 'ETFs & Funds'}`
                    : [sec?.ind && `Industry: ${sec.ind}`, sec?.sec && `Sector: ${sec.sec}`].filter(Boolean).join(' · ') || 'Company profile'}
                </p>
              </div>
            </div>
            {isFund ? (
              <p className="ink2" style={{ margin: 0 }}>
                {name !== '—' ? name : ticker} is a fund that holds a basket of securities, not an operating company, so there's no company profile. Its holdings
                and strategy are on its{' '}
                <a href={tradingViewSymbolUrl(tv)} target="_blank" rel="noreferrer">TradingView page</a>.
              </p>
            ) : (
              <TradingViewProfile symbol={tv} />
            )}
          </section>
          <p className="note">
            Charts and company profiles by TradingView. Market data from Nasdaq, Yahoo Finance and SEC EDGAR; may be delayed. Not investment advice.
          </p>
        </div>
      </aside>
    </>
  );
}
