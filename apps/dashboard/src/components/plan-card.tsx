'use client';

/**
 * Active (or latest) plan card: plan metadata + plan_items table.
 */
import { describeOverrides, exerciseName, formatDate } from '@/lib/format';
import type { ExerciseTemplateOut, PlanOut } from '@/lib/types';

const STATUS_TONES: Record<PlanOut['status'], string> = {
  active: 'bg-emerald-100 text-emerald-800',
  draft: 'bg-slate-100 text-slate-600',
  completed: 'bg-sky-100 text-sky-800',
  cancelled: 'bg-red-100 text-red-700',
};

export function PlanCard({
  plan,
  templates,
}: {
  plan: PlanOut;
  templates: Map<string, ExerciseTemplateOut>;
}) {
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-slate-600">
        <span
          className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ${STATUS_TONES[plan.status]}`}
        >
          {plan.status}
        </span>
        <span>
          {formatDate(plan.start_date)} → {plan.end_date ? formatDate(plan.end_date) : 'ongoing'}
        </span>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
              <th className="py-2 pr-4 font-medium">Exercise</th>
              <th className="py-2 pr-4 font-medium">Side</th>
              <th className="py-2 pr-4 font-medium">Sets × Reps</th>
              <th className="py-2 pr-4 font-medium">Hold (s)</th>
              <th className="py-2 pr-4 font-medium">Freq / day</th>
              <th className="py-2 font-medium">Parameter overrides</th>
            </tr>
          </thead>
          <tbody>
            {plan.items.map((item) => (
              <tr key={item.id} className="border-b border-slate-100 last:border-0">
                <td className="py-2 pr-4 font-medium text-slate-800">
                  {exerciseName(templates.get(item.exercise_template_id))}
                </td>
                <td className="py-2 pr-4 capitalize text-slate-700">{item.side}</td>
                <td className="py-2 pr-4 text-slate-700">
                  {item.sets} × {item.reps}
                </td>
                <td className="py-2 pr-4 text-slate-700">{item.hold_seconds}</td>
                <td className="py-2 pr-4 text-slate-700">{item.frequency_per_day}</td>
                <td className="py-2 text-xs text-slate-600">{describeOverrides(item)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
