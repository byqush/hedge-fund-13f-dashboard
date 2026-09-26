import type { ReactNode } from 'react';

export interface BarItem {
  key: string;
  label: ReactNode;
  value: number | null;
  display: string;
  title?: string;
  onClick?: () => void;
  color?: string;
}

export interface BarRef {
  label: string;
  value: number;
  color: string;
}

/**
 * Ranked horizontal bars in plain HTML (crisp labels, easy tap targets on mobile).
 * One series colour; optional reference markers (e.g. S&P 500 / Nasdaq-100) carry their own legend.
 */
export function BarList({ items, refs = [], color = 'var(--s1)', refLegendFmt }: { items: BarItem[]; refs?: BarRef[]; color?: string; refLegendFmt?: (v: number) => string }) {
  const vals = [...items.map((i) => i.value ?? 0), ...refs.map((r) => r.value)];
  const min = Math.min(0, ...vals);
  const max = Math.max(0, ...vals);
  const span = max - min || 1;
  const x = (v: number) => ((v - min) / span) * 100;
  const zero = x(0);

  return (
    <div>
      {refs.length ? (
        <div className="legend" style={{ marginBottom: 6 }}>
          <span className="it"><span className="key" style={{ background: color, height: 8, width: 12, borderRadius: 2 }} />Fund</span>
          {refs.map((r) => (
            <span className="it" key={r.label}>
              <span style={{ width: 2, height: 12, background: r.color, borderRadius: 1, display: 'inline-block' }} />
              {r.label} <span className="val">{refLegendFmt ? refLegendFmt(r.value) : r.value}</span>
            </span>
          ))}
        </div>
      ) : null}
      <div className="bars" role="list">
        {items.map((it) => {
          const v = it.value;
          const neg = v !== null && v < 0;
          const left = v === null ? zero : neg ? x(v) : zero;
          const width = v === null ? 0 : Math.abs(x(v) - zero);
          const Tag = it.onClick ? 'button' : 'div';
          return (
            <Tag
              key={it.key}
              role="listitem"
              type={it.onClick ? 'button' : undefined}
              className={`bar-row ${it.onClick ? 'clickable' : ''}`}
              onClick={it.onClick}
              title={it.title}
              aria-label={it.title}
            >
              <span className="lbl">{it.label}</span>
              <span className="bar-track">
                {min < 0 ? <span className="bar-zero" style={{ left: `${zero}%` }} /> : null}
                {v !== null ? (
                  <span className={`bar-fill ${neg ? 'neg' : ''}`} style={{ left: `${left}%`, width: `${Math.max(width, 0.4)}%`, background: it.color || color }} />
                ) : null}
                {refs.map((r) => (
                  <span key={r.label} className="bar-ref" style={{ left: `calc(${x(r.value)}% - 1px)`, background: r.color }} />
                ))}
              </span>
              <span className="val">{it.display}</span>
            </Tag>
          );
        })}
      </div>
    </div>
  );
}
