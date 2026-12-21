import { useCallback, useDeferredValue, useMemo, useState } from 'react';
import { useApp } from '../lib/app';
import { MissingDataError, useAllEtfs } from '../lib/data';
import { dateLabel, price } from '../lib/format';
import {
  CHG,
  CLS,
  EX,
  FACTOR,
  ISS,
  NAME,
  PX,
  R1Y,
  T,
  factorLabel,
  isEtnRow,
  isGeared,
  isInverse,
  isLeveraged,
  isSingleStock,
  leverageKind,
  resetOf,
} from '../lib/allEtfs';
import type { AllEtfRow, AllEtfs } from '../lib/types';
import { DataTable, type Col } from '../components/DataTable';
import { Card, Ret, Skeleton, StockLink, Tile } from '../components/ui';

type Lev = 'all' | 'leveraged' | 'inverse' | 'single' | 'none';
type Kind = 'all' | 'etf' | 'etn';

const LEV: { key: Lev; label: string; test: (r: AllEtfRow) => boolean }[] = [
  { key: 'all', label: 'All', test: () => true },
  { key: 'leveraged', label: 'Leveraged', test: isLeveraged },
  { key: 'inverse', label: 'Inverse', test: isInverse },
  { key: 'single', label: 'Single-stock', test: (r) => isGeared(r) && isSingleStock(r) },
  { key: 'none', label: 'No leverage', test: (r) => !isGeared(r) },
];
const ALL = -2; // select value: no filter
const UNKNOWN = -1; // select value: issuer / exchange not known
const NOT_STATED = 'n/a';

const factorKey = (r: AllEtfRow) => (isGeared(r) ? (r[FACTOR] === null ? NOT_STATED : String(r[FACTOR])) : '');
/** Leverage column sort: 4x … 1.25x, then inverse −0.5x … −3x; plain funds last. */
const leverageSort = (r: AllEtfRow) => (isGeared(r) ? r[FACTOR] ?? (isInverse(r) ? -0.01 : 1.01) : null);

function downloadCsv(rows: AllEtfRow[], d: AllEtfs) {
  const safe = (s: string) => (/^[=+\-@]/.test(s) ? `'${s}` : s); // keep spreadsheet apps from running text as formulas
  const cell = (x: unknown) => {
    const s = x === null || x === undefined ? '' : String(x);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const pctOut = (x: number | null) => (x === null ? '' : +(x * 100).toFixed(2));
  const head = ['ticker', 'name', 'type', 'asset_class', 'issuer', 'leverage', 'leverage_factor', 'resets', 'exchange', 'price', 'day_change_pct', 'one_year_price_change_pct', 'prices_as_of'];
  const lines = rows.map((r) =>
    [
      r[T],
      safe(r[NAME]),
      isEtnRow(r) ? 'ETN' : 'ETF',
      d.classes[r[CLS]],
      r[ISS] === null ? '' : safe(d.issuers[r[ISS]]),
      leverageKind(r) ?? '',
      r[FACTOR] ?? '',
      resetOf(r) ?? '',
      r[EX] === null ? '' : d.exchanges[r[EX]].name,
      r[PX] ?? '',
      pctOut(r[CHG]),
      pctOut(r[R1Y]),
      d.asOf ?? '',
    ]
      .map(cell)
      .join(','),
  );
  const url = URL.createObjectURL(new Blob([[head.join(','), ...lines].join('\n')], { type: 'text/csv' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `us-etfs-${d.asOf ?? 'latest'}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function LeverageBadge({ r }: { r: AllEtfRow }) {
  if (!isGeared(r)) return <span className="muted">—</span>;
  const reset = resetOf(r);
  const kind = leverageKind(r)!;
  const label = r[FACTOR] === null ? (isInverse(r) ? 'Inverse' : 'Lev.') : factorLabel(r[FACTOR]);
  return (
    <span className="nowrap" title={`${kind}${r[FACTOR] === null ? ', factor not stated in its name' : `, ${factorLabel(r[FACTOR])}`}, resets ${reset}`}>
      <span className={`badge ${isInverse(r) ? 'badge-warn' : 'badge-new'}`}>{label}</span>
      {isSingleStock(r) ? <span className="muted small"> 1 stock</span> : null}
      {reset !== 'daily' ? <span className="muted small"> {reset}</span> : null}
    </span>
  );
}

export function AllEtfsView() {
  const { data, error } = useAllEtfs();
  // ~6,000 rows: the first full render runs as a deferred (interruptible) render, after a quick skeleton.
  const d = useDeferredValue(data);
  const { openStock } = useApp();
  const [q, setQ] = useState('');
  const [lev, setLev] = useState<Lev>('all');
  const [factor, setFactor] = useState('');
  const [cls, setCls] = useState(ALL);
  const [iss, setIss] = useState(ALL);
  const [ex, setEx] = useState(ALL);
  const [kind, setKind] = useState<Kind>('all');

  const s = useDeferredValue(q).trim().toUpperCase(); // typing stays smooth while ~6,000 rows re-filter
  const upper = useMemo(() => (d && s ? d.rows.map((r) => r[NAME].toUpperCase()) : null), [d, !!s]); // eslint-disable-line react-hooks/exhaustive-deps
  const onRow = useCallback((r: AllEtfRow) => openStock(r[T]), [openStock]);

  // Counts for the chips, selects and tiles, in one pass over the list.
  const options = useMemo(() => {
    if (!d) return null;
    const levCount: Record<Lev, number> = { all: 0, leveraged: 0, inverse: 0, single: 0, none: 0 };
    const byFactor = new Map<string, number>();
    const byClass = new Map<number, number>();
    const byIssuer = new Map<number, number>();
    const byExchange = new Map<number, number>();
    const bump = <K,>(m: Map<K, number>, k: K) => m.set(k, (m.get(k) ?? 0) + 1);
    const levRange: number[] = [];
    const invRange: number[] = [];
    let etns = 0;
    let priced = 0;
    for (const r of d.rows) {
      levCount.all++;
      if (isGeared(r)) {
        if (isLeveraged(r)) levCount.leveraged++;
        if (isInverse(r)) levCount.inverse++;
        if (isSingleStock(r)) levCount.single++;
        bump(byFactor, factorKey(r));
        const f = r[FACTOR];
        if (f !== null) (f > 0 ? levRange : invRange).push(f);
      } else levCount.none++;
      bump(byClass, r[CLS]);
      bump(byIssuer, r[ISS] ?? UNKNOWN);
      bump(byExchange, r[EX] ?? UNKNOWN);
      if (isEtnRow(r)) etns++;
      if (r[PX] !== null) priced++;
    }
    return {
      levCount,
      factors: [...byFactor].sort((a, b) => (a[0] === NOT_STATED ? 1 : b[0] === NOT_STATED ? -1 : Number(b[0]) - Number(a[0]))),
      classes: d.classes.map((name, i) => ({ i, name, n: byClass.get(i) ?? 0 })).filter((c) => c.n),
      issuers: d.issuers.map((name, i) => ({ i, name, n: byIssuer.get(i) ?? 0 })).sort((a, b) => (a.name.toLowerCase() < b.name.toLowerCase() ? -1 : 1)),
      otherIssuers: byIssuer.get(UNKNOWN) ?? 0,
      exchanges: d.exchanges.map((e, i) => ({ i, name: e.name, n: byExchange.get(i) ?? 0 })).filter((e) => e.n),
      etns,
      levRange,
      invRange,
      priced,
    };
  }, [d]);

  const rows = useMemo(() => {
    if (!d) return [];
    const levTest = LEV.find((l) => l.key === lev)!.test;
    return d.rows.filter(
      (r, i) =>
        levTest(r) &&
        (!factor || factorKey(r) === factor) &&
        (cls === ALL || r[CLS] === cls) &&
        (iss === ALL || (r[ISS] ?? UNKNOWN) === iss) &&
        (ex === ALL || (r[EX] ?? UNKNOWN) === ex) &&
        (kind === 'all' || isEtnRow(r) === (kind === 'etn')) &&
        (!s || r[T].startsWith(s) || !!upper?.[i].includes(s)),
    );
  }, [d, upper, lev, factor, cls, iss, ex, kind, s]);
  const tableRows = useDeferredValue(rows); // chips and selects answer at once; the table follows in slices

  const cols = useMemo<Col<AllEtfRow>[]>(() => {
    if (!d) return [];
    return [
      { key: 't', label: 'Ticker', sort: (r) => r[T], render: (r) => <StockLink t={r[T]} /> },
      {
        key: 'n',
        label: 'Name',
        className: 'name',
        sort: (r) => r[NAME],
        render: (r) => (
          <span title={r[NAME]}>
            {isEtnRow(r) ? <span className="tag" style={{ marginRight: 6 }} title="Exchange-traded note: a bank's unsecured debt, not a fund">ETN</span> : null}
            {r[NAME]}
          </span>
        ),
      },
      { key: 'cls', label: 'Asset class', sort: (r) => d.classes[r[CLS]], render: (r) => <span className="small ink2 nowrap">{d.classes[r[CLS]]}</span> },
      {
        key: 'iss',
        label: 'Issuer',
        sort: (r) => (r[ISS] === null ? null : d.issuers[r[ISS]]),
        render: (r) => <span className="small ink2 nowrap">{r[ISS] === null ? '—' : d.issuers[r[ISS]]}</span>,
      },
      { key: 'lev', label: 'Leverage', title: 'Leverage factor read from the fund name; most reset daily', sort: leverageSort, render: (r) => <LeverageBadge r={r} /> },
      {
        key: 'ex',
        label: 'Exchange',
        sort: (r) => (r[EX] === null ? null : d.exchanges[r[EX]].name),
        render: (r) => <span className="small ink2 nowrap">{r[EX] === null ? '—' : d.exchanges[r[EX]].name}</span>,
      },
      { key: 'px', label: 'Price', align: 'r', sort: (r) => r[PX], render: (r) => price(r[PX]) },
      { key: 'chg', label: 'Day', align: 'r', title: 'Price change on the last trading day', sort: (r) => r[CHG], render: (r) => <Ret v={r[CHG]} digits={2} /> },
      { key: 'r1y', label: '1 year', align: 'r', title: 'Price change over the past year, without dividends', sort: (r) => r[R1Y], render: (r) => <Ret v={r[R1Y]} /> },
    ];
  }, [d]);

  if (error) {
    return (
      <div className="card empty" style={{ marginTop: 24 }}>
        <h2>{error instanceof MissingDataError ? "ETF list isn't available yet" : 'Could not load the ETF list'}</h2>
        <p>
          {error instanceof MissingDataError
            ? 'It is added by the next data refresh (weekdays, or Pull latest filings above). The ETFs tab has the hand-picked list in the meantime.'
            : error.message}
        </p>
      </div>
    );
  }
  if (!d || !options) {
    return (
      <div style={{ marginTop: 24 }} className="stack">
        <Skeleton h={48} />
        <Skeleton h={90} />
        <Skeleton h={480} />
      </div>
    );
  }

  const o = options;
  const filtered = lev !== 'all' || factor || cls !== ALL || iss !== ALL || ex !== ALL || kind !== 'all' || q;
  const range = (xs: number[]) => (xs.length ? `${factorLabel(Math.min(...xs))} to ${factorLabel(Math.max(...xs))}` : '—');
  const clear = () => {
    setQ('');
    setLev('all');
    setFactor('');
    setCls(ALL);
    setIss(ALL);
    setEx(ALL);
    setKind('all');
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>All US-listed ETFs</h1>
          <p>
            Every exchange-traded fund and note listed on a US exchange, {d.rows.length.toLocaleString()} in all, with leveraged and inverse funds marked. Search, filter
            and sort; tap a fund for its chart.
          </p>
        </div>
      </div>

      <div className="tiles" style={{ marginBottom: 16 }}>
        <Tile k="Funds listed" v={d.rows.length.toLocaleString()} d={`${(d.rows.length - o.etns).toLocaleString()} ETFs · ${o.etns} ETNs`} />
        <Tile k="Leveraged" v={o.levCount.leveraged.toLocaleString()} d={range(o.levRange)} />
        <Tile k="Inverse" v={o.levCount.inverse.toLocaleString()} d={range(o.invRange)} />
        <Tile k="Single-stock" v={o.levCount.single.toLocaleString()} d="Leveraged or inverse on one company" />
        <Tile k="Prices" v={d.asOf ? dateLabel(d.asOf) : '—'} d={`Close · ${o.priced.toLocaleString()} priced`} />
      </div>

      <div className="stack">
        <Card
          title="Every ETF"
          sub={`${rows.length.toLocaleString()} of ${d.rows.length.toLocaleString()} shown · tap a column to sort, a row for the chart`}
          right={
            <div className="row">
              <input className="input" style={{ width: 200 }} placeholder="Ticker or name" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search ETFs" />
              <button type="button" className="btn btn-sm" disabled={!rows.length} onClick={() => downloadCsv(rows, d)}>
                Download CSV
              </button>
            </div>
          }
        >
          <div className="toolbar">
            <div className="chips" role="group" aria-label="Leverage">
              {LEV.map((l) => (
                <button key={l.key} type="button" className="chip" aria-pressed={lev === l.key} onClick={() => setLev(l.key)}>
                  {l.label} · {o.levCount[l.key].toLocaleString()}
                </button>
              ))}
            </div>
          </div>
          <div className="toolbar">
            <select className="select" value={factor} onChange={(e) => setFactor(e.target.value)} aria-label="Leverage factor">
              <option value="">Any factor</option>
              {o.factors.map(([k, n]) => (
                <option key={k} value={k}>
                  {k === NOT_STATED ? 'Factor not stated' : factorLabel(Number(k))} ({n})
                </option>
              ))}
            </select>
            <select className="select" value={cls} onChange={(e) => setCls(Number(e.target.value))} aria-label="Asset class">
              <option value={ALL}>All asset classes</option>
              {o.classes.map((c) => (
                <option key={c.i} value={c.i}>
                  {c.name} ({c.n.toLocaleString()})
                </option>
              ))}
            </select>
            <select className="select" value={iss} onChange={(e) => setIss(Number(e.target.value))} aria-label="Issuer">
              <option value={ALL}>All issuers</option>
              {o.issuers.map((x) => (
                <option key={x.i} value={x.i}>
                  {x.name} ({x.n.toLocaleString()})
                </option>
              ))}
              {o.otherIssuers ? <option value={UNKNOWN}>Other issuers ({o.otherIssuers.toLocaleString()})</option> : null}
            </select>
            <select className="select" value={ex} onChange={(e) => setEx(Number(e.target.value))} aria-label="Exchange">
              <option value={ALL}>All exchanges</option>
              {o.exchanges.map((x) => (
                <option key={x.i} value={x.i}>
                  {x.name} ({x.n.toLocaleString()})
                </option>
              ))}
            </select>
            <select className="select" value={kind} onChange={(e) => setKind(e.target.value as Kind)} aria-label="ETF or ETN">
              <option value="all">ETFs and ETNs</option>
              <option value="etf">ETFs only</option>
              <option value="etn">ETNs only</option>
            </select>
            {filtered ? (
              <button type="button" className="btn btn-sm btn-ghost" onClick={clear}>
                Clear filters
              </button>
            ) : null}
          </div>
          {lev === 'leveraged' || lev === 'inverse' || lev === 'single' || factor ? (
            <p className="note" style={{ margin: '0 0 10px' }}>
              Leveraged and inverse funds reset their exposure every day (a few monthly or quarterly). Held longer, their returns can drift far from 2x or −1x of what
              they track.
            </p>
          ) : null}
          <DataTable<AllEtfRow>
            rows={tableRows}
            cols={cols}
            rowKey={(r) => r[T]}
            initialSort="t"
            initialDir="asc"
            presorted
            limit={50}
            step={100}
            onRowClick={onRow}
            caption="US-listed ETFs"
            empty="No funds match these filters."
          />
        </Card>
        <p className="note">
          From Nasdaq Trader's symbol directory (every listed fund and its exchange) and Nasdaq's ETF screener (closing price, day and 1-year change)
          {d.asOf ? `, as of ${dateLabel(d.asOf)}` : ''}. Issuer, asset class, leverage, single-stock and ETN are read from each fund's name, so a few may be off. The
          1-year change is the price change only, without dividends. Expense ratios, assets under management and trading volume aren't in these free bulk lists, so
          they're left out. Not investment advice.
        </p>
      </div>
    </>
  );
}
