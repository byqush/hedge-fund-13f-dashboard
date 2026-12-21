import { describe, it, expect } from 'vitest';
import { parseInfoTable, snapshotsByPeriod, amendmentTypeFromPrimaryDoc } from '../lib/sec.mjs';
import { simulate, metrics } from '../lib/backtest.mjs';
import { parseYahooChart, parseStooqCsv } from '../lib/prices.mjs';
import { diffSnapshots, fullFilingDiff, fundRebalances } from '../lib/analytics.mjs';
import { normName } from '../lib/cusip.mjs';
import { quarterEnd, canonTicker, monthRange } from '../lib/util.mjs';

const row = (p, { name, cusip, value, shares, type = 'SH', putCall = '' }) =>
  `<${p}infoTable><${p}nameOfIssuer>${name}</${p}nameOfIssuer><${p}titleOfClass>COM</${p}titleOfClass><${p}cusip>${cusip}</${p}cusip><${p}value>${value}</${p}value><${p}shrsOrPrnAmt><${p}sshPrnamt>${shares}</${p}sshPrnamt><${p}sshPrnamtType>${type}</${p}sshPrnamtType></${p}shrsOrPrnAmt>${putCall ? `<${p}putCall>${putCall}</${p}putCall>` : ''}</${p}infoTable>`;

describe('parseInfoTable', () => {
  const xml = (p, rows) => `<?xml version="1.0"?><${p}informationTable xmlns${p ? ':' + p.slice(0, -1) : ''}="http://www.sec.gov/edgar/document/thirteenf/informationtable">${rows.join('')}</${p}informationTable>`;

  it('keeps leading-zero CUSIPs, aggregates split rows and separates options/bonds', () => {
    const out = parseInfoTable(
      xml('ns1:', [
        row('ns1:', { name: 'AMAZON COM INC', cusip: '023135106', value: 1000, shares: 10 }),
        row('ns1:', { name: 'AMAZON COM INC', cusip: '023135106', value: 500, shares: 5 }),
        row('ns1:', { name: 'APPLE INC', cusip: '037833100', value: 3000, shares: 20 }),
        row('ns1:', { name: 'SPDR S&amp;P 500', cusip: '78462F103', value: 700, shares: 2, putCall: 'Put' }),
        row('ns1:', { name: 'SOME CO NOTE', cusip: '12345AB12', value: 900, shares: 1000, type: 'PRN' }),
      ]),
      { filed: '2024-02-14' },
    );
    expect(out.positions.map((p) => p[0])).toEqual(['037833100', '023135106']);
    expect(out.positions[1][3]).toBe(1500);
    expect(out.positions[1][4]).toBe(15);
    expect(out.puts).toBe(700);
    expect(out.prn).toBe(900);
    expect(out.totalValue).toBe(6100);
    expect(out.other).toEqual([
      ['12345AB12', 'SOME CO NOTE', 'COM', 900, 1000, 'PRN'],
      ['78462F103', 'SPDR S&P 500', 'COM', 700, 2, 'P'],
    ]);
  });

  it('keeps option lines per CUSIP and kind', () => {
    const out = parseInfoTable(
      xml('', [
        row('', { name: 'APPLE INC', cusip: '037833100', value: 300, shares: 100, putCall: 'Call' }),
        row('', { name: 'APPLE INC', cusip: '037833100', value: 200, shares: 50, putCall: 'CALL' }),
        row('', { name: 'APPLE INC', cusip: '037833100', value: 100, shares: 30, putCall: 'Put' }),
        row('', { name: 'APPLE INC', cusip: '037833100', value: 1000, shares: 400 }),
      ]),
      { filed: '2026-11-12' },
    );
    expect(out.positions).toEqual([['037833100', 'APPLE INC', 'COM', 1000, 400]]);
    expect(out.other).toEqual([
      ['037833100', 'APPLE INC', 'COM', 500, 150, 'C'],
      ['037833100', 'APPLE INC', 'COM', 100, 30, 'P'],
    ]);
    expect(out.calls).toBe(500);
  });

  it('converts pre-2023 filings from $ thousands', () => {
    const out = parseInfoTable(xml('', [row('', { name: 'X', cusip: '111111111', value: 150, shares: 1000 })]), { filed: '2022-11-14' });
    expect(out.positions[0][3]).toBe(150000);
  });

  it('detects filers that reported thousands after the 2023 switch', () => {
    const out = parseInfoTable(xml('', [row('', { name: 'X', cusip: '111111111', value: 150, shares: 1000 })]), { filed: '2024-05-15' });
    expect(out.positions[0][3]).toBe(150000);
  });
});

describe('snapshotsByPeriod', () => {
  const base = { form: '13F-HR', period: '2026-06-30', filed: '2026-08-14', accession: 'a', totalValue: 100, equityValue: 100, positions: [['A', 'A', 'COM', 100, 1]] };
  it('merges NEW HOLDINGS amendments and applies RESTATEMENTs', () => {
    const add = { ...base, form: '13F-HR/A', filed: '2026-09-01', accession: 'b', amendmentType: 'NEW HOLDINGS', totalValue: 50, equityValue: 50, positions: [['B', 'B', 'COM', 50, 1]] };
    let [s] = snapshotsByPeriod([base, add]);
    expect(s.positions.map((p) => p[0])).toEqual(['A', 'B']);
    expect(s.equityValue).toBe(150);
    const restate = { ...add, accession: 'c', filed: '2026-09-10', amendmentType: 'RESTATEMENT', positions: [['C', 'C', 'COM', 50, 1]] };
    [s] = snapshotsByPeriod([base, add, restate]);
    expect(s.positions.map((p) => p[0])).toEqual(['C']);
  });
  it('carries option lines and merges them from NEW HOLDINGS amendments', () => {
    const withOpts = { ...base, calls: 10, other: [['A', 'A', 'COM', 10, 5, 'C']] };
    const add = { ...base, form: '13F-HR/A', filed: '2026-09-01', accession: 'b', amendmentType: 'NEW HOLDINGS', calls: 4, positions: [], other: [['A', 'A', 'COM', 4, 2, 'C'], ['B', 'B', 'COM', 7, 1, 'P']] };
    const [s] = snapshotsByPeriod([withOpts, add]);
    expect(s.other).toEqual([['A', 'A', 'COM', 14, 7, 'C'], ['B', 'B', 'COM', 7, 1, 'P']]);
    expect(s.calls).toBe(14);
    const [plain] = snapshotsByPeriod([base]);
    expect(plain.other).toBeUndefined();
  });
  it('reads amendment type from primary_doc', () => {
    expect(amendmentTypeFromPrimaryDoc('<ns:amendmentInfo><ns:amendmentType>NEW HOLDINGS</ns:amendmentType>')).toBe('NEW HOLDINGS');
  });
});

describe('simulate + metrics', () => {
  const axis = monthRange('2020-01', '2025-12');
  const up = { get: (m) => 100 * 1.01 ** axis.indexOf(m) };
  const flat = { get: () => 50 };
  const px = (t) => ({ UP: up, FLAT: flat }[t] || null);

  it('compounds a single holding exactly and renormalises unpriced names', () => {
    const { nav, coverage } = simulate([{ month: '2020-01', weights: new Map([['UP', 0.5], ['?X', 0.5]]) }], px, axis);
    expect(nav[0]).toBe(100);
    expect(nav.at(-1)).toBeCloseTo(100 * 1.01 ** (axis.length - 1), 2);
    expect(coverage).toBeCloseTo(0.5);
  });

  it('rebalances on schedule', () => {
    const { nav } = simulate([
      { month: '2020-01', weights: new Map([['FLAT', 1]]) },
      { month: '2021-01', weights: new Map([['UP', 1]]) },
    ], px, axis);
    expect(nav[12]).toBe(100);
    expect(nav.at(-1)).toBeCloseTo(100 * 1.01 ** (axis.length - 13), 2);
    const m = metrics(nav, axis);
    expect(m.r1y).toBeCloseTo(1.01 ** 12 - 1, 4);
    expect(m.r3y).toBeCloseTo(1.01 ** 12 - 1, 4);
    expect(m.mdd5y).toBe(0);
  });
});

describe('prices', () => {
  it('buckets Yahoo monthly bars by month and keeps the latest duplicate', () => {
    const ts = [Date.UTC(2026, 6, 1, 4) / 1000, Date.UTC(2026, 7, 1, 4) / 1000, Date.UTC(2026, 7, 29, 20) / 1000];
    const s = parseYahooChart({ chart: { result: [{ meta: { regularMarketPrice: 12, exchangeName: 'NMS' }, timestamp: ts, indicators: { quote: [{ close: [10, 11, 12] }], adjclose: [{ adjclose: [9.5, 11, 12] }] } }] } });
    expect(s.m).toEqual(['2026-07', '2026-08']);
    expect(s.c).toEqual([9.5, 12]);
  });
  it('parses Stooq CSV', () => {
    const s = parseStooqCsv('Date,Open,High,Low,Close,Volume\n2026-07-31,1,1,1,10,5\n2026-08-29,1,1,1,11,5');
    expect(s.c).toEqual([10, 11]);
  });
});

describe('changes', () => {
  it('flags new, added, trimmed and sold positions', () => {
    const prior = { equityValue: 300, positions: [['A', 'A', '', 100, 100], ['B', 'B', '', 100, 100], ['C', 'C', '', 100, 100]] };
    const latest = { equityValue: 400, positions: [['A', 'A', '', 200, 150], ['B', 'B', '', 100, 80], ['D', 'D', '', 100, 10]] };
    const d = diffSnapshots(latest, prior, (c) => c);
    expect(d.holdings.map((h) => h.chg)).toEqual(['A', 'T', 'N']);
    expect(d.sold.map((s) => s.c)).toEqual(['C']);
    expect(d.turnover).toBeCloseTo(5 / 12, 5); // (|.5-1/3| + |.25-1/3| + 1/3 + .25) / 2
  });
  it('counts new positions beyond the displayed top holdings', () => {
    const pos = (id, v) => [id, id, '', v, 1];
    const prior = { positions: Array.from({ length: 20 }, (_, i) => pos(`P${i}`, 1000 - i)) };
    const latest = { positions: [...prior.positions, ...Array.from({ length: 230 }, (_, i) => pos(`N${i}`, 900 - i))] };
    const d = diffSnapshots(latest, prior, () => null);
    expect(d.holdings).toHaveLength(200);
    expect(d.newCount).toBe(230);
    expect(d.soldCount).toBe(0);
    expect(diffSnapshots(latest, null, () => null).newCount).toBe(0);
  });
  it('compares every line of two filings, options and principal included', () => {
    const prior = {
      positions: [['A', 'A INC', 'COM', 100, 100], ['B', 'B INC', 'COM', 100, 100], ['C', 'C INC', 'COM', 50, 10], ['E', 'E INC', 'COM', 10, 10]],
      other: [['A', 'A INC', 'COM', 40, 20, 'C'], ['N', 'N NOTE', 'NOTE', 90, 100, 'PRN']],
    };
    const latest = {
      positions: [['A', 'A INC', 'COM', 300, 150], ['B', 'B INC', 'COM', 60, 80], ['D', 'D INC', 'COM', 20, 4], ['E', 'E INC', 'COM', 11, 10.05]],
      other: [['A', 'A INC', 'COM', 50, 20, 'P'], ['N', 'N NOTE', 'NOTE', 95, 100, 'PRN']],
    };
    const { rows, summary } = fullFilingDiff(latest, prior, (c) => (c === 'A' ? 'AAA' : null));
    const by = Object.fromEntries(rows.map((r) => [`${r[0]}|${r[1]}`, r]));
    expect(by['SH|A']).toEqual(['SH', 'A', 'AAA', 'A INC', 'COM', 300, 150, 100, 100, 'A']);
    expect(by['SH|B'][9]).toBe('T');
    expect(by['SH|C']).toEqual(['SH', 'C', null, 'C INC', 'COM', 0, 0, 50, 10, 'S']);
    expect(by['SH|D'][9]).toBe('N');
    expect(by['SH|E'][9]).toBe('=');
    expect(by['C|A'][9]).toBe('S'); // the call line is gone…
    expect(by['P|A'][9]).toBe('N'); // …and a put line appeared: options stay separate from shares
    expect(by['PRN|N'][9]).toBe('=');
    expect(rows.map((r) => r[0])).toEqual(['SH', 'SH', 'SH', 'SH', 'SH', 'PRN', 'C', 'P']);
    expect(summary.SH).toMatchObject({ n: 4, pn: 4, v: 391, pv: 260, N: 1, A: 1, T: 1, '=': 1, S: 1 });
    expect(summary.C).toMatchObject({ n: 0, pn: 1, S: 1 });
    expect(fullFilingDiff(latest, null, () => null).rows.every((r) => r[9] === null)).toBe(true);
  });
  it('builds clone weights from reported values', () => {
    const [r] = fundRebalances([{ filed: '2026-08-14', period: '2026-06-30', positions: [['A', '', '', 300, 1], ['B', '', '', 100, 1]] }], (c) => (c === 'A' ? 'AAA' : null));
    expect(r.month).toBe('2026-08');
    expect(r.weights.get('AAA')).toBe(0.75);
  });
});

describe('util', () => {
  it('quarter math and tickers', () => {
    expect(quarterEnd('2026-09-26')).toBe('2026-09-30');
    expect(quarterEnd('2026-09-26', 23)).toBe('2020-12-31');
    expect(canonTicker('brk/b')).toBe('BRK.B');
    expect(normName('Berkshire Hathaway Inc /DE/')).toBe('BERKSHIRE HATHAWAY');
  });
});
