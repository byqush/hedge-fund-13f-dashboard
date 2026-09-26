// "Pull latest filings": trigger the GitHub Actions data pipeline and follow it until new data is live.
//  1. Vercel deployments: POST ./api/refresh (server holds the GitHub token).
//  2. Otherwise: a fine-grained token saved in this browser dispatches the workflow directly.
//  3. Otherwise: ask the user to connect a token or run the workflow on GitHub.
import { fetchFreshMeta } from './data';
import { storage } from './app';

export const WORKFLOW_FILE = 'refresh-data.yml';
const TOKEN_KEY = 'gh-dispatch-token';

export type Phase = 'idle' | 'starting' | 'queued' | 'running' | 'deploying' | 'ready' | 'setup' | 'error';
export interface RefreshStatus {
  phase: Phase;
  message: string;
  runUrl?: string;
}

export function inferRepo(metaRepo: string | null | undefined): string | null {
  if (metaRepo) return metaRepo;
  const { hostname, pathname } = window.location;
  const m = /^([^.]+)\.github\.io$/i.exec(hostname);
  if (m) {
    const first = pathname.split('/').filter(Boolean)[0];
    return first ? `${m[1]}/${first}` : `${m[1]}/${m[1]}.github.io`;
  }
  return null;
}

export const getToken = () => storage.get(TOKEN_KEY);
export const setToken = (t: string | null) => storage.set(TOKEN_KEY, t && t.trim() ? t.trim() : null);

const gh = (repo: string, path: string, init: RequestInit = {}, token?: string | null) =>
  fetch(`https://api.github.com/repos/${repo}${path}`, {
    ...init,
    headers: {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(init.headers || {}),
    },
  });

type Mode = { kind: 'server' } | { kind: 'token'; repo: string; token: string };

async function tryServer(): Promise<{ since: number | null } | 'unconfigured' | 'absent' | { error: string }> {
  try {
    const res = await fetch('./api/refresh', { method: 'POST' });
    const type = res.headers.get('content-type') || '';
    if (!type.includes('application/json')) return 'absent'; // static host
    const body = await res.json();
    if (res.ok) return { since: body?.alreadyRunning && body.run?.created_at ? Date.parse(body.run.created_at) : null };
    if (res.status === 501) return 'unconfigured';
    return { error: body?.message || `HTTP ${res.status}` };
  } catch {
    return 'absent';
  }
}

interface RunInfo { status: string; conclusion: string | null; html_url: string; created_at: string }

async function latestRun(mode: Mode, repo: string | null): Promise<RunInfo | null> {
  if (mode.kind === 'server') {
    const res = await fetch('./api/refresh');
    if (!res.ok) return null;
    return (await res.json()).run ?? null;
  }
  const res = await gh(repo!, `/actions/workflows/${WORKFLOW_FILE}/runs?per_page=1`, {}, mode.token);
  if (!res.ok) return null;
  return (await res.json()).workflow_runs?.[0] ?? null;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Runs the whole refresh flow, reporting progress through `onStatus`.
 * Resolves when new data is live, or when user setup is needed.
 */
export async function runRefresh(metaRepo: string | null, currentGeneratedAt: string | null, onStatus: (s: RefreshStatus) => void) {
  const repo = inferRepo(metaRepo);
  onStatus({ phase: 'starting', message: 'Starting the data pipeline…' });

  let mode: Mode | null = null;
  let startedAt = Date.now() - 15000;
  const server = await tryServer();
  if (typeof server === 'object' && 'since' in server) {
    mode = { kind: 'server' };
    if (server.since) startedAt = server.since - 1000;
  } else if (typeof server === 'object') {
    onStatus({ phase: 'error', message: server.error });
    return;
  } else {
    const token = getToken();
    if (token && repo) {
      const res = await gh(repo, `/actions/workflows/${WORKFLOW_FILE}/dispatches`, { method: 'POST', body: JSON.stringify({ ref: 'main' }) }, token);
      if (res.status === 204) mode = { kind: 'token', repo, token };
      else {
        const msg = res.status === 401 || res.status === 403 || res.status === 404
          ? 'GitHub rejected the saved token. It needs "Actions: Read and write" on this repository.'
          : `GitHub returned HTTP ${res.status}.`;
        onStatus({ phase: 'setup', message: msg });
        return;
      }
    }
  }
  if (!mode) {
    onStatus({ phase: 'setup', message: repo ? 'Connect this browser or run the workflow on GitHub.' : 'Run `npm run pipeline` locally to refresh data.' });
    return;
  }

  let seen: RunInfo | null = null;
  for (let i = 0; i < 180; i++) {
    await sleep(i === 0 ? 4000 : 10000);
    const run = await latestRun(mode, repo).catch(() => null);
    if (!run || Date.parse(run.created_at) < startedAt) {
      onStatus({ phase: 'queued', message: 'Waiting for GitHub to pick up the run…' });
      continue;
    }
    seen = run;
    if (run.status !== 'completed') {
      onStatus({ phase: run.status === 'queued' ? 'queued' : 'running', message: 'Pulling filings from SEC EDGAR, mapping tickers, pricing…', runUrl: run.html_url });
      continue;
    }
    if (run.conclusion !== 'success') {
      onStatus({ phase: 'error', message: `The pipeline run finished with “${run.conclusion}”. Open the run for logs.`, runUrl: run.html_url });
      return;
    }
    break;
  }
  if (!seen) {
    onStatus({ phase: 'error', message: 'Timed out waiting for the workflow run.' });
    return;
  }

  // Data is committed; wait for the host to redeploy with the new meta.json.
  onStatus({ phase: 'deploying', message: 'Pipeline done. Waiting for the site to redeploy…', runUrl: seen.html_url });
  for (let i = 0; i < 60; i++) {
    const meta = await fetchFreshMeta();
    if (meta && meta.generatedAt !== currentGeneratedAt) {
      onStatus({ phase: 'ready', message: 'Fresh data is live.', runUrl: seen.html_url });
      return;
    }
    await sleep(10000);
  }
  onStatus({ phase: 'ready', message: 'Pipeline finished — reload in a minute if the numbers look unchanged.', runUrl: seen.html_url });
}
