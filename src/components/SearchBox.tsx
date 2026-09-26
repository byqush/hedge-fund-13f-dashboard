import { useMemo, useRef, useState } from 'react';
import { navigate, useApp } from '../lib/app';
import { useEtfs, useFunds, useSecurities } from '../lib/data';
import { niceName } from '../lib/format';
import { Icon } from './ui';

type Hit = { kind: 'stock' | 'fund'; key: string; title: string; sub: string };

export function SearchBox() {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const { data: securities } = useSecurities();
  const { data: funds } = useFunds();
  const { data: etfs } = useEtfs();
  const { openStock } = useApp();
  const inputRef = useRef<HTMLInputElement>(null);

  const hits = useMemo<Hit[]>(() => {
    const s = q.trim().toUpperCase();
    if (!s) return [];
    const out: Hit[] = [];
    for (const f of funds || []) {
      if (f.name.toUpperCase().includes(s) || f.manager.toUpperCase().includes(s)) out.push({ kind: 'fund', key: f.id, title: f.name, sub: f.manager });
    }
    const seen = new Set<string>();
    const stocks: (Hit & { score: number })[] = [];
    const add = (t: string, n: string | null) => {
      if (seen.has(t)) return;
      const name = (n || '').toUpperCase();
      const score = t === s ? 0 : t.startsWith(s) ? 1 : name.startsWith(s) ? 2 : name.includes(s) ? 3 : -1;
      if (score < 0) return;
      seen.add(t);
      stocks.push({ kind: 'stock', key: t, title: t, sub: niceName(n), score });
    };
    for (const [t, sec] of Object.entries(securities || {})) add(t, sec.n);
    for (const e of etfs?.rows || []) add(e.t, e.n);
    stocks.sort((a, b) => a.score - b.score || a.key.length - b.key.length);
    // Any symbol typed exactly can still be charted even if we don't track it.
    if (/^[A-Z.]{1,6}$/.test(s) && !seen.has(s)) stocks.push({ kind: 'stock', key: s, title: s, sub: 'Open chart', score: 9 });
    return [...stocks.slice(0, 8), ...out.slice(0, 4)];
  }, [q, securities, funds, etfs]);

  const choose = (h: Hit) => {
    setQ('');
    setOpen(false);
    inputRef.current?.blur();
    if (h.kind === 'fund') navigate(['fund', h.key]);
    else openStock(h.key);
  };

  return (
    <div className="search">
      <Icon name="search" />
      <input
        ref={inputRef}
        className="input"
        placeholder="Ticker or fund"
        aria-label="Search tickers and funds"
        value={q}
        onChange={(e) => { setQ(e.target.value); setOpen(true); setActive(0); }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(a + 1, hits.length - 1)); }
          if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
          if (e.key === 'Enter' && hits[active]) choose(hits[active]);
          if (e.key === 'Escape') { setOpen(false); inputRef.current?.blur(); }
        }}
      />
      {open && hits.length ? (
        <div className="search-pop" role="listbox">
          {hits.map((h, i) => (
            <button key={`${h.kind}:${h.key}`} type="button" role="option" aria-selected={i === active} data-active={i === active} onMouseDown={(e) => e.preventDefault()} onClick={() => choose(h)}>
              <b style={{ minWidth: 56 }}>{h.kind === 'fund' ? 'Fund' : h.title}</b>
              <span className="ink2 small" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {h.kind === 'fund' ? `${h.title} · ${h.sub}` : h.sub}
              </span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
