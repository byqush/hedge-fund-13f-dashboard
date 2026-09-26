import { useMemo } from 'react';
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis, BarChart, Bar } from 'recharts';
import { useChartColors } from '../lib/app';
import { money, monthLabel, periodLabel } from '../lib/format';

export interface LineSeries {
  key: string;
  label: string;
  color: string;
  values: (number | null)[];
  legendValue?: string;
}

function yearTicks(axis: string[], max = 7): string[] {
  const jans = axis.filter((m) => m.endsWith('-01'));
  if (jans.length >= 2 && jans.length <= max) return jans;
  const step = Math.max(1, Math.ceil(axis.length / max));
  return axis.filter((_, i) => i % step === 0);
}

interface TTProps {
  active?: boolean;
  label?: string;
  payload?: { dataKey: string; value: number | null; color: string }[];
  series: LineSeries[];
  fmt: (v: number) => string;
}
function GrowthTooltip({ active, label, payload, series, fmt }: TTProps) {
  if (!active || !payload?.length || !label) return null;
  const rows = payload
    .filter((p) => p.value !== null && p.value !== undefined)
    .map((p) => ({ s: series.find((s) => s.key === p.dataKey)!, v: p.value as number }))
    .filter((r) => r.s)
    .sort((a, b) => b.v - a.v);
  return (
    <div className="tt">
      <div className="h">{monthLabel(label)}</div>
      {rows.map((r) => (
        <div className="l" key={r.s.key}>
          <i style={{ background: r.s.color }} />
          <span>{r.s.label}</span>
          <b>{fmt(r.v)}</b>
        </div>
      ))}
    </div>
  );
}

/** Indexed growth-of-$10k lines on one axis (never dual-axis). Legend always shown for 2+ series. */
export function GrowthChart({ axis, series, height = 320, fmt = (v: number) => money(v, 1) }: { axis: string[]; series: LineSeries[]; height?: number; fmt?: (v: number) => string }) {
  const c = useChartColors();
  const data = useMemo(() => axis.map((m, i) => Object.fromEntries([['m', m], ...series.map((s) => [s.key, s.values[i] ?? null])])), [axis, series]);
  const ticks = useMemo(() => yearTicks(axis), [axis]);
  if (!series.length) return <div className="muted" style={{ padding: 24, textAlign: 'center' }}>Pick something to plot.</div>;
  return (
    <div className="chart">
      {series.length > 1 ? (
        <div className="legend">
          {series.map((s) => (
            <span className="it" key={s.key}>
              <span className="key" style={{ background: s.color }} />
              {s.label}
              {s.legendValue ? <span className="val">{s.legendValue}</span> : null}
            </span>
          ))}
        </div>
      ) : null}
      <ResponsiveContainer width="100%" height={height}>
        <LineChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
          <CartesianGrid stroke={c.grid} vertical={false} />
          <XAxis dataKey="m" ticks={ticks} tickFormatter={(m: string) => (m.endsWith('-01') ? m.slice(0, 4) : monthLabel(m))} stroke={c.axis} tick={{ fill: c.muted }} tickLine={false} minTickGap={16} />
          <YAxis domain={['auto', 'auto']} tickFormatter={(v: number) => fmt(v)} stroke={c.axis} tick={{ fill: c.muted }} tickLine={false} axisLine={false} width={54} />
          <ReferenceLine y={10000} stroke={c.axis} />
          <Tooltip content={<GrowthTooltip series={series} fmt={fmt} />} cursor={{ stroke: c.axis, strokeWidth: 1 }} isAnimationActive={false} />
          {series.map((s) => (
            <Line key={s.key} dataKey={s.key} name={s.label} stroke={s.color} strokeWidth={2} dot={false} activeDot={{ r: 4, stroke: c.surface, strokeWidth: 2 }} isAnimationActive={false} connectNulls={false} strokeLinejoin="round" strokeLinecap="round" />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Columns for a value per quarter (e.g. reported 13F value). */
export function QuarterColumns({ rows, height = 200 }: { rows: { p: string; v: number }[]; height?: number }) {
  const c = useChartColors();
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={rows} margin={{ top: 8, right: 4, bottom: 0, left: 0 }} barCategoryGap={2}>
        <CartesianGrid stroke={c.grid} vertical={false} />
        <XAxis dataKey="p" tickFormatter={(p: string) => (p.slice(5, 7) === '12' ? p.slice(0, 4) : '')} interval={0} stroke={c.axis} tick={{ fill: c.muted }} tickLine={false} />
        <YAxis tickFormatter={(v: number) => money(v, 0)} stroke={c.axis} tick={{ fill: c.muted }} tickLine={false} axisLine={false} width={54} />
        <Tooltip
          cursor={{ fill: c.grid, opacity: 0.5 }}
          isAnimationActive={false}
          content={({ active, payload }) =>
            active && payload?.length ? (
              <div className="tt">
                <div className="h">{periodLabel(String(payload[0].payload.p))}</div>
                <b>{money(Number(payload[0].value), 2)}</b>
              </div>
            ) : null
          }
        />
        <Bar dataKey="v" fill={c.series[0]} radius={[4, 4, 0, 0]} maxBarSize={24} isAnimationActive={false} />
      </BarChart>
    </ResponsiveContainer>
  );
}

/** Tiny trend line: de-emphasis ink with the latest point in the accent. */
export function Sparkline({ values, width = 120, height = 32 }: { values: (number | null)[]; width?: number; height?: number }) {
  const pts = values.map((v, i) => [i, v] as const).filter((p): p is readonly [number, number] => p[1] !== null);
  if (pts.length < 2) return <svg width={width} height={height} aria-hidden="true" />;
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const sx = (x: number) => 4 + ((x - x0) / (x1 - x0 || 1)) * (width - 8);
  const sy = (y: number) => height - 4 - ((y - y0) / (y1 - y0 || 1)) * (height - 8);
  const d = pts.map((p, i) => `${i ? 'L' : 'M'}${sx(p[0]).toFixed(1)},${sy(p[1]).toFixed(1)}`).join('');
  const last = pts[pts.length - 1];
  const up = last[1] >= pts[0][1];
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true" style={{ display: 'block' }}>
      <path d={d} fill="none" stroke="var(--muted)" strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={sx(last[0])} cy={sy(last[1])} r={3} fill={up ? 'var(--up)' : 'var(--down)'} stroke="var(--surface)" strokeWidth={1.5} />
    </svg>
  );
}
