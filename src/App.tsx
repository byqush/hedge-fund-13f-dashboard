import { useCallback, useMemo } from 'react';
import { AppContext, navigate, setQuery, useRoute, useTheme } from './lib/app';
import { MissingDataError, useFunds, useMeta } from './lib/data';
import { dateLabel } from './lib/format';
import type { WindowKey } from './lib/metrics';
import { RefreshControl } from './components/RefreshControl';
import { SearchBox } from './components/SearchBox';
import { StockDrawer } from './components/StockDrawer';
import { Icon, Skeleton } from './components/ui';
import { FundsView } from './views/FundsView';
import { FundDetailView } from './views/FundDetailView';
import { PerformersView, type RankBy } from './views/PerformersView';
import { ConsensusView, type ConsensusMode } from './views/ConsensusView';
import { StrategyLab } from './views/StrategyLab';
import { EtfView } from './views/EtfView';
import { AllEtfsView } from './views/AllEtfsView';
import { FullFilingView } from './views/FullFilingView';

const TABS = [
  { key: 'funds', label: 'Popular funds', path: ['funds'] },
  { key: 'top', label: 'Top performers', path: ['top', '3y'] },
  { key: 'consensus', label: 'What they buy', path: ['consensus', 'new'] },
  { key: 'filing', label: 'Jane Street', path: ['filing', 'jane-street'] },
  { key: 'lab', label: 'Strategy lab', path: ['lab'] },
  { key: 'etfs', label: 'ETFs', path: ['etfs'] },
  { key: 'all-etfs', label: 'All ETFs', path: ['all-etfs'] },
];

export default function App() {
  const route = useRoute();
  const [theme, toggleTheme] = useTheme();
  const meta = useMeta();
  const funds = useFunds();
  const section = route.path[0] || 'funds';
  const stock = route.query.get('stock');

  const openStock = useCallback((t: string) => setQuery({ stock: t }), []);
  const closeStock = useCallback(() => setQuery({ stock: null }), []);
  const actions = useMemo(() => ({ openStock }), [openStock]);

  const activeTab = section === 'fund' ? 'funds' : section;
  const noData = meta.error instanceof MissingDataError;

  let body: React.ReactNode;
  if (section === 'etfs') body = <EtfView />;
  else if (section === 'all-etfs') body = <AllEtfsView />;
  else if (meta.loading || funds.loading) body = <div style={{ marginTop: 24 }} className="stack"><Skeleton h={48} /><Skeleton h={360} /></div>;
  else if (noData || !meta.data || !funds.data) body = <NoData error={meta.error || funds.error} />;
  else {
    const f = funds.data;
    if (section === 'fund') {
      const fund = f.find((x) => x.id === route.path[1]);
      body = fund ? <FundDetailView key={fund.id} fund={fund} /> : <NotFound />;
    } else if (section === 'filing') {
      const id = route.path[1] || 'jane-street';
      body = <FullFilingView key={id} id={id} fund={f.find((x) => x.id === id)} />;
    } else if (section === 'top') body = <PerformersView funds={f} by={(['3y', '5y', 'size'].includes(route.path[1]) ? route.path[1] : '3y') as RankBy} />;
    else if (section === 'consensus')
      body = <ConsensusView funds={f} mode={(['owned', 'new', 'adding', 'trimming', 'sold'].includes(route.path[1]) ? route.path[1] : 'new') as ConsensusMode} />;
    else if (section === 'lab')
      body = (
        <StrategyLab
          funds={f}
          initialKeys={(route.query.get('s') || '').split(',').filter(Boolean)}
          initialWindow={(['1y', '3y', '5y', 'max'].includes(route.query.get('w') || '') ? route.query.get('w') : '3y') as WindowKey}
          initialBench={route.query.get('b') === 'QQQ' ? 'QQQ' : 'SPY'}
        />
      );
    else body = <FundsView funds={f} meta={meta.data} />;
  }

  return (
    <AppContext.Provider value={actions}>
      <header className="topbar">
        <div className="topbar-inner">
          <div className="brandrow">
            <a className="brand" href="#/funds">
              <img src="./favicon.svg" width={26} height={26} alt="" />
              13F Radar <small>hedge fund filings tracker</small>
            </a>
            <div className="spacer" />
            <SearchBox />
            <RefreshControl meta={meta.data} />
            <button className="btn btn-icon btn-ghost" onClick={toggleTheme} aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}>
              <Icon name={theme === 'dark' ? 'sun' : 'moon'} />
            </button>
          </div>
          <nav className="tabs" aria-label="Sections">
            {TABS.map((t) => (
              <a key={t.key} className="tab" href={`#/${t.path.join('/')}`} aria-current={activeTab === t.key ? 'page' : undefined}>
                {t.label}
              </a>
            ))}
          </nav>
        </div>
      </header>
      <main className="shell">{body}</main>
      <footer className="shell" style={{ paddingBottom: 32 }}>
        <p className="note">
          Data: SEC EDGAR 13F-HR filings (long US-listed equity positions only; filed up to 45 days after quarter end), OpenFIGI for tickers, Yahoo Finance / Stooq for
          prices, Nasdaq for market caps, TradingView for charts. {meta.data ? `Built ${dateLabel(meta.data.generatedAt)}.` : ''} For research only — not investment advice.
        </p>
      </footer>
      {stock ? <StockDrawer key={stock} ticker={stock} onClose={closeStock} /> : null}
    </AppContext.Provider>
  );
}

function NoData({ error }: { error: Error | null }) {
  const missing = !error || error instanceof MissingDataError;
  return (
    <div className="card empty" style={{ marginTop: 24 }}>
      <h2>{missing ? 'No data yet' : 'Could not load data'}</h2>
      {missing ? (
        <>
          <p>
            The data pipeline hasn't produced its first snapshot. It runs on GitHub Actions right after the first push and then every weekday — the first full run takes
            roughly 15–40 minutes (it downloads ~5 years of 13F filings).
          </p>
          <p>
            Use <b>Pull latest filings</b> above to start it now, or run <code>npm run pipeline</code> locally.
          </p>
        </>
      ) : (
        <p>{error.message}</p>
      )}
      <p style={{ marginTop: 16 }}>
        <button className="btn" onClick={() => navigate(['etfs'])}>Try the ETF tab</button>
      </p>
    </div>
  );
}

function NotFound() {
  return (
    <div className="card empty" style={{ marginTop: 24 }}>
      <h2>Fund not found</h2>
      <p>
        It may have been removed from <code>config/funds.json</code>. <a href="#/funds">Back to all funds</a>
      </p>
    </div>
  );
}
