import { describe, it, expect } from 'vitest';
import {
  parseSymbolDirectory,
  parseEtfScreener,
  parseNasdaqTime,
  leverageOf,
  isEtn,
  issuerOf,
  assetClassOf,
  singleStockOf,
  underlyingOf,
  buildAllEtfs,
  EXCHANGES,
  ASSET_CLASSES,
} from '../lib/etfs.mjs';

const lev = (name, ticker) => {
  const r = leverageOf(name, ticker);
  return r.type ? `${r.type} ${r.factor}` : 'none';
};

describe('leverageOf', () => {
  it('reads ProShares wording', () => {
    expect(lev('ProShares UltraPro QQQ')).toBe('leveraged 3');
    expect(lev('ProShares UltraPro Short QQQ')).toBe('inverse -3');
    expect(lev('ProShares UltraShort S&P500')).toBe('inverse -2');
    expect(lev('ProShares Ultra Silver')).toBe('leveraged 2');
    expect(lev('ProShares Short 20+ Year Treasury')).toBe('inverse -1');
    expect(lev('UltraPro Short Dow30')).toBe('inverse -3'); // listed without the brand
    expect(lev('UltraPro MidCap400')).toBe('leveraged 3');
    expect(lev('ProShares UltraShort Lehman 20  Year Treasury')).toBe('inverse -2');
  });

  it('reads explicit factors, signs and spellings', () => {
    expect(lev('Direxion Daily S&P 500 Bear 3X ETF')).toBe('inverse -3');
    expect(lev('Direxion Daily Semiconductor Bull 3X ETF')).toBe('leveraged 3');
    expect(lev('Direxion Daily TSLA Bear 1X ETF')).toBe('inverse -1');
    expect(lev('GraniteShares 1.25x Long TSLA Daily ETF')).toBe('leveraged 1.25');
    expect(lev('Tradr 1.5X Short NVDA Daily ETF')).toBe('inverse -1.5');
    expect(lev('T-Rex 2X Inverse Tesla Daily Target ETF')).toBe('inverse -2');
    expect(lev('-1x Short VIX Futures ETF')).toBe('inverse -1');
    expect(lev('2x Bitcoin ETF')).toBe('leveraged 2');
    expect(lev('MicroSectors 3\u00d7 Long Semiconductor ETNs')).toBe('leveraged 3');
    expect(lev('MicroSectors -3? Short Artificial Intelligence (AI) ETNs')).toBe('inverse -3'); // × lost in encoding
    expect(lev('MicroSectors U.S. Big Banks 3 Leveraged ETNs due February 17, 2045')).toBe('leveraged 3');
    expect(lev('MicroSectors U.S. Big Oil -3 Inverse Leveraged ETNs due February 17, 2045')).toBe('inverse -3');
    expect(lev('MAX S&P 500 4X Leveraged ETNs due October 30, 2043')).toBe('leveraged 4');
    expect(lev('Tuttle Capital Daily 2X Inverse Regional Banks ETF')).toBe('inverse -2');
    expect(lev('Leverage Shares 2X Long ETN Daily ETF')).toBe('leveraged 2');
  });

  it('reads double/triple, unnumbered leverage and daily inverse', () => {
    expect(lev('DB Gold Double Long ETN due February 15, 2038')).toBe('leveraged 2');
    expect(lev('DB Gold Double Short ETN due February 15, 2038')).toBe('inverse -2');
    expect(lev('AdvisorShares MSOS Daily Leveraged ETF')).toBe('leveraged null');
    expect(lev('Defiance Leveraged Long + Income MSTR ETF')).toBe('leveraged null');
    expect(lev('AXS TSLA Bear Daily ETF')).toBe('inverse -1');
  });

  it('leaves bond maturities, long/short, buffers and option-income funds alone', () => {
    for (const name of [
      'Vanguard Short-Term Treasury ETF',
      'iShares Short Treasury Bond ETF',
      'JPMorgan Ultra-Short Income ETF',
      'Angel Oak UltraShort Income ETF',
      'DoubleLine Ultrashort Income ETF',
      'F/m Ultrashort Treasury Inflation-Protected Security (TIPS) ETF',
      'PIMCO Enhanced Short Maturity Active Exchange-Traded Fund',
      'First Trust Long/Short Equity',
      'Harbor Long-Short Equity ETF',
      'Innovator U.S. Equity Ultra Buffer ETF - April',
      'Invesco S&P Ultra Dividend Revenue ETF',
      'EA Bridgeway Ultra-Small Company Market ETF',
      'YieldMax U.S. Stocks Target Double Distribution ETF',
      'YieldMax Short TSLA Option Income Strategy ETF',
      'Ranger Equity Bear Bear ETF',
      'TrueShares Quarterly Bear Hedge ETF',
      'State Street SPDR S&P Leveraged Loan ETF',
      'VIX Short-Term Futures ETF',
      'iPath Series B S&P 500 VIX Short-Term Futures ETN',
      'Innovator Equity Premium Income - Daily PutWrite ETF',
      'Buffered Bulldog ETF by C.J. Lawrence, a division of Apollon',
      'Invesco QQQ Trust, Series 1',
    ])
      expect(lev(name), name).toBe('none');
  });

  it('uses the issuer factor where the name does not carry it, guarded by name', () => {
    expect(lev('ProShares Ultra VIX Short Term Futures ETF', 'UVXY')).toBe('leveraged 1.5');
    expect(lev('ProShares Short VIX Short Term Futures ETF', 'SVXY')).toBe('inverse -0.5');
    expect(lev('ProShares Ultra VIX Short Term Futures ETF')).toBe('leveraged 2');
    expect(lev('Some Other Fund', 'UVXY')).toBe('none');
  });

  it('notes funds that reset monthly or quarterly', () => {
    expect(leverageOf('Tradr 2X Long SPY Quarterly ETF').reset).toBe('quarterly');
    expect(leverageOf('Tradr 2X Long Innovation 100 Monthly ETF').reset).toBe('monthly');
    expect(leverageOf('ProShares UltraPro QQQ').reset).toBe('daily');
    expect(leverageOf('Vanguard Total Stock Market ETF').reset).toBe(null);
  });
});

describe('isEtn', () => {
  it('needs ETN or exchange-traded notes in the name, and not a fund named for Eaton', () => {
    expect(isEtn('iPath Series B S&P 500 VIX Short-Term Futures ETN')).toBe(true);
    expect(isEtn('iPath Series B Carbon Exchange-Traded Notes')).toBe(true);
    expect(isEtn('MicroSectors FANG+ 3X Leveraged ETNs')).toBe(true);
    expect(isEtn('Leverage Shares 2X Long ETN Daily ETF')).toBe(false);
    expect(isEtn('Eaton Corporation, PLC Ordinary Shares')).toBe(false);
    expect(isEtn('Ford Motor Company 6.20% Notes due June 1, 2059')).toBe(false);
  });
});

describe('issuerOf', () => {
  it('maps brands to fund families', () => {
    expect(issuerOf('iShares Core S&P 500 ETF')).toBe('iShares');
    expect(issuerOf('State Street SPDR S&P 500 ETF Trust')).toBe('State Street SPDR');
    expect(issuerOf('FT Vest U.S. Equity Buffer ETF - March')).toBe('First Trust');
    expect(issuerOf('UltraPro Short Dow30')).toBe('ProShares');
    expect(issuerOf('Common Shares of Beneficial Interest of Bitwise Chainlink ETF')).toBe('Bitwise');
    expect(issuerOf('AB Ultra Short Income ETF')).toBe('AllianceBernstein');
    expect(issuerOf('ABC Growth ETF')).toBe(null);
    expect(issuerOf('Mantis Growth ETF')).toBe(null);
  });
});

describe('assetClassOf', () => {
  it('classifies by name', () => {
    const cases = {
      'ProShares UltraShort Dow30': 'Equity',
      'Angel Oak UltraShort Income ETF': 'Fixed income',
      'Vanguard Total Bond Market ETF': 'Fixed income',
      'VanEck Gold Miners ETF': 'Equity',
      'SPDR Gold Shares': 'Commodities',
      'Direxion Daily S&P Oil & Gas Exp. & Prod. Bull 2X ETF': 'Equity',
      'United States Oil Fund': 'Commodities',
      'iShares Bitcoin Trust ETF': 'Crypto',
      '2x Sui ETF': 'Crypto',
      'Valkyrie Bitcoin Miners ETF': 'Equity',
      'ProShares Ultra VIX Short Term Futures ETF': 'Volatility',
      'Invesco S&P 500 Low Volatility ETF': 'Equity',
      'iShares J.P. Morgan EM Local Currency Bond ETF': 'Fixed income',
      'Invesco CurrencyShares Euro Currency Trust': 'Currency',
      'iShares Currency Hedged MSCI EAFE ETF': 'Equity',
      'Vanguard Real Estate ETF': 'Real estate',
      'iShares Core 60/40 Balanced Allocation ETF': 'Multi-asset',
      'Columbia Diversified Fixed Income Allocation ETF': 'Fixed income',
      'Simplify Managed Futures Strategy ETF': 'Alternatives',
      'Carbon Collective Short Duration Green Bond ETF': 'Fixed income',
      'KraneShares Global Carbon Strategy ETF': 'Commodities',
      'Invesco QQQ Trust, Series 1': 'Equity',
    };
    for (const [name, cls] of Object.entries(cases)) expect(assetClassOf(name), name).toBe(cls);
    expect(ASSET_CLASSES).toContain('Equity');
  });
});

describe('singleStockOf', () => {
  const stocks = new Set(['TSLA', 'COIN', 'ETN', 'FANG', 'MSCI', 'BRK.B', 'P', 'AI', 'GOLD']);
  const isStock = (t) => stocks.has(t);
  const companies = new Set(['apple', 'sk hynix', 'gold', 'gold fields', 'energy', 'energy transfer']);
  const isCompany = (w) => companies.has(w.toLowerCase());
  const one = (name) => singleStockOf(name, isStock, isCompany);

  it('finds the company by ticker', () => {
    expect(one('Direxion Daily TSLA Bull 2X ETF')).toBe('TSLA');
    expect(one('ProShares Ultra COIN')).toBe('COIN');
    expect(one('Leverage Shares 2X Long ETN Daily ETF')).toBe('ETN');
    expect(one('Corgi BRKB 2x Daily ETF')).toBe('BRK.B');
    expect(one('GraniteShares 2x Long P Daily ETF')).toBe('P');
  });

  it('finds the company by name', () => {
    expect(one('T-Rex 2X Long Apple Daily Target ETF')).toBe('Apple');
    expect(one('Leverage Shares 2X Short Sk Hynix Daily ETF')).toBe('Sk Hynix');
    expect(one('Direxion Daily SpaceX Bear 2X ETF')).toBe('SpaceX');
  });

  it('ignores indexes, sectors, assets and acronyms that happen to be tickers', () => {
    for (const name of [
      'MicroSectors FANG+ 3X Leveraged ETNs',
      'ProShares Ultra MSCI Brazil Capped',
      'MicroSectors 3x Long Artificial Intelligence (AI) ETNs',
      'ProShares Ultra Gold',
      'Direxion Daily Energy Bull 2X ETF',
      'Direxion Daily S&P 500 Bull 3X ETF',
      'ProShares UltraPro QQQ',
      '2x Bitcoin ETF',
      'Direxion Daily Regional Banks Bull 3X ETF',
    ])
      expect(one(name), name).toBe(null);
  });

  it('strips brand and leverage words to the underlying', () => {
    expect(underlyingOf('Direxion Daily Regional Banks Bull 3X ETF')).toBe('Regional Banks');
    expect(underlyingOf('MicroSectors Gold 3X Leveraged ETNs due January 29, 2043')).toBe('Gold');
  });
});

describe('symbol directory and screener', () => {
  const nasdaq = [
    'Symbol|Security Name|Market Category|Test Issue|Financial Status|Round Lot Size|ETF|NextShares',
    'QQQ|Invesco QQQ Trust, Series 1|G|N|N|40|Y|N',
    'TQQQ|ProShares UltraPro QQQ|G|N|N|100|Y|N',
    'TSLA|Tesla, Inc.  - Common Stock|Q|N|N|100|N|N',
    'ZXZZT|NASDAQ TEST STOCK|G|Y|N|100|Y|N',
    'File Creation Time: 1220202621:31|||||||',
  ].join('\r\n');
  const other = [
    'ACT Symbol|Security Name|Exchange|CQS Symbol|ETF|Round Lot Size|Test Issue|NASDAQ Symbol',
    'SPY|State Street SPDR S&P 500 ETF Trust|P|SPY|Y|40|N|SPY',
    'VXX|iPath Series B S&P 500 VIX Short-Term Futures ETN|Z|VXX|N|100|N|VXX',
    'GRN|iPath Series B Carbon Exchange-Traded Notes|P|GRN|N|100|N|GRN',
    'XYZC|Some Closed-End Fund|N|XYZC|N|100|N|XYZC',
    'BRK.B|Berkshire Hathaway Inc. New Common Stock|N|BRK.B|N|40|N|BRK.B',
    'TSLL|Direxion Daily TSLA Bull 2X ETF|Z|TSLL|Y|100|N|TSLL',
    'AAPX|T-Rex 2X Long Apple Daily Target ETF|Z|AAPX|Y|100|N|AAPX',
    'AAPL|Apple Inc. - Common Stock|Q|AAPL|N|100|N|AAPL',
    'NEWX|Brand New Daily ETF|F|NEWX|Y|100|N|NEWX',
    'File Creation Time: 1220202621:31||||||',
  ].join('\n');

  it('parses both directory files and drops test issues', () => {
    const a = parseSymbolDirectory(nasdaq);
    expect(a.map((r) => r.t)).toEqual(['QQQ', 'TQQQ', 'TSLA']);
    expect(a[0]).toEqual({ t: 'QQQ', n: 'Invesco QQQ Trust, Series 1', ex: 'Q', etf: true });
    expect(a[2].n).toBe('Tesla, Inc. - Common Stock');
    const b = parseSymbolDirectory(other);
    expect(b.find((r) => r.t === 'SPY')).toEqual({ t: 'SPY', n: 'State Street SPDR S&P 500 ETF Trust', ex: 'P', etf: true });
    expect(b.find((r) => r.t === 'VXX').etf).toBe(false);
    expect(() => parseSymbolDirectory('nonsense')).toThrow();
  });

  it('parses the ETF screener in both shapes', () => {
    const download = {
      data: {
        dataAsOf: '12/18/2026 7:59:00 PM',
        data: {
          rows: [
            { symbol: 'SPY', companyName: 'State Street SPDR S&P 500 ETF Trust Unit', lastSalePrice: '$727.3900', netChange: '22.9900', percentageChange: '3.1968740439969965%', oneYearPercentage: '7.11%' },
            { symbol: 'BWET', companyName: 'Breakwave', lastSalePrice: '$1,234.50', netChange: '0', percentageChange: '0%', oneYearPercentage: '2,426.61%' },
          ],
        },
      },
    };
    const d = parseEtfScreener(download);
    expect(d.asOf).toBe('2026-12-18');
    expect(d.rows.get('SPY')).toEqual({ n: 'State Street SPDR S&P 500 ETF Trust Unit', px: 727.39, chg: 0.032, r1y: 0.0711 });
    expect(d.rows.get('BWET').px).toBe(1234.5);
    expect(d.rows.get('BWET').r1y).toBe(24.2661);
    const table = { data: { records: { data: { rows: [{ symbol: 'AAA', companyName: 'X', lastSalePrice: '$24.91', netChange: '', percentageChange: 'UNCH', oneYearPercentage: '' }] } } } };
    const t = parseEtfScreener(table);
    expect(t.rows.get('AAA')).toEqual({ n: 'X', px: 24.91, chg: 0, r1y: null });
    expect(t.asOf).toBe(null);
    expect(() => parseEtfScreener({ data: null })).toThrow();
    expect(parseNasdaqTime('1/5/2027 4:00:00 PM')).toBe('2027-01-05');
  });

  it('builds the compact list', () => {
    const directory = [...parseSymbolDirectory(nasdaq), ...parseSymbolDirectory(other)];
    const screener = new Map([
      ['SPY', { n: 'x', px: 727.39, chg: 0.032, r1y: 0.0711 }],
      ['VXX', { n: 'Barclays PLC', px: 20.37, chg: -0.103, r1y: -0.3208 }],
      ['XYZC', { n: 'Some Closed-End Fund', px: 10, chg: 0, r1y: 0.05 }],
    ]);
    const out = buildAllEtfs({ directory, screener, asOf: '2026-12-18', generatedAt: 'now' });
    const byT = Object.fromEntries(out.rows.map((r) => [r[0], r]));
    // ETF-flagged rows, ETNs by name, and anything the ETF screener carries; never plain stocks
    expect(Object.keys(byT)).toEqual(['AAPX', 'GRN', 'NEWX', 'QQQ', 'SPY', 'TQQQ', 'TSLL', 'VXX', 'XYZC']);
    const ex = (r) => out.exchanges[r[2]].name;
    expect(ex(byT.QQQ)).toBe('Nasdaq');
    expect(ex(byT.SPY)).toBe('NYSE Arca');
    expect(ex(byT.VXX)).toBe('Cboe BZX');
    expect(ex(byT.NEWX)).toBe('TXSE');
    expect(byT.SPY.slice(5)).toEqual([null, 0, 727.39, 0.032, 0.0711]);
    expect(out.issuers[byT.SPY[3]]).toBe('State Street SPDR');
    expect(out.classes[byT.VXX[4]]).toBe('Volatility');
    expect(byT.VXX[6]).toBe(1); // ETN
    expect(byT.VXX[1]).toBe('iPath Series B S&P 500 VIX Short-Term Futures ETN'); // the directory's name, not the screener's
    expect(byT.TQQQ.slice(5, 7)).toEqual([3, 4]); // 3x leveraged
    expect(byT.TSLL[6]).toBe(2 | 4); // single-stock (TSLA) leveraged
    expect(byT.AAPX[6]).toBe(2 | 4); // single-stock by company name
    expect(byT.QQQ[7]).toBe(null); // not in the screener: no price
    expect(out.asOf).toBe('2026-12-18');
    expect(out.exchanges).toHaveLength(EXCHANGES.length);
  });
});
