import type { ReactNode } from 'react';
import { useApp } from '../lib/app';
import { isNum, pct, signedPct, toneOf } from '../lib/format';
import type { ChangeCode } from '../lib/types';

// ---------- icons ----------
const paths: Record<string, string> = {
  refresh: 'M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7',
  search: 'M11 18a7 7 0 1 1 0-14 7 7 0 0 1 0 14Zm9 3-4.3-4.3',
  sun: 'M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10ZM12 1v2M12 21v2M4.2 4.2l1.4 1.4M18.4 18.4l1.4 1.4M1 12h2M21 12h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4',
  moon: 'M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z',
  close: 'M18 6 6 18M6 6l12 12',
  back: 'M15 18l-6-6 6-6',
  external: 'M14 4h6v6M20 4l-9 9M19 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5',
  chart: 'M3 3v18h18M7 15l4-4 3 3 6-6',
  check: 'M20 6 9 17l-5-5',
  github: 'M9 19c-4.3 1.4-4.3-2.5-6-3m12 5v-3.5c0-1 .1-1.4-.5-2 2.8-.3 5.5-1.4 5.5-6a4.6 4.6 0 0 0-1.3-3.2 4.2 4.2 0 0 0-.1-3.2s-1.1-.3-3.5 1.3a12.3 12.3 0 0 0-6.2 0C6.5 2.8 5.4 3.1 5.4 3.1a4.2 4.2 0 0 0-.1 3.2A4.6 4.6 0 0 0 4 9.5c0 4.6 2.7 5.7 5.5 6-.6.6-.6 1.2-.5 2V21',
};
export function Icon({ name, size = 16 }: { name: keyof typeof paths | string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={paths[name]} />
    </svg>
  );
}

// ---------- ticker link: opens the stock drawer with the TradingView chart ----------
export function StockLink({ t, label }: { t: string | null | undefined; label?: string }) {
  const { openStock } = useApp();
  if (!t) return <span className="ticker plain">{label ?? '—'}</span>;
  return (
    <button type="button" className="ticker" onClick={(e) => { e.stopPropagation(); openStock(t); }} title={`Open ${t} chart`}>
      {label ?? t}
    </button>
  );
}

// ---------- position change badge ----------
export function ChangeBadge({ chg, chgPct }: { chg: ChangeCode; chgPct?: number | null }) {
  if (chg === 'N') return <span className="badge badge-new">NEW</span>;
  if (chg === 'S') return <span className="badge badge-down">SOLD</span>;
  if (chg === 'A') return <span className="badge badge-up">▲ {pct(chgPct ?? null, 0)}</span>;
  if (chg === 'T') return <span className="badge badge-down">▼ {pct(Math.abs(chgPct ?? 0), 0)}</span>;
  if (chg === '=') return <span className="badge badge-flat">—</span>;
  return null;
}

export function Ret({ v, digits = 1, signed = true }: { v: number | null | undefined; digits?: number; signed?: boolean }) {
  if (!isNum(v)) return <span className="muted">—</span>;
  return <span className={toneOf(v)}>{signed ? signedPct(v, digits) : pct(v, digits)}</span>;
}

// ---------- segmented control ----------
export function Seg<T extends string>({ value, options, onChange, label }: { value: T; options: { key: T; label: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div className="seg" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.key} type="button" aria-pressed={o.key === value} onClick={() => onChange(o.key)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Tile({ k, v, d }: { k: string; v: ReactNode; d?: ReactNode }) {
  return (
    <div className="tile">
      <div className="k">{k}</div>
      <div className="v">{v}</div>
      {d ? <div className="d">{d}</div> : null}
    </div>
  );
}

export function Skeleton({ h = 120 }: { h?: number }) {
  return <div className="skeleton" style={{ height: h }} />;
}

export function Card({ title, sub, right, children, className = '' }: { title?: ReactNode; sub?: ReactNode; right?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`card ${className}`}>
      {(title || right) && (
        <div className="card-head">
          <div>
            {title ? <h2>{title}</h2> : null}
            {sub ? <p>{sub}</p> : null}
          </div>
          {right}
        </div>
      )}
      {children}
    </section>
  );
}
