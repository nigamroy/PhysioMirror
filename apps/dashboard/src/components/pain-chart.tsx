'use client';

/**
 * Pain trend chart — pain score (0–10) over time, one marker colour per
 * timing bucket (before / after / adhoc). Fixed dimensions for jsdom.
 */
import { CartesianGrid, Line, LineChart, Tooltip, XAxis, YAxis } from 'recharts';

import type { PainPoint } from '@/lib/types';

interface Row {
  label: string;
  score: number;
  timing: string;
  location: string | null;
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

export function PainChart({ points }: { points: PainPoint[] }) {
  const data: Row[] = points.map((p) => ({
    label: tickLabel(p.recorded_at),
    score: p.score,
    timing: p.timing,
    location: p.location ?? null,
  }));

  if (data.length === 0) {
    return <p className="text-sm text-slate-500">No pain entries recorded yet.</p>;
  }

  return (
    <div data-testid="pain-chart" className="overflow-x-auto">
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
          domain={[0, 10]}
          label={{ value: '0–10', position: 'insideTopLeft', fontSize: 11 }}
        />
        <Tooltip
          formatter={(value, _name, item) => {
            const row = (item as { payload?: Row }).payload;
            const location = row?.location ? `, ${row.location}` : '';
            return [`${String(value)} / 10`, `Pain (${row?.timing ?? ''}${location})`];
          }}
        />
        <Line
          type="monotone"
          dataKey="score"
          stroke="#dc2626"
          strokeWidth={2}
          dot={{ r: 3 }}
          name="Pain score"
          isAnimationActive
          animationDuration={800}
          animationEasing="ease-out"
        />
      </LineChart>
    </div>
  );
}
