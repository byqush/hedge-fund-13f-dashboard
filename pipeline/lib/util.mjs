// Small shared helpers: dates, quarters, months, numbers, file IO.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function readJson(path, fallback = null) {
  try {
    return JSON.parse(await readFile(path, 'utf8'));
  } catch {
    return fallback;
  }
}

export async function writeJson(path, data, { pretty = false } = {}) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, pretty ? JSON.stringify(data, null, 2) + '\n' : JSON.stringify(data));
}

export const pad10 = (cik) => String(cik).padStart(10, '0');
export const todayISO = () => new Date().toISOString().slice(0, 10);

/** '2026-06-30' -> 'Q2 2026' */
export function periodLabel(period) {
  const [y, m] = period.split('-').map(Number);
  return `Q${Math.ceil(m / 3)} ${y}`;
}

/** Quarter-end date string for the quarter `offset` quarters before the one containing `date`. */
export function quarterEnd(date, offset = 0) {
  const d = new Date(date + 'T00:00:00Z');
  let q = Math.floor(d.getUTCMonth() / 3) - offset;
  let y = d.getUTCFullYear();
  while (q < 0) { q += 4; y -= 1; }
  while (q > 3) { q -= 4; y += 1; }
  const end = new Date(Date.UTC(y, q * 3 + 3, 0));
  return end.toISOString().slice(0, 10);
}

/** Number of quarters between two quarter-end dates (b - a). */
export function quartersBetween(a, b) {
  const [ya, ma] = a.split('-').map(Number);
  const [yb, mb] = b.split('-').map(Number);
  return (yb - ya) * 4 + (Math.ceil(mb / 3) - Math.ceil(ma / 3));
}

export const monthOf = (date) => date.slice(0, 7);

export function addMonths(month, n) {
  const [y, m] = month.split('-').map(Number);
  const idx = y * 12 + (m - 1) + n;
  return `${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, '0')}`;
}

export function monthRange(from, to) {
  const out = [];
  for (let m = from; m <= to; m = addMonths(m, 1)) out.push(m);
  return out;
}

export function addDays(date, n) {
  const d = new Date(date + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function num(x) {
  if (x === null || x === undefined) return null;
  if (typeof x === 'number') return Number.isFinite(x) ? x : null;
  const n = Number(String(x).replace(/[$,%\s]/g, ''));
  return Number.isFinite(n) ? n : null;
}

export const round = (x, d = 4) => (x === null || x === undefined || !Number.isFinite(x) ? null : Math.round(x * 10 ** d) / 10 ** d);

/** Canonical ticker: upper case, share-class separator normalised to '.', e.g. BRK/B, BRK-B -> BRK.B */
export function canonTicker(t) {
  if (!t) return null;
  return String(t).trim().toUpperCase().replace(/[\/\-\s]+/g, '.');
}

export function median(arr) {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

export async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

export const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
