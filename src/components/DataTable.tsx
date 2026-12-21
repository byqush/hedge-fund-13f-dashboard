import { memo, startTransition, useMemo, useState, type ReactNode } from 'react';

export interface Col<T> {
  key: string;
  label: ReactNode;
  align?: 'r' | 'c';
  /** Value used for sorting; omit to make the column unsortable. */
  sort?: (row: T) => number | string | null | undefined;
  render: (row: T, index: number) => ReactNode;
  className?: string;
  title?: string;
}

interface Props<T> {
  rows: T[];
  cols: Col<T>[];
  rowKey: (row: T) => string;
  initialSort?: string;
  initialDir?: 'asc' | 'desc';
  limit?: number;
  /** With `limit`: reveal rows `step` at a time instead of all at once (for very long lists). */
  step?: number;
  /** Rows already come in the initial sort order: skip sorting them until another order is picked. */
  presorted?: boolean;
  onRowClick?: (row: T) => void;
  empty?: ReactNode;
  caption?: string;
}

interface RowProps<T> {
  r: T;
  i: number;
  cols: Col<T>[];
  onRowClick?: (row: T) => void;
}

function RowBase<T>({ r, i, cols, onRowClick }: RowProps<T>) {
  return (
    <tr onClick={onRowClick ? () => onRowClick(r) : undefined} style={onRowClick ? { cursor: 'pointer' } : undefined}>
      {cols.map((c) => (
        <td key={c.key} className={`${c.align ?? ''} ${c.className ?? ''}`}>
          {c.render(r, i)}
        </td>
      ))}
    </tr>
  );
}
/** A row re-renders only when its data, position, columns or click handler change ("Show more" on long lists). */
const Row = memo(RowBase) as typeof RowBase;

export function DataTable<T>({ rows, cols, rowKey, initialSort, initialDir = 'desc', limit, step, presorted, onRowClick, empty, caption }: Props<T>) {
  const [sortKey, setSortKey] = useState(initialSort);
  const [dir, setDir] = useState<'asc' | 'desc'>(initialDir);
  const [showAll, setShowAll] = useState(false);
  const [shown, setShown] = useState(limit ?? 0);

  const sorted = useMemo(() => {
    const col = cols.find((c) => c.key === sortKey);
    if (!col?.sort || (presorted && sortKey === initialSort && dir === initialDir)) return rows;
    const get = col.sort;
    const mul = dir === 'asc' ? 1 : -1;
    return [...rows].sort((a, b) => {
      const va = get(a), vb = get(b);
      const na = va === null || va === undefined || (typeof va === 'number' && !Number.isFinite(va));
      const nb = vb === null || vb === undefined || (typeof vb === 'number' && !Number.isFinite(vb));
      if (na && nb) return 0;
      if (na) return 1;
      if (nb) return -1;
      if (typeof va === 'string' && typeof vb === 'string') return va.localeCompare(vb) * mul;
      return ((va as number) - (vb as number)) * mul;
    });
  }, [rows, cols, sortKey, dir, presorted, initialSort, initialDir]);

  const visible = limit && step ? sorted.slice(0, shown) : limit && !showAll ? sorted.slice(0, limit) : sorted;

  // Sorting and paging re-render many rows: as transitions, React renders them in small slices.
  const onSort = (c: Col<T>) => {
    if (!c.sort) return;
    const get = c.sort;
    startTransition(() => {
      if (c.key === sortKey) setDir(dir === 'asc' ? 'desc' : 'asc');
      else {
        setSortKey(c.key);
        const sample = rows.map(get).find((v) => v !== null && v !== undefined);
        setDir(typeof sample === 'string' ? 'asc' : 'desc');
      }
    });
  };
  const page = (n: number) => startTransition(() => setShown(n));

  if (!rows.length) return <div className="muted" style={{ padding: '12px 0' }}>{empty ?? 'Nothing to show.'}</div>;

  return (
    <>
      <div className="table-wrap">
        <table className="data">
          {caption ? <caption className="sr-only">{caption}</caption> : null}
          <thead>
            <tr>
              {cols.map((c) => (
                <th
                  key={c.key}
                  className={`${c.align ?? ''} ${c.sort ? 'sortable' : ''}`}
                  onClick={() => onSort(c)}
                  aria-sort={c.key === sortKey ? (dir === 'asc' ? 'ascending' : 'descending') : undefined}
                  title={c.title}
                  scope="col"
                >
                  {c.label}
                  {c.key === sortKey ? (dir === 'asc' ? ' ↑' : ' ↓') : ''}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visible.map((r, i) => (
              <Row<T> key={rowKey(r)} r={r} i={i} cols={cols} onRowClick={onRowClick} />
            ))}
          </tbody>
        </table>
      </div>
      {limit && step && rows.length > limit ? (
        <div className="row" style={{ marginTop: 10 }}>
          <span className="small muted">
            Showing {visible.length.toLocaleString()} of {rows.length.toLocaleString()}
          </span>
          {visible.length < rows.length ? (
            <button type="button" className="btn btn-sm" onClick={() => page(shown + step)}>
              Show {Math.min(step, rows.length - visible.length).toLocaleString()} more
            </button>
          ) : null}
          {shown > limit ? (
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => page(limit)}>
              Show fewer
            </button>
          ) : null}
        </div>
      ) : limit && rows.length > limit ? (
        <div style={{ marginTop: 10 }}>
          <button type="button" className="btn btn-sm" onClick={() => setShowAll(!showAll)}>
            {showAll ? 'Show fewer' : `Show all ${rows.length}`}
          </button>
        </div>
      ) : null}
    </>
  );
}
