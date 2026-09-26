import { memo, useEffect, useRef } from 'react';
import { useTheme } from '../lib/app';

interface Props {
  symbol: string;
  compare?: string[];
  interval?: 'D' | 'W' | 'M';
  range?: '1M' | '3M' | '12M' | '60M' | 'ALL' | 'YTD';
  height?: number | string;
}

/** TradingView Advanced Chart widget (free embed). Re-mounts when the symbol, comparisons or theme change. */
function TradingViewChartBase({ symbol, compare = [], interval = 'D', range = '12M', height = '100%' }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [theme] = useTheme();
  const compareKey = compare.join(',');

  useEffect(() => {
    const host = ref.current;
    if (!host) return;
    host.innerHTML = '';
    const widget = document.createElement('div');
    widget.className = 'tradingview-widget-container__widget';
    widget.style.height = '100%';
    widget.style.width = '100%';
    host.appendChild(widget);

    const script = document.createElement('script');
    script.src = 'https://s3.tradingview.com/external-embedding/embed-widget-advanced-chart.js';
    script.type = 'text/javascript';
    script.async = true;
    script.innerHTML = JSON.stringify({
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
    host.appendChild(script);
    return () => {
      host.innerHTML = '';
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symbol, compareKey, interval, range, theme]);

  return <div className="tradingview-widget-container" ref={ref} style={{ height, width: '100%' }} />;
}

export const TradingViewChart = memo(TradingViewChartBase);

export const tradingViewUrl = (tv: string) => `https://www.tradingview.com/chart/?symbol=${encodeURIComponent(tv)}`;
