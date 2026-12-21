import { memo, useEffect, useRef } from 'react';
import { useTheme } from '../lib/app';

interface Props {
  symbol: string;
  compare?: string[];
  interval?: 'D' | 'W' | 'M';
  range?: '1M' | '3M' | '12M' | '60M' | 'ALL' | 'YTD';
  height?: number | string;
}

/** Mounts a TradingView embed script (with its JSON config) into `host`; returns the cleanup. */
function mountWidget(host: HTMLDivElement, script: string, config: object) {
  host.innerHTML = '';
  const widget = document.createElement('div');
  widget.className = 'tradingview-widget-container__widget';
  widget.style.height = '100%';
  widget.style.width = '100%';
  host.appendChild(widget);
  const el = document.createElement('script');
  el.src = `https://s3.tradingview.com/external-embedding/${script}`;
  el.type = 'text/javascript';
  el.async = true;
  el.innerHTML = JSON.stringify(config);
  host.appendChild(el);
  return () => {
    host.innerHTML = '';
  };
}

/** TradingView Advanced Chart widget (free embed). Re-mounts when the symbol, comparisons or theme change. */
function TradingViewChartBase({ symbol, compare = [], interval = 'D', range = '12M', height = '100%' }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [theme] = useTheme();
  const compareKey = compare.join(',');

  useEffect(() => {
    if (!ref.current) return;
    return mountWidget(ref.current, 'embed-widget-advanced-chart.js', {
      autosize: true,
      symbol,
      interval,
      range,
      timezone: 'America/New_York',
      theme,
      style: compare.length ? '2' : '1',
      locale: 'en',
      allow_symbol_change: true,
      hide_volume: !!compare.length,
      calendar: false,
      withdateranges: true,
      save_image: false,
      compareSymbols: compare.map((s) => ({ symbol: s, position: 'SameScale' })),
      support_host: 'https://www.tradingview.com',
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symbol, compareKey, interval, range, theme]);

  return <div className="tradingview-widget-container" ref={ref} style={{ height, width: '100%' }} />;
}

export const TradingViewChart = memo(TradingViewChartBase);

/**
 * TradingView Company Profile widget: sector, industry and a short description of the business.
 * Companies only (funds show "Invalid Symbol"). Its transparent mode ignores the dark theme, so it keeps its own background.
 */
function TradingViewProfileBase({ symbol, height = 320 }: { symbol: string; height?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [theme] = useTheme();

  useEffect(() => {
    if (!ref.current) return;
    return mountWidget(ref.current, 'embed-widget-symbol-profile.js', {
      width: '100%',
      height: '100%',
      isTransparent: false,
      colorTheme: theme,
      symbol,
      locale: 'en',
    });
  }, [symbol, theme]);

  // The embed script resets its container to height: 100%, so the fixed height lives on a wrapper.
  return (
    <div style={{ height, width: '100%' }}>
      <div className="tradingview-widget-container" ref={ref} style={{ height: '100%', width: '100%' }} />
    </div>
  );
}

export const TradingViewProfile = memo(TradingViewProfileBase);

export const tradingViewUrl = (tv: string) => `https://www.tradingview.com/chart/?symbol=${encodeURIComponent(tv)}`;

/** TradingView's overview page for a symbol, e.g. NASDAQ:QQQ -> /symbols/NASDAQ-QQQ/ */
export const tradingViewSymbolUrl = (tv: string) => `https://www.tradingview.com/symbols/${encodeURIComponent(tv.replace(':', '-'))}/`;
