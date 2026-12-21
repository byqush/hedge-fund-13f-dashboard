# 13F Radar — hedge fund 13F dashboard

A static web dashboard that tracks the SEC 13F filings of ~40 well-known hedge funds and superinvestors:

- **Popular funds** — latest holdings, top positions, sector mix, quarter-over-quarter changes (new / added / trimmed / sold out), reported 13F value by quarter.
- **Top performers** — funds ranked by 3-year and 5-year **clone-portfolio** return, or by size (13F value), with S&P 500 and Nasdaq-100 markers and a risk scorecard.
- **What they buy** — consensus across funds: most-owned stocks, **new buys in common**, adds, trims and exits, filterable by fund style.
- **Strategy lab** — compare fund clones and two 13F strategies (*Consensus Top 10*, *Best Ideas*) against the **S&P 500 (SPY)** or **Nasdaq-100 (QQQ)** over 1Y / 3Y / 5Y / max.
- **ETFs** — ~90 popular ETFs ranked by 1M → 5Y total return, volatility, drawdown; compare up to 6 on a growth chart or a live TradingView chart.
- **All ETFs** — every US-listed ETF and ETN (~5,900) in one table: search, filter by leverage (leveraged, inverse, single-stock, by factor), asset class, issuer, exchange and ETF/ETN, sort any column, download CSV. From Nasdaq Trader's symbol directory and Nasdaq's ETF screener (price, day and 1-year price change); issuer, asset class and leverage are read from fund names.
- **Jane Street** — every line of Jane Street's latest 13F against the previous one: new, increased, reduced and sold-out positions with share and value changes, the biggest buys and sells, calls and puts kept apart from shares, with search, sector and size filters, sorting and CSV export.
- Every ticker is a link: it opens a panel with an embedded **TradingView chart** (solo or vs SPY/QQQ), **market cap**, returns, and which tracked funds hold it.
- **Pull latest filings** button re-runs the data pipeline and shows progress until the new data is live.

No backend or database: a Node pipeline (GitHub Actions) writes JSON into `public/data/`, and the Vite + React site reads it. Host it on **Vercel** or **GitHub Pages**.

## How it works

```
GitHub Actions (daily on weekdays + on demand)
  └─ pipeline/run.mjs
       ├─ SEC EDGAR ── 13F-HR filings (≈5.75 years per fund, cached in data-cache/filings)
       ├─ OpenFIGI ─── CUSIP → ticker (cached in data-cache/cusip-map.json)
       ├─ Yahoo Finance (Stooq fallback) ── monthly total-return prices (actions/cache)
       ├─ Nasdaq screener / SEC XBRL ── market caps, sectors
       ├─ Nasdaq Trader symbol directory + Nasdaq ETF screener ── every US-listed ETF (all-etfs.json)
       └─ writes public/data/*.json  → commit → Vercel / Pages redeploys
Browser: Vite + React + Recharts, TradingView widgets for live charts
```

## Deploy

1. Push this repo to GitHub (`main` branch). The **Refresh 13F data** workflow starts automatically; the first run downloads ~5 years of filings and takes roughly 15–40 minutes. Later runs only fetch what's new.
2. Pick a host:

**Vercel (recommended)** — Import the repo at vercel.com/new (framework: Vite, detected automatically). Every data commit redeploys the site. To make the refresh button one-click for everyone, add an environment variable:
   - `GH_DISPATCH_TOKEN` = a [fine-grained token](https://github.com/settings/personal-access-tokens/new) with access to **this repo only** and **Actions: Read and write**.

**GitHub Pages** — Settings → Pages → Source: **GitHub Actions**. The *Deploy to GitHub Pages* workflow builds and publishes after every push and every data refresh. (Pages on the free plan needs a public repo.) On Pages there is no server, so the refresh button either opens the workflow page (press *Run workflow*) or, if you paste a fine-grained token into its dialog, dispatches the run straight from your browser (the token is kept only in that browser's local storage).

### Optional settings (repo → Settings → Secrets and variables → Actions)

| Name | Type | Why |
|---|---|---|
| `SEC_USER_AGENT` | Variable | SEC asks automated clients to identify themselves, e.g. `Jane Doe jane@example.com`. Recommended. |
| `OPENFIGI_API_KEY` | Secret | Free key from openfigi.com — makes the first CUSIP→ticker mapping ~10× faster. |

## Local development

```bash
npm install
npm run pipeline      # pulls real data into public/data (needs internet; ~15–40 min the first time)
npm run dev           # http://localhost:5173
npm test              # pipeline unit tests
npm run build         # production build in dist/
```

`node pipeline/run.mjs --funds=berkshire,pershing-square` limits a run to a few funds; `--skip-prices` reuses cached prices.

## Customize

- **Funds**: `config/funds.json` — add `{ "id", "name", "manager", "cik", "category" }`. Find a CIK with [EDGAR company search](https://www.sec.gov/edgar/search/). Categories: `value`, `growth`, `activist`, `macro`, `quant` (quant funds are excluded from consensus by default because they hold thousands of names).
- **ETFs**: `config/etfs.json` — ticker, name, category, expense ratio.
- **Line-by-line view**: add `"fullFiling": true` to a fund in `config/funds.json` to also build `public/data/full/<id>.json` (shares and principal amounts) and `<id>-options.json` (calls and puts, loaded only when opened). It shows at `#/filing/<id>` and is linked from the fund's page; Jane Street has its own tab. Tickers for every line are looked up a few thousand per run, biggest first; an `OPENFIGI_API_KEY` does them all in one run.
- Pushing changes to `config/` or `pipeline/` triggers a data refresh.

## Methodology and caveats

- 13F filings only show **long US-listed equities and options** as of quarter end, filed up to **45 days later**. No shorts, cash, bonds or non-US holdings.
- **Clone portfolio** = a fund's top 25 long positions at reported weights, bought at the month-end after each filing date and held until the next one. It shows what a follower could have earned — it is *not* the fund's actual return.
- Positions without price history (e.g. delisted companies) are skipped and the rest re-weighted; the *coverage* column shows how much weight was priced. This can flatter results slightly (survivorship).
- *Consensus Top 10*: the 10 stocks held by the most conviction funds (value/growth/activist/macro), equal weight, rebalanced each 13F deadline. *Best Ideas*: each fund's largest position, equal weight.
- Changes compare each fund's latest 13F with its previous one; share moves under 1% count as unchanged. Confidential "new holdings" amendments are merged; restatements replace the original.
- Values before 2023 were reported in $ thousands and are converted to dollars.
- Market data may be delayed or incomplete. For research only — not investment advice.

## Project layout

```
config/            funds.json, etfs.json
pipeline/          run.mjs + lib/ (sec, cusip, prices, market, analytics, backtest) + tests
data-cache/        committed filing + CUSIP caches (prices cached via actions/cache)
public/data/       JSON consumed by the site (written by the pipeline)
src/               React app (views/, components/, lib/)
api/refresh.js     Vercel function behind the refresh button
.github/workflows/ refresh-data.yml, deploy-pages.yml
```
