import type { ReactNode } from 'react';

export function LoadingBlock({ label = 'Loading…' }: { label?: string }) {
  return <p className="py-6 text-sm text-slate-500">{label}</p>;
}

/** Border-based spinner (CSS animation in globals.css). */
export function Spinner() {
  return <span aria-hidden className="spinner" />;
}

/**
 * Skeleton shimmer rows for loading lists/tables — a stack of placeholder
 * bars animated via the `.skeleton` class in globals.css. The label is
 * visually hidden but announced to screen readers.
 */
export function SkeletonRows({ label = 'Loading…', rows = 3 }: { label?: string; rows?: number }) {
  return (
    <div role="status" aria-label={label} className="flex flex-col gap-2 py-2">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} aria-hidden className="skeleton h-4" style={{ width: `${88 - i * 12}%` }} />
      ))}
    </div>
  );
}

export function ErrorBlock({ message }: { message: string }) {
  return (
    <div
      role="alert"
      className="rounded-md border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800"
    >
      {message}
    </div>
  );
}

/**
 * Calm empty state — a small inline icon, a title and an optional hint.
 * Used for "no patients" / "no alerts" instead of a bare text line.
 */
export function EmptyState({
  title,
  hint,
  tone = 'neutral',
}: {
  title: string;
  hint?: string;
  /** 'calm' renders a green check (all-clear); 'neutral' a slate inbox. */
  tone?: 'neutral' | 'calm';
}) {
  const iconWrap =
    tone === 'calm' ? 'bg-emerald-50 text-emerald-600' : 'bg-slate-100 text-slate-400';
  return (
    <div className="flex flex-col items-center gap-2 py-8 text-center">
      <span
        aria-hidden
        className={`flex h-10 w-10 items-center justify-center rounded-full ${iconWrap}`}
      >
        {tone === 'calm' ? (
          <svg viewBox="0 0 20 20" fill="currentColor" className="h-5 w-5">
            <path
              fillRule="evenodd"
              d="M16.7 5.3a1 1 0 0 1 0 1.4l-7 7a1 1 0 0 1-1.4 0l-3-3a1 1 0 1 1 1.4-1.4l2.3 2.29 6.3-6.29a1 1 0 0 1 1.4 0Z"
              clipRule="evenodd"
            />
          </svg>
        ) : (
          <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" className="h-5 w-5">
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={1.5}
              d="M3 4h14v9H3V4Zm0 9 3.5-3.5M17 13l-3.5-3.5M7 16h6"
            />
          </svg>
        )}
      </span>
      <p className="text-sm font-medium text-slate-700">{title}</p>
      {hint ? <p className="max-w-sm text-xs text-slate-500">{hint}</p> : null}
    </div>
  );
}

export function Section({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="animate-fade-in rounded-lg border border-slate-200 bg-white p-5 shadow-sm">
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 className="text-base font-semibold text-slate-900">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}
