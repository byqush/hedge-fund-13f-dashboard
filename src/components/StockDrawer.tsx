import { useEffect, useMemo, useState } from 'react';
import { navigate } from '../lib/app';
import { CHG, CLS, EX, FACTOR, ISS, PX, R1Y, factorLabel, findEtf, isEtnRow, isGeared, leverageKind, leverageSentence, tvSymbolOf } from '../lib/allEtfs';
import { useAllEtfs, useConsensus, useEtfs, useFunds, useSecurities } from '../lib/data';
import { dateLabel, money, niceName, pct, price } from '../lib/format';
import type { HolderTuple } from '../lib/types';
import { DataTable } from './DataTable';
import { TradingViewChart, TradingViewProfile, tradingViewSymbolUrl, tradingViewUrl } from './TradingViewChart';
import { ChangeBadge, Icon, Ret, Seg, Tile } from './ui';

type Cmp = 'none' | 'SPY' | 'QQQ';

export function StockDrawer({ ticker, onClose }: { ticker: string; onClose: () => void }) {
  const secState = useSecurities();
  const securities = secState.data;
  const { data: consensus } = useConsensus();
  const { data: funds } = useFunds();
  const etfState = useEtfs();
  const etfs = etfState.data;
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
  // Not a company we track, and not a plain hand-picked ETF: look it up in the list of every US-listed ETF
  // (loaded once, then cached; the All ETFs tab has usually loaded it already).
  const settled = (securities || secState.error) && (etfs || etfState.error);
  const known = !!(sec?.sec && sec.sec !== 'ETFs & Funds') || (!!etf && etf.cat !== 'Leveraged');
  const allEtfs = useAllEtfs(!!settled && !known);
  const all = allEtfs.data;
  const listed = known ? null : findEtf(all, ticker);
  const tv = sec?.tv || etf?.tv || (listed && all ? tvSymbolOf(all, listed) : null) || ticker;
  // The list's names are the listing names ("Direxion Daily Semiconductor Bear 3X ETF"); 13F names are abbreviated.
  const name = niceName(etf?.n || listed?.[1] || sec?.n || null);
  const isFund = !!etf || sec?.sec === 'ETFs & Funds' || !!listed;
  // Show the list's price, day and 1-year figures unless we have total returns for this fund.
  const listedOnly = !!listed && !etf && !(sec && [sec.ytd, sec.r1y, sec.r3y].some((v) => v !== null && v !== undefined));
  const etn = !!listed && isEtnRow(listed);
  const levText = listed && isGeared(listed) ? `${listed[FACTOR] === null ? '' : `${factorLabel(listed[FACTOR])} `}${leverageKind(listed)!.toLowerCase()}` : null;
  const fundLine =
    listed && all
      ? [etn ? 'Exchange-traded note' : 'ETF', all.classes[listed[CLS]], listed[ISS] === null ? null : all.issuers[listed[ISS]]].filter(Boolean).join(' · ')
      : `Fund · ${etf?.cat ?? 'ETFs & Funds'}`;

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
              {sec?.sec && sec.sec !== 'ETFs & Funds'
                ? ` · ${sec.sec}`
                : etf && !(levText && etf.cat === 'Leveraged')
                  ? ` · ${etf.cat}`
                  : listed && all
                    ? ` · ${all.classes[listed[CLS]]}`
                    : sec?.sec
                      ? ` · ${sec.sec}`
                      : ''}
              {sec?.ind ? ` · ${sec.ind}` : ''}
              {levText ? ` · ${levText}` : ''}
            </div>
          </div>
          <div className="spacer" />
          <a className="btn btn-sm" href={tradingViewUrl(tv)} target="_blank" rel="noreferrer">
            TradingView <Icon name="external" size={14} />
          </a>
        </div>
        <div className="drawer-body">
          {listedOnly && listed && all ? (
            <div className="tiles">
              <Tile k="Price" v={price(listed[PX])} d={all.asOf ? `Close, ${dateLabel(all.asOf)}` : undefined} />
              <Tile k="Day" v={<Ret v={listed[CHG]} digits={2} />} />
              <Tile k="1 year" v={<Ret v={listed[R1Y]} />} d="Price only" />
              <Tile k="Leverage" v={isGeared(listed) ? (listed[FACTOR] === null ? 'Yes' : factorLabel(listed[FACTOR])) : 'None'} />
              <Tile k="Exchange" v={listed[EX] === null ? '—' : all.exchanges[listed[EX]].name} />
            </div>
          ) : (
            <div className="tiles">
              <Tile k="Price" v={price(sec?.px ?? etf?.px ?? listed?.[PX])} />
              {etf && !sec?.mc ? <Tile k="Expense ratio" v={etf.er !== null ? `${etf.er.toFixed(2)}%` : '—'} /> : <Tile k="Market cap" v={money(sec?.mc, 2)} />}
              <Tile k="YTD" v={<Ret v={sec?.ytd ?? etf?.ytd} />} />
              <Tile k="1 year" v={<Ret v={sec?.r1y ?? etf?.r1y} />} />
              <Tile k="3 years (ann.)" v={<Ret v={sec?.r3y ?? etf?.r3y} />} />
            </div>
          )}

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
              empty={isFund ? 'None of the tracked funds report this ETF in their top holdings.' : 'None of the tracked funds hold this in their top positions.'}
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
                <p>{isFund ? fundLine : [sec?.ind && `Industry: ${sec.ind}`, sec?.sec && `Sector: ${sec.sec}`].filter(Boolean).join(' · ') || 'Company profile'}</p>
              </div>
            </div>
            {isFund ? (
              <div className="stack" style={{ gap: 8 }}>
                <p className="ink2" style={{ margin: 0 }}>
                  {name !== '—' ? name : ticker}{' '}
                  {etn
                    ? "is an exchange-traded note: unsecured debt of the bank that issues it, which pays the return of an index. It holds no basket of its own, and it is only as safe as the bank."
                    : "is an exchange-traded fund, not an operating company, so there's no company profile."}{' '}
                  {etn ? 'More on its' : 'What it holds and how it invests are on its'}{' '}
                  <a href={tradingViewSymbolUrl(tv)} target="_blank" rel="noreferrer">TradingView page</a>.
                </p>
                {listed && isGeared(listed) ? <p className="ink2" style={{ margin: 0 }}>{leverageSentence(listed)}</p> : null}
              </div>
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
