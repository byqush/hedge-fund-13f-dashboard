import { useRef, useState } from 'react';
import { timeAgo, periodLabel } from '../lib/format';
import { getToken, inferRepo, runRefresh, setToken, WORKFLOW_FILE, type RefreshStatus } from '../lib/refresh';
import type { Meta } from '../lib/types';
import { Icon } from './ui';

const BUSY = new Set(['starting', 'queued', 'running', 'deploying']);

export function RefreshControl({ meta }: { meta: Meta | null }) {
  const [status, setStatus] = useState<RefreshStatus>({ phase: 'idle', message: '' });
  const [dialog, setDialog] = useState(false);
  const [tokenInput, setTokenInput] = useState('');
  const running = useRef(false);
  const repo = inferRepo(meta?.repo);
  const busy = BUSY.has(status.phase);

  const start = async () => {
    if (running.current) return;
    running.current = true;
    await runRefresh(meta?.repo ?? null, meta?.generatedAt ?? null, (s) => {
      setStatus(s);
      if (s.phase === 'setup') setDialog(true);
    });
    running.current = false;
  };

  const saveToken = () => {
    setToken(tokenInput);
    setTokenInput('');
    setDialog(false);
    void start();
  };

  return (
    <>
      <span className="status-pill hide-sm" title={meta ? `Data built ${new Date(meta.generatedAt).toLocaleString()}` : 'No data yet'}>
        <span className={`dot ${busy ? 'busy' : meta ? '' : 'warn'}`} />
        {meta ? `${periodLabel(meta.latestPeriod)} filings · ${timeAgo(meta.generatedAt)}` : 'No data yet'}
      </span>
      <button type="button" className="btn btn-primary" onClick={start} disabled={busy} title="Pull the most recent 13F filings from SEC EDGAR">
        <Icon name="refresh" />
        <span className="hide-sm">{busy ? 'Pulling…' : 'Pull latest filings'}</span>
      </button>

      {status.phase !== 'idle' && status.phase !== 'setup' ? (
        <div className="toast" role="status">
          <span className={`dot ${busy ? 'busy' : status.phase === 'error' ? 'warn' : ''}`} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontWeight: 600 }}>{status.phase === 'ready' ? 'Update complete' : status.phase === 'error' ? 'Refresh failed' : 'Refreshing data'}</div>
            <div className="small ink2">{status.message}</div>
          </div>
          {status.runUrl ? (
            <a className="btn btn-sm" href={status.runUrl} target="_blank" rel="noreferrer">Run</a>
          ) : null}
          {status.phase === 'ready' ? (
            <button className="btn btn-sm btn-primary" onClick={() => location.reload()}>Reload</button>
          ) : null}
          {!busy ? (
            <button className="btn btn-sm btn-icon btn-ghost" aria-label="Dismiss" onClick={() => setStatus({ phase: 'idle', message: '' })}>
              <Icon name="close" size={14} />
            </button>
          ) : null}
        </div>
      ) : null}

      {dialog ? (
        <>
          <div className="scrim top" onClick={() => setDialog(false)} />
          <div className="dialog" role="dialog" aria-modal="true" aria-labelledby="refresh-title">
            <h2 id="refresh-title">Pull the latest 13F filings</h2>
            <p className="ink2" style={{ marginTop: 0 }}>
              Filings are fetched by a GitHub Actions workflow (it also runs automatically every day). {status.message}
            </p>
            {repo ? (
              <>
                <h3 style={{ marginTop: 14 }}>Option 1 — run it on GitHub</h3>
                <ol>
                  <li>Open the workflow page and press <b>Run workflow</b>.</li>
                  <li>The site redeploys with new data in about 5–15 minutes.</li>
                </ol>
                <a className="btn" href={`https://github.com/${repo}/actions/workflows/${WORKFLOW_FILE}`} target="_blank" rel="noreferrer">
                  <Icon name="github" /> Open workflow
                </a>
                <h3 style={{ marginTop: 18 }}>Option 2 — one-click from this browser</h3>
                <ol>
                  <li>
                    Create a <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noreferrer">fine-grained token</a> for <b>{repo}</b> only, with <b>Actions: Read and write</b>.
                  </li>
                  <li>Paste it below. It stays in this browser's local storage and is only sent to api.github.com.</li>
                </ol>
                <div className="row">
                  <input className="input" style={{ flex: 1 }} type="password" autoComplete="off" placeholder="github_pat_…" value={tokenInput} onChange={(e) => setTokenInput(e.target.value)} />
                  <button className="btn btn-primary" disabled={!tokenInput.trim()} onClick={saveToken}>Save & run</button>
                </div>
                {getToken() ? (
                  <button className="btn btn-sm btn-ghost" style={{ marginTop: 8 }} onClick={() => { setToken(null); setStatus({ phase: 'idle', message: '' }); }}>
                    Forget saved token
                  </button>
                ) : null}
                <p className="note">On Vercel you can instead set <code>GH_DISPATCH_TOKEN</code> in the project settings so the button works for everyone without a browser token.</p>
              </>
            ) : (
              <p className="callout">
                Couldn't detect the GitHub repository for this site. Run <code>npm run pipeline</code> locally, or deploy from GitHub so the workflow can set it.
              </p>
            )}
            <div className="row" style={{ justifyContent: 'flex-end', marginTop: 12 }}>
              <button className="btn" onClick={() => setDialog(false)}>Close</button>
            </div>
          </div>
        </>
      ) : null}
    </>
  );
}
