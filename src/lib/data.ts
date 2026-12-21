import { useEffect, useState } from 'react';
import type { AllEtfs, Consensus, Etfs, FundDetail, FundSummary, Meta, Performance, Security } from './types';

const cache = new Map<string, Promise<unknown>>();

export class MissingDataError extends Error {}

async function getJson<T>(path: string): Promise<T> {
  const res = await fetch(`./data/${path}`, { cache: 'no-cache' });
  if (res.status === 404) throw new MissingDataError(path);
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
  const type = res.headers.get('content-type') || '';
  // Dev servers and SPA hosts answer unknown paths with index.html.
  if (type.includes('text/html')) throw new MissingDataError(path);
  return res.json() as Promise<T>;
}

export function load<T>(path: string): Promise<T> {
  if (!cache.has(path)) {
    const p = getJson<T>(path);
    p.catch(() => cache.delete(path));
    cache.set(path, p);
  }
  return cache.get(path) as Promise<T>;
}

export interface Loadable<T> {
  data: T | null;
  error: Error | null;
  loading: boolean;
}

export function useJson<T>(path: string | null): Loadable<T> {
  const [state, setState] = useState<Loadable<T>>({ data: null, error: null, loading: !!path });
  useEffect(() => {
    if (!path) return;
    let alive = true;
    setState((s) => ({ data: s.data, error: null, loading: true }));
    load<T>(path).then(
      (data) => alive && setState({ data, error: null, loading: false }),
      (error: Error) => alive && setState({ data: null, error, loading: false }),
    );
    return () => {
      alive = false;
    };
  }, [path]);
  return state;
}

export const useMeta = () => useJson<Meta>('meta.json');
export const useFunds = () => useJson<FundSummary[]>('funds.json');
export const usePerformance = () => useJson<Performance>('performance.json');
export const useSecurities = () => useJson<Record<string, Security>>('securities.json');
export const useConsensus = () => useJson<Consensus>('consensus.json');
export const useEtfs = () => useJson<Etfs>('etfs.json');
/** Every US-listed ETF (~0.5 MB): loaded only by the All ETFs tab, and by the stock panel for tickers it doesn't know. */
export const useAllEtfs = (load = true) => useJson<AllEtfs>(load ? 'all-etfs.json' : null);
export const useFundDetail = (id: string | null) => useJson<FundDetail>(id ? `funds/${id}.json` : null);

/** Re-read meta.json bypassing the in-memory cache (used after a refresh run). */
export async function fetchFreshMeta(): Promise<Meta | null> {
  try {
    const res = await fetch(`./data/meta.json?ts=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok || (res.headers.get('content-type') || '').includes('text/html')) return null;
    return (await res.json()) as Meta;
  } catch {
    return null;
  }
}
