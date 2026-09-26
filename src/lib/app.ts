import { createContext, useCallback, useContext, useEffect, useState } from 'react';

// ---------- safe storage (per-viewer conveniences only) ----------
export const storage = {
  get(key: string): string | null {
    try { return window.localStorage.getItem(key); } catch { return null; }
  },
  set(key: string, value: string | null) {
    try {
      if (value === null) window.localStorage.removeItem(key);
      else window.localStorage.setItem(key, value);
    } catch { /* private mode */ }
  },
};

// ---------- hash router: #/path/segments?query ----------
export interface Route {
  path: string[];
  query: URLSearchParams;
}

function parseHash(): Route {
  const raw = window.location.hash.replace(/^#\/?/, '');
  const [p, q = ''] = raw.split('?');
  return { path: p.split('/').filter(Boolean).map(decodeURIComponent), query: new URLSearchParams(q) };
}

export function buildHash(path: string[], query?: Record<string, string | null | undefined> | URLSearchParams) {
  const qs = new URLSearchParams();
  if (query instanceof URLSearchParams) query.forEach((v, k) => qs.set(k, v));
  else if (query) for (const [k, v] of Object.entries(query)) if (v) qs.set(k, v);
  const s = qs.toString();
  return `#/${path.map(encodeURIComponent).join('/')}${s ? `?${s}` : ''}`;
}

export function useRoute(): Route {
  const [route, setRoute] = useState(parseHash);
  useEffect(() => {
    const on = () => setRoute(parseHash());
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return route;
}

export function navigate(path: string[], query?: Record<string, string | null | undefined> | URLSearchParams, { replace = false } = {}) {
  const h = buildHash(path, query);
  if (replace) history.replaceState(null, '', h);
  else history.pushState(null, '', h);
  window.dispatchEvent(new HashChangeEvent('hashchange'));
}

/** Update query params on the current route without adding history entries. */
export function setQuery(patch: Record<string, string | null>) {
  const { path, query } = parseHash();
  for (const [k, v] of Object.entries(patch)) {
    if (v === null || v === '') query.delete(k);
    else query.set(k, v);
  }
  navigate(path, query, { replace: true });
}

// ---------- theme ----------
export type Theme = 'light' | 'dark';
const media = () => window.matchMedia('(prefers-color-scheme: dark)');

function resolvedTheme(): Theme {
  const t = document.documentElement.dataset.theme;
  if (t === 'light' || t === 'dark') return t;
  return media().matches ? 'dark' : 'light';
}

export function useTheme(): [Theme, () => void] {
  const [theme, setTheme] = useState<Theme>(resolvedTheme);
  useEffect(() => {
    const on = () => setTheme(resolvedTheme());
    const m = media();
    m.addEventListener('change', on);
    window.addEventListener('themechange', on);
    return () => {
      m.removeEventListener('change', on);
      window.removeEventListener('themechange', on);
    };
  }, []);
  const toggle = useCallback(() => {
    const next: Theme = resolvedTheme() === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    storage.set('theme', next);
    window.dispatchEvent(new Event('themechange'));
  }, []);
  return [theme, toggle];
}

/** Series + chart chrome colors resolved from CSS custom properties for the current theme. */
export interface ChartColors {
  series: string[];
  grid: string;
  axis: string;
  muted: string;
  ink: string;
  ink2: string;
  surface: string;
  accent: string;
  up: string;
  down: string;
}

export function readChartColors(): ChartColors {
  const cs = getComputedStyle(document.documentElement);
  const v = (n: string) => cs.getPropertyValue(n).trim();
  return {
    series: [1, 2, 3, 4, 5, 6, 7, 8].map((i) => v(`--s${i}`)),
    grid: v('--grid'),
    axis: v('--axis'),
    muted: v('--muted'),
    ink: v('--ink'),
    ink2: v('--ink-2'),
    surface: v('--surface'),
    accent: v('--accent'),
    up: v('--up'),
    down: v('--down'),
  };
}

export function useChartColors(): ChartColors {
  const [theme] = useTheme();
  const [colors, setColors] = useState(readChartColors);
  useEffect(() => setColors(readChartColors()), [theme]);
  return colors;
}

// ---------- app-wide actions ----------
export interface AppActions {
  openStock: (ticker: string) => void;
}
export const AppContext = createContext<AppActions>({ openStock: () => {} });
export const useApp = () => useContext(AppContext);
