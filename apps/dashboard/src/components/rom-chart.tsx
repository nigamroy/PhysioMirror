'use client';

/**
 * ROM trend chart — per-session max peak angle for one plan item.
 * Fixed dimensions (no ResponsiveContainer) so it renders deterministically
 * in jsdom tests.
 */
import { CartesianGrid, Line, LineChart, Tooltip, XAxis, YAxis } from 'recharts';

import type { RomPoint } from '@/lib/types';

interface Row {
  label: string;
  angle: number | null;
}

/** Axis label for one timestamp — raw value when it can't be parsed. */
function tickLabel(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function RomChart({ points }: { points: RomPoint[] }) {
  const data: Row[] = points.map((p) => ({
    label: tickLabel(p.recorded_at),
    angle: p.max_peak_angle,
  }));

  if (data.length === 0) {
    return (
      <p className="text-sm text-slate-500">
        No sessions recorded yet for this exercise — the ROM trend will appear once the patient
        trains.
      </p>
    );
  }

  return (
    <div data-testid="rom-chart" className="overflow-x-auto">
      <LineChart
        width={640}
        height={260}
        data={data}
        margin={{ top: 8, right: 16, bottom: 8, left: 0 }}
      >
        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
        <XAxis dataKey="label" tick={{ fontSize: 11 }} stroke="#64748b" />
        <YAxis
          tick={{ fontSize: 11 }}
          stroke="#64748b"
          domain={[0, 'auto']}
          label={{ value: '°', position: 'insideTopLeft', fontSize: 11 }}
        />
        <Tooltip formatter={(value) => [`${String(value)}°`, 'Peak angle']} />
        <Line
          type="monotone"
          dataKey="angle"
          stroke="#0d9488"
          strokeWidth={2}
          dot={{ r: 3 }}
          connectNulls
          name="Peak angle"
          isAnimationActive
          animationDuration={800}
          animationEasing="ease-out"
        />
      </LineChart>
    </div>
  );
}
