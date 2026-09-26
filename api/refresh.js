// Vercel serverless function behind the "Pull latest filings" button.
// POST: dispatches the GitHub Actions data pipeline. GET: latest run status.
// Env: GH_DISPATCH_TOKEN (fine-grained token: this repo, Actions read & write)
//      GH_REPO (optional, "owner/repo" — defaults to the repo Vercel deploys from)
//      GH_BRANCH (optional, default "main")
const WORKFLOW = 'refresh-data.yml';
const COOLDOWN_MS = 10 * 60 * 1000;

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const token = process.env.GH_DISPATCH_TOKEN;
  const { VERCEL_GIT_REPO_OWNER: owner, VERCEL_GIT_REPO_SLUG: slug } = process.env;
  const repo = process.env.GH_REPO || (owner && slug ? `${owner}/${slug}` : null);
  const branch = process.env.GH_BRANCH || 'main';
  if (!token || !repo) {
    return res.status(501).json({ error: 'not_configured', message: 'Set GH_DISPATCH_TOKEN in the Vercel project settings to enable one-click refresh.' });
  }

  const gh = (path, init = {}) =>
    fetch(`https://api.github.com/repos/${repo}${path}`, {
      ...init,
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': '13f-radar',
        ...(init.headers || {}),
      },
    });

  async function latestRun() {
    const r = await gh(`/actions/workflows/${WORKFLOW}/runs?per_page=1`);
    if (!r.ok) return null;
    const run = (await r.json()).workflow_runs?.[0];
    return run ? { status: run.status, conclusion: run.conclusion, html_url: run.html_url, created_at: run.created_at } : null;
  }

  try {
    if (req.method === 'GET') return res.status(200).json({ run: await latestRun() });
    if (req.method !== 'POST') return res.status(405).json({ error: 'method_not_allowed' });

    const run = await latestRun();
    if (run && run.status !== 'completed') return res.status(200).json({ ok: true, alreadyRunning: true, run });
    if (run && Date.now() - Date.parse(run.created_at) < COOLDOWN_MS) {
      return res.status(429).json({ error: 'cooldown', message: 'Data was refreshed in the last 10 minutes — try again shortly.', run });
    }
    const r = await gh(`/actions/workflows/${WORKFLOW}/dispatches`, { method: 'POST', body: JSON.stringify({ ref: branch }) });
    if (r.status !== 204) {
      return res.status(502).json({ error: 'dispatch_failed', message: `GitHub refused the dispatch (HTTP ${r.status}). Check the token's repository access and Actions permission.` });
    }
    return res.status(202).json({ ok: true });
  } catch (err) {
    return res.status(500).json({ error: 'server_error', message: String(err?.message || err) });
  }
}
