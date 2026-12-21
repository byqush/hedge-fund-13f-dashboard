// SEC EDGAR access: submissions, 13F filing lists, information tables.
import { XMLParser } from 'fast-xml-parser';
import { request, createPacer } from './http.mjs';
import { pad10, median, num } from './util.mjs';

// SEC's firewall answers HTTP 403 ("Undeclared Automated Tool") to any User-Agent containing "github",
// so the default names the repo without github.com or a GitHub noreply address.
const SEC_UA =
  process.env.SEC_USER_AGENT ||
  `hedge-fund-13f-dashboard${process.env.GITHUB_REPOSITORY ? ` (${process.env.GITHUB_REPOSITORY})` : ''}`;
if (/github/i.test(SEC_UA)) console.warn('WARN SEC_USER_AGENT contains "github"; SEC rejects such requests with HTTP 403.');

// SEC fair-access policy: max 10 requests/second. Stay under it.
const pace = createPacer(130);
export const secGet = (url, as = 'json') => request(url, { headers: { 'User-Agent': SEC_UA }, pace, as, timeoutMs: 120000 });

const COLS = ['accessionNumber', 'filingDate', 'reportDate', 'form', 'primaryDocument'];

function rowsFromColumns(cols) {
  const n = cols.accessionNumber?.length || 0;
  const out = [];
  for (let i = 0; i < n; i++) {
    const r = {};
    for (const c of COLS) r[c] = cols[c]?.[i] ?? null;
    out.push(r);
  }
  return out;
}

/** All filings for a CIK back to `sinceDate` (pages through older submission files when needed). */
export async function getFilings(cik, sinceDate) {
  const sub = await secGet(`https://data.sec.gov/submissions/CIK${pad10(cik)}.json`);
  let rows = rowsFromColumns(sub.filings?.recent || {});
  for (const f of sub.filings?.files || []) {
    if (f.filingTo && f.filingTo < sinceDate) continue;
    const page = await secGet(`https://data.sec.gov/submissions/${f.name}`);
    rows = rows.concat(rowsFromColumns(page));
  }
  return { name: sub.name, rows: rows.filter((r) => r.filingDate >= sinceDate) };
}

export function list13F(rows, minPeriod) {
  return rows
    .filter((r) => (r.form === '13F-HR' || r.form === '13F-HR/A') && r.reportDate && r.reportDate >= minPeriod)
    .map((r) => ({ accession: r.accessionNumber, form: r.form, filed: r.filingDate, period: r.reportDate }))
    .sort((a, b) => (a.filed < b.filed ? -1 : a.filed > b.filed ? 1 : 0));
}

const xml = new XMLParser({
  ignoreAttributes: true,
  removeNSPrefix: true,
  parseTagValue: false, // keep CUSIPs like 023135106 as strings
  trimValues: true,
  isArray: (name) => name === 'infoTable',
});

const text = (v) => (v === undefined || v === null ? '' : typeof v === 'object' ? String(v['#text'] ?? '') : String(v)).trim();

/**
 * Parse a 13F information table and aggregate rows by CUSIP.
 * Returns long equity positions (shares, no put/call) sorted by value, plus totals.
 * `other` keeps the remaining lines (calls, puts and principal amounts) aggregated by CUSIP and kind:
 * [cusip, name, class, value, amount, kind] with kind 'C' (calls), 'P' (puts) or 'PRN' (principal).
 * Values are normalised to US dollars (filings before 2023-01-03 reported $ thousands).
 */
export function parseInfoTable(xmlText, { filed }) {
  const doc = xml.parse(xmlText);
  const root = doc.informationTable || doc.InformationTable || Object.values(doc).find((v) => v && v.infoTable) || {};
  const rows = root.infoTable || [];

  let mult = filed && filed < '2023-01-03' ? 1000 : 1;
  const parsed = rows.map((r) => ({
    name: text(r.nameOfIssuer),
    cls: text(r.titleOfClass),
    cusip: text(r.cusip).toUpperCase().padStart(9, '0'),
    value: num(text(r.value)) || 0,
    shares: num(text(r.shrsOrPrnAmt?.sshPrnamt)) || 0,
    type: text(r.shrsOrPrnAmt?.sshPrnamtType).toUpperCase() || 'SH',
    putCall: text(r.putCall).toUpperCase(),
  }));

  // Guard against filers that used the wrong unit: implied share prices far below $1 mean $ thousands.
  const implied = parsed.filter((p) => p.type === 'SH' && !p.putCall && p.shares > 0 && p.value > 0).map((p) => (p.value * mult) / p.shares);
  const med = median(implied);
  if (mult === 1 && med !== null && med < 0.5) mult = 1000;

  const agg = new Map();
  const otherAgg = new Map();
  let totalValue = 0, calls = 0, puts = 0, prn = 0;
  for (const p of parsed) {
    const v = p.value * mult;
    totalValue += v;
    const kind = p.putCall === 'CALL' ? 'C' : p.putCall === 'PUT' ? 'P' : p.type === 'PRN' ? 'PRN' : null;
    if (kind) {
      if (kind === 'C') calls += v;
      else if (kind === 'P') puts += v;
      else prn += v;
      const key = `${p.cusip}|${kind}`;
      const cur = otherAgg.get(key);
      if (cur) { cur[3] += v; cur[4] += p.shares; }
      else otherAgg.set(key, [p.cusip, p.name, p.cls, v, p.shares, kind]);
      continue;
    }
    const cur = agg.get(p.cusip);
    if (cur) { cur[3] += v; cur[4] += p.shares; }
    else agg.set(p.cusip, [p.cusip, p.name, p.cls, v, p.shares]);
  }
  const positions = [...agg.values()].sort((a, b) => b[3] - a[3]);
  const other = [...otherAgg.values()].sort((a, b) => b[3] - a[3]);
  const equityValue = positions.reduce((s, p) => s + p[3], 0);
  return { rows: parsed.length, totalValue, equityValue, calls, puts, prn, positions, other };
}

export function amendmentTypeFromPrimaryDoc(xmlText) {
  const m = /<(?:\w+:)?amendmentType>\s*([^<]+?)\s*<\//i.exec(xmlText);
  return m ? m[1].toUpperCase() : null;
}

/** Download + parse one 13F filing. Returns null when it has no information table (e.g. cover-page-only amendment). */
export async function fetchFiling(cik, f) {
  const acc = f.accession.replace(/-/g, '');
  const base = `https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${acc}`;
  const idx = await secGet(`${base}/index.json`);
  const items = idx?.directory?.item || [];
  const xmls = items
    .filter((i) => /\.xml$/i.test(i.name) && !/^primary_doc\.xml$/i.test(i.name))
    .sort((a, b) => (Number(b.size) || 0) - (Number(a.size) || 0));

  let amendmentType = null;
  if (f.form === '13F-HR/A' && items.some((i) => /^primary_doc\.xml$/i.test(i.name))) {
    amendmentType = amendmentTypeFromPrimaryDoc(await secGet(`${base}/primary_doc.xml`, 'text'));
  }

  for (const it of xmls) {
    const body = await secGet(`${base}/${it.name}`, 'text');
    if (!/infoTable/i.test(body)) continue;
    const parsed = parseInfoTable(body, { filed: f.filed });
    return { v: 1, ...f, amendmentType, ...parsed };
  }
  return null;
}

/**
 * Collapse filings into one holdings snapshot per report period:
 * the latest original 13F-HR, then amendments filed after it (RESTATEMENT replaces, NEW HOLDINGS adds).
 */
export function snapshotsByPeriod(filings) {
  const byPeriod = new Map();
  for (const f of filings) {
    if (!byPeriod.has(f.period)) byPeriod.set(f.period, []);
    byPeriod.get(f.period).push(f);
  }
  const out = [];
  for (const [period, list] of byPeriod) {
    list.sort((a, b) => (a.filed < b.filed ? -1 : a.filed > b.filed ? 1 : 0));
    let snap = null;
    for (const f of list) {
      const isAmend = f.form === '13F-HR/A';
      if (!isAmend || !snap || f.amendmentType === 'RESTATEMENT') {
        snap = { period, filed: f.filed, accession: f.accession, totalValue: f.totalValue, equityValue: f.equityValue, calls: f.calls, puts: f.puts, positionCount: f.positionCount ?? f.positions.length, positions: f.positions.map((p) => [...p]), other: f.other?.map((o) => [...o]), trimmed: !!f.trimmed };
        continue;
      }
      if (f.amendmentType === 'NEW HOLDINGS') {
        const byCusip = new Map(snap.positions.map((p) => [p[0], p]));
        let added = 0;
        for (const p of f.positions) {
          const cur = byCusip.get(p[0]);
          if (cur) { cur[3] += p[3]; cur[4] += p[4]; }
          else { const np = [...p]; snap.positions.push(np); byCusip.set(p[0], np); added++; }
        }
        snap.positions.sort((a, b) => b[3] - a[3]);
        if (f.other?.length) {
          snap.other ||= [];
          const byKey = new Map(snap.other.map((o) => [`${o[0]}|${o[5]}`, o]));
          for (const o of f.other) {
            const cur = byKey.get(`${o[0]}|${o[5]}`);
            if (cur) { cur[3] += o[3]; cur[4] += o[4]; }
            else { const no = [...o]; snap.other.push(no); byKey.set(`${o[0]}|${o[5]}`, no); }
          }
          snap.other.sort((a, b) => b[3] - a[3]);
        }
        snap.totalValue += f.totalValue;
        snap.equityValue += f.equityValue;
        snap.calls = (snap.calls || 0) + (f.calls || 0);
        snap.puts = (snap.puts || 0) + (f.puts || 0);
        snap.positionCount = (snap.positionCount || 0) + added;
        snap.amended = f.filed;
      }
    }
    if (snap) out.push(snap);
  }
  return out.sort((a, b) => (a.period < b.period ? -1 : 1));
}
