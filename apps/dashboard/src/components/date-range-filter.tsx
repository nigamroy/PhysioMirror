'use client';

/**
 * Trailing-window preset chips (7 / 30 / 90 days / all) shared by the
 * patient-detail charts and session list.
 */
import { DATE_RANGE_PRESETS, type DateRangePreset } from '@/lib/date-range';

export function DateRangeFilter({
  value,
  onChange,
}: {
  value: DateRangePreset;
  onChange: (preset: DateRangePreset) => void;
}) {
  return (
    <div role="group" aria-label="Date range" className="flex flex-wrap items-center gap-1.5">
      {DATE_RANGE_PRESETS.map((preset) => (
        <button
          key={preset.id}
          type="button"
          aria-pressed={value === preset.id}
          onClick={() => onChange(preset.id)}
          className={`rounded-full border px-2.5 py-1 text-xs font-medium transition ${
            value === preset.id
              ? 'border-teal-600 bg-teal-50 text-teal-800'
              : 'border-slate-300 text-slate-600 hover:bg-slate-100'
          }`}
        >
          {preset.label}
        </button>
      ))}
    </div>
  );
}
