import { useDeferredValue, useMemo, useState } from 'react';
import { useApp } from '../lib/app';
import { MissingDataError, useJson } from '../lib/data';
import { dateLabel, money, niceName, pct, periodLabel, shares, signedPct, toneOf } from '../lib/format';
import type { ChangeCode, FullFiling, FullFilingOptions, FullKind, FullRow, FundSummary } from '../lib/types';
import { BarList } from '../components/BarList';
import { DataTable, type Col } from '../components/DataTable';
import { Card, ChangeBadge, Skeleton, StockLink, Tile } from '../components/ui';

// Positions in a FullRow (see types.ts).
const KIND = 0, CUSIP = 1, TICKER = 2, NAME = 3, CLS = 4, VAL = 5, AMT = 6, PVAL = 7, PAMT = 8, CHG = 9, SECTOR = 10;

type Status = 'all' | 'N' | 'A' | 'T' | 'S' | '=';

const KINDS: { key: FullKind; label: string; unit: string }[] = [
  { key: 'SH', label: 'Shares', unit: 'Shares' },
  { key: 'C', label: 'Calls', unit: 'Underlying shares' },
  { key: 'P', label: 'Puts', unit: 'Underlying shares' },
  { key: 'PRN', label: 'Bonds & notes', unit: 'Principal' },
];
const STATUS: { key: Status; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'N', label: 'New' },
  { key: 'A', label: 'Increased' },
  { key: 'T', label: 'Reduced' },
  { key: 'S', label: 'Sold out' },
  { key: '=', label: 'Unchanged' },
];
const STATUS_WORD: Record<string, string> = { N: 'new', A: 'increased', T: 'reduced', S: 'sold out', '=': 'unchanged' };
const MIN_VALUE = [
  { v: 0, label: 'Any size' },
  { v: 1e6, label: '$1M+' },
  { v: 1e7, label: '$10M+' },
  { v: 1e8, label: '$100M+' },
  { v: 1e9, label: '$1B+' },
];
/** Sort that fits each status filter: biggest positions, biggest buys, biggest sales… */
const DEFAULT_SORT: Record<Status, [string, 'asc' | 'desc']> = { all: ['v', 'desc'], N: ['v', 'desc'], A: ['flow', 'desc'], T: ['flow', 'asc'], S: ['pv', 'desc'], '=': ['v', 'desc'] };

const isOption = (k: FullKind) => k === 'C' || k === 'P';
const amountChange = (r: FullRow) => r[AMT] - r[PAMT];
const amountPct = (r: FullRow) => (r[PAMT] > 0 && r[AMT] > 0 ? r[AMT] / r[PAMT] - 1 : null);
const changeSort = (r: FullRow) => (r[CHG] === 'N' ? 99 : r[CHG] === 'S' ? -1 : amountPct(r) ?? 0);

/** Estimated dollars bought (+) or sold (−): the change in shares priced at quarter end, so price moves don't count. */
function flow(r: FullRow): number {
  if (r[CHG] === 'N') return r[VAL];
  if (r[CHG] === 'S') return -r[PVAL];
  const px = r[AMT] > 0 ? r[VAL] / r[AMT] : r[PAMT] > 0 ? r[PVAL] / r[PAMT] : 0;
  return amountChange(r) * px;
}

const signed = (x: number, fmt: (v: number) => string) => (x > 0 ? `+${fmt(x)}` : x < 0 ? `−${fmt(-x)}` : fmt(0));
const Signed = ({ x, fmt }: { x: number; fmt: (v: number) => string }) => <span className={toneOf(x)}>{signed(x, fmt)}</span>;
const dash = <span className="muted">—</span>;

function filingUrl(cik: number, accession: string | null) {
  return accession ? `https://www.sec.gov/Archives/edgar/data/${cik}/${accession.replace(/-/g, '')}/` : null;
}

function downloadCsv(rows: FullRow[], d: FullFiling, sectors: string[], kind: FullKind) {
  const safe = (s: string) => (/^[=+\-@]/.test(s) ? `'${s}` : s); // keep spreadsheet apps from running text as formulas
  const cell = (x: unknown) => {
    const s = x === null || x === undefined ? '' : String(x);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const prev = d.prevPeriod ?? 'prior';
  const head = ['instrument', 'ticker', 'cusip', 'name', 'class', 'change', `amount_${d.period}`, `amount_${prev}`, `value_${d.period}`, `value_${prev}`, 'est_traded_value', 'sector'];
  const lines = rows.map((r) =>
    [r[KIND], r[TICKER], r[CUSIP], safe(r[NAME]), safe(r[CLS]), STATUS_WORD[r[CHG] ?? ''] ?? '', r[AMT], r[PAMT], r[VAL], r[PVAL], Math.round(flow(r)), r[SECTOR] === null ? '' : sectors[r[SECTOR]]]
      .map(cell)
      .join(','),
  );
  const url = URL.createObjectURL(new Blob([[head.join(','), ...lines].join('\n')], { type: 'text/csv' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `${d.id}-13f-${d.period}-vs-${prev}-${kind.toLowerCase()}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function FullFilingView({ id, fund }: { id: string; fund?: FundSummary }) {
  const { data: d, error } = useJson<FullFiling>(`full/${id}.json`);
  const { openStock } = useApp();
  const [kind, setKind] = useState<FullKind>('SH');
  const [status, setStatus] = useState<Status>('all');
  const [q, setQ] = useState('');
  const [sector, setSector] = useState(-1);
  const [minValue, setMinValue] = useState(0);
  // Option lines live in their own file and load only when someone opens calls or puts.
  const opts = useJson<FullFilingOptions>(isOption(kind) ? `full/${id}-options.json` : null);

  const byKind = useMemo(() => {
    const m: Record<FullKind, FullRow[]> = { SH: [], PRN: [], C: [], P: [] };
    for (const r of d?.rows ?? []) m[r[KIND]].push(r);
    for (const r of opts.data?.rows ?? []) m[r[KIND]].push(r);
    return m;
  }, [d, opts.data]);

  const s = useDeferredValue(q).trim().toUpperCase(); // typing stays smooth while 10k+ lines re-filter
  const rows = useMemo(
    () =>
      byKind[kind].filter(
        (r) =>
          (status === 'all' || r[CHG] === status) &&
          (sector < 0 || r[SECTOR] === sector) &&
          (minValue === 0 || Math.max(r[VAL], r[PVAL]) >= minValue) &&
          (!s || r[CUSIP].startsWith(s) || (r[TICKER] ?? '').startsWith(s) || r[NAME].toUpperCase().includes(s)),
      ),
    [byKind, kind, status, sector, minValue, s],
  );

  const movers = useMemo(() => {
    const top = (keep: (r: FullRow) => boolean, size: (r: FullRow) => number) =>
      byKind.SH.filter(keep)
        .map((r) => [r, size(r)] as const)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 10);
    return {
      N: top((r) => r[CHG] === 'N', (r) => r[VAL]),
      A: top((r) => r[CHG] === 'A', flow),
      T: top((r) => r[CHG] === 'T', (r) => -flow(r)),
      S: top((r) => r[CHG] === 'S', (r) => r[PVAL]),
    };
  }, [byKind.SH]);

  const cols = useMemo<Col<FullRow>[]>(() => {
    if (!d) return [];
    const unit = KINDS.find((k) => k.key === kind)!.unit;
    const amt = kind === 'PRN' ? (x: number) => money(x) : (x: number) => shares(x);
    const total = d.summary[kind].v || 1;
    return [
      { key: 't', label: 'Ticker', sort: (r) => r[TICKER] ?? r[CUSIP], render: (r) => <StockLink t={r[TICKER]} label={r[TICKER] ?? r[CUSIP]} /> },
      {
        key: 'n',
        label: 'Security',
        className: 'name',
        sort: (r) => r[NAME],
        render: (r) => (
          <span title={`${r[NAME]} · ${r[CLS]} · CUSIP ${r[CUSIP]}`}>
            {niceName(r[NAME])} <span className="muted small">{r[CLS]}</span>
          </span>
        ),
      },
      { key: 'chg', label: 'Change', sort: changeSort, render: (r) => <ChangeBadge chg={r[CHG] as ChangeCode} chgPct={amountPct(r)} /> },
      { key: 'sh', label: unit, align: 'r', sort: (r) => r[AMT], render: (r) => (r[CHG] === 'S' ? dash : amt(r[AMT])) },
      { key: 'dsh', label: `Change in ${unit.toLowerCase()}`, align: 'r', sort: amountChange, render: (r) => (r[CHG] === null ? dash : <Signed x={amountChange(r)} fmt={amt} />) },
      { key: 'v', label: `Value ${periodLabel(d.period)}`, align: 'r', sort: (r) => r[VAL], render: (r) => (r[CHG] === 'S' ? dash : money(r[VAL])) },
      { key: 'pv', label: `Value ${periodLabel(d.prevPeriod)}`, align: 'r', sort: (r) => r[PVAL], render: (r) => (r[CHG] === 'N' || r[CHG] === null ? dash : money(r[PVAL])) },
      { key: 'dv', label: 'Change in value', align: 'r', sort: (r) => r[VAL] - r[PVAL], render: (r) => (r[CHG] === null ? dash : <Signed x={r[VAL] - r[PVAL]} fmt={(v) => money(v)} />) },
      {
        key: 'flow',
        label: 'Est. bought / sold',
        title: 'Change in shares × quarter-end price: roughly what was traded, leaving out price moves',
        align: 'r',
        sort: flow,
        render: (r) => (r[CHG] === null ? dash : <Signed x={flow(r)} fmt={(v) => money(v)} />),
      },
      { key: 'w', label: '% of total', title: `Share of all ${KINDS.find((k) => k.key === kind)!.label.toLowerCase()} value in ${periodLabel(d.period)}`, align: 'r', sort: (r) => r[VAL], render: (r) => (r[CHG] === 'S' ? dash : pct(r[VAL] / total, 2)) },
      {
        key: 'sec',
        label: 'Sector',
        sort: (r) => (r[SECTOR] === null ? null : d.sectors[r[SECTOR]]),
        render: (r) => <span className="small ink2 nowrap">{r[SECTOR] === null ? '—' : d.sectors[r[SECTOR]]}</span>,
      },
    ];
  }, [d, kind]);

  if (error) {
    return (
      <div className="card empty" style={{ marginTop: 24 }}>
        <h2>{error instanceof MissingDataError ? 'Not built yet' : 'Could not load this filing'}</h2>
        <p>
          {error instanceof MissingDataError
            ? `The full 13F comparison${fund ? ` for ${fund.name}` : ''} is added by the next data refresh (weekdays, or Pull latest filings above).`
            : error.message}
        </p>
      </div>
    );
  }
  if (!d) {
    return (
      <div style={{ marginTop: 24 }} className="stack">
        <Skeleton h={48} />
        <Skeleton h={90} />
        <Skeleton h={420} />
      </div>
    );
  }

  const sum = d.summary;
  const total = Object.values(sum).reduce((a, k) => a + k.v, 0);
  const prevTotal = Object.values(sum).reduce((a, k) => a + k.pv, 0);
  const lines = (k: FullKind) => sum[k].n + sum[k].S;
  const k = sum[kind];
  const prevUrl = filingUrl(d.cik, d.prevAccession);
  const optionsWaiting = isOption(kind) && !opts.data;

  const moverBars = (list: readonly (readonly [FullRow, number])[], sign: string) =>
    list.length ? (
      <BarList
        color="var(--s1)"
        items={list.map(([r, v]) => ({
          key: r[CUSIP],
          label: (
            <>
              <b>{r[TICKER] ?? '—'}</b> <span className="muted">{niceName(r[NAME])}</span>
            </>
          ),
          value: v,
          display: `${sign}${money(v)}`,
          title: `${r[TICKER] ?? niceName(r[NAME])}: ${shares(r[PAMT])} → ${shares(r[AMT])} shares${amountPct(r) !== null ? ` (${signedPct(amountPct(r), 0)})` : ''} · value ${money(r[PVAL])} → ${money(r[VAL])}`,
          onClick: r[TICKER] ? () => openStock(r[TICKER]!) : undefined,
        }))}
      />
    ) : (
      <p className="muted">None this quarter.</p>
    );

  return (
    <>
      <div className="page-head">
        <div>
          <div className="row" style={{ gap: 10 }}>
            <h1>{d.name}: every line of the 13F</h1>
            <span className="tag">{d.manager}</span>
          </div>
          <p>
            {d.name}'s {periodLabel(d.period)} 13F (filed {dateLabel(d.filed)}) compared line by line with {periodLabel(d.prevPeriod)}
            {d.prevFiled ? ` (filed ${dateLabel(d.prevFiled)})` : ''}: what they bought new, added to, cut and sold out. Shares, calls, puts and bonds are kept apart.
          </p>
          <p className="small">
            <a href={filingUrl(d.cik, d.accession)!} target="_blank" rel="noreferrer">{periodLabel(d.period)} filing on SEC</a>
            {prevUrl ? (
              <>
                {' · '}
                <a href={prevUrl} target="_blank" rel="noreferrer">{periodLabel(d.prevPeriod)} filing</a>
              </>
            ) : null}
            {fund ? (
              <>
                {' · '}
                <a href={`#/fund/${d.id}`}>Fund page: clone performance and sectors</a>
              </>
            ) : null}
          </p>
        </div>
      </div>

      <div className="tiles" style={{ marginBottom: 16 }}>
        <Tile k="13F value, all lines" v={money(total)} d={prevTotal ? <>{signedPct(total / prevTotal - 1)} vs {periodLabel(d.prevPeriod)}</> : undefined} />
        <Tile k="Stock positions" v={sum.SH.n.toLocaleString()} d={`${sum.SH.pn.toLocaleString()} in ${periodLabel(d.prevPeriod)}`} />
        <Tile k="New" v={sum.SH.N.toLocaleString()} d="Stocks bought from zero" />
        <Tile k="Sold out" v={sum.SH.S.toLocaleString()} d="Stocks sold to zero" />
        <Tile k="Increased" v={sum.SH.A.toLocaleString()} d="Share count up 1%+" />
        <Tile k="Reduced" v={sum.SH.T.toLocaleString()} d="Share count down 1%+" />
        <Tile k="Calls" v={money(sum.C.v)} d={`${sum.C.n.toLocaleString()} lines · value of underlying`} />
        <Tile k="Puts" v={money(sum.P.v)} d={`${sum.P.n.toLocaleString()} lines · value of underlying`} />
      </div>

      <div className="stack">
        <div className="grid grid-2">
          <Card title="Biggest new positions" sub={`Stocks not held in ${periodLabel(d.prevPeriod)} · value at quarter end`}>
            {moverBars(movers.N, '')}
          </Card>
          <Card title="Biggest sell-outs" sub={`Positions sold completely · value in ${periodLabel(d.prevPeriod)}`}>
            {moverBars(movers.S, '')}
          </Card>
          <Card title="Biggest increases" sub="Est. dollars added: extra shares × quarter-end price">
            {moverBars(movers.A, '+')}
          </Card>
          <Card title="Biggest reductions" sub="Est. dollars cut: fewer shares × quarter-end price">
            {moverBars(movers.T, '−')}
          </Card>
        </div>

        <Card
          title="Every line"
          sub={`${KINDS.find((x) => x.key === kind)!.label}: ${rows.length.toLocaleString()} of ${lines(kind).toLocaleString()} lines shown · tap a column to sort`}
          right={
            <div className="row">
              <input className="input" style={{ width: 190 }} placeholder="Ticker, name or CUSIP" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search lines" />
              {d.sectors.length ? (
                <select className="select" value={sector} onChange={(e) => setSector(Number(e.target.value))} aria-label="Sector">
                  <option value={-1}>All sectors</option>
                  {d.sectors.map((x, i) => (
                    <option key={x} value={i}>{x}</option>
                  ))}
                </select>
              ) : null}
              <select className="select" value={minValue} onChange={(e) => setMinValue(Number(e.target.value))} aria-label="Minimum value">
                {MIN_VALUE.map((m) => (
                  <option key={m.v} value={m.v}>{m.label}</option>
                ))}
              </select>
              <button type="button" className="btn btn-sm" disabled={optionsWaiting || !rows.length} onClick={() => downloadCsv(rows, d, d.sectors, kind)}>
                Download CSV
              </button>
            </div>
          }
        >
          <div className="toolbar">
            <div className="seg" role="group" aria-label="Instrument">
              {KINDS.filter((x) => x.key !== 'PRN' || lines('PRN')).map((x) => (
                <button key={x.key} type="button" aria-pressed={kind === x.key} onClick={() => setKind(x.key)}>
                  {x.label} · {lines(x.key).toLocaleString()}
                </button>
              ))}
            </div>
            <div className="chips" role="group" aria-label="Change since the previous filing">
              {STATUS.map((x) => (
                <button key={x.key} className="chip" aria-pressed={status === x.key} onClick={() => setStatus(x.key)}>
                  {x.label} · {(x.key === 'all' ? lines(kind) : k[x.key]).toLocaleString()}
                </button>
              ))}
            </div>
          </div>
          {isOption(kind) ? (
            <p className="note" style={{ margin: '0 0 10px' }}>
              Options are reported as the number and value of the shares underneath them, not the premium paid. A call or put line here sits apart from the stock line for
              the same company.
            </p>
          ) : null}
          {opts.error && isOption(kind) ? (
            <div className="callout">Couldn't load the option lines.</div>
          ) : optionsWaiting ? (
            <Skeleton h={360} />
          ) : (
            <DataTable<FullRow>
              key={`${kind}-${status}`}
              rows={rows}
              cols={cols}
              rowKey={(r) => `${r[KIND]}|${r[CUSIP]}`}
              initialSort={DEFAULT_SORT[status][0]}
              initialDir={DEFAULT_SORT[status][1]}
              limit={100}
              step={200}
              caption={`${d.name} 13F lines`}
              empty="No lines match these filters."
            />
          )}
        </Card>
        <p className="note">
          Increased or reduced means the share count changed by 1% or more; smaller moves count as unchanged. Value changes also include price moves, so “Est. bought /
          sold” prices only the change in shares at the quarter-end price. A 13F shows US-listed long positions and listed options at quarter end only: no short sales and
          no non-US holdings. Lines for the same security and instrument are added together.
        </p>
      </div>
    </>
  );
}
