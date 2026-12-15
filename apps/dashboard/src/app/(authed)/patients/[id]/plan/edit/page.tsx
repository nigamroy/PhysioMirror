'use client';

/**
 * Plan editor page. Loads the patient's plans (active preferred, else the
 * most recent) plus the exercise template catalogue, then hands off to the
 * shared <PlanEditor>. Saving returns to the patient detail page.
 */
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';

import { useAuth } from '@/components/auth-provider';
import { ErrorBlock, LoadingBlock } from '@/components/feedback';
import { PlanChangeHistory } from '@/components/plan-change-history';
import { PlanEditor } from '@/components/plan-editor';
import { ProtocolPanel } from '@/components/protocol-panel';
import { ApiError, api } from '@/lib/client';
import type { ExerciseTemplateOut, PlanOut } from '@/lib/types';

function pickEditablePlan(plans: PlanOut[]): PlanOut | null {
  if (plans.length === 0) return null;
  const sorted = [...plans].sort(
    (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
  );
  return sorted.find((p) => p.status === 'active') ?? sorted[0];
}

export default function PlanEditPage() {
  const params = useParams<{ id: string }>();
  const patientId = params.id;
  const router = useRouter();
  const { accessToken } = useAuth();

  const [templates, setTemplates] = useState<ExerciseTemplateOut[] | null>(null);
  const [plan, setPlan] = useState<PlanOut | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Bumped when a protocol is applied — remounts the editor + history so
   * they show the freshly replaced plan instead of stale local state. */
  const [planEpoch, setPlanEpoch] = useState(0);

  useEffect(() => {
    if (!accessToken) return;
    let cancelled = false;
    const token = accessToken;

    async function load() {
      try {
        const [plans, templateList] = await Promise.all([
          api.listPlans(token, patientId),
          api.listExerciseTemplates(token),
        ]);
        if (cancelled) return;
        setPlan(pickEditablePlan(plans));
        setTemplates(templateList);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof ApiError ? err.message : 'Failed to load plan data');
        }
      }
    }

    void load();
    return () => {
      cancelled = true;
    };
  }, [accessToken, patientId]);

  return (
    <div className="flex max-w-4xl flex-col gap-6">
      <div>
        <Link href={`/patients/${patientId}`} className="text-xs text-teal-700 hover:underline">
          ← Back to patient
        </Link>
        <h1 className="mt-1 text-xl font-semibold tracking-tight text-slate-900">
          {plan ? 'Edit exercise plan' : 'New exercise plan'}
        </h1>
      </div>

      {error ? <ErrorBlock message={error} /> : null}
      {templates === null && !error ? <LoadingBlock label="Loading plan editor…" /> : null}

      {templates !== null ? (
        <section className="rounded-lg border border-slate-200 bg-white p-5 shadow-sm">
          <PlanEditor
            key={`${plan?.id ?? 'new'}-${planEpoch}`}
            patientId={patientId}
            templates={templates}
            initialPlan={plan}
            onSaved={() => router.push(`/patients/${patientId}`)}
            onCancel={() => router.push(`/patients/${patientId}`)}
          />
        </section>
      ) : null}

      {/* Protocol shortcuts — only meaningful for an existing plan. */}
      {plan !== null && templates !== null ? (
        <section className="rounded-lg border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="mb-1 text-base font-semibold text-slate-900">Apply protocol</h2>
          <p className="mb-3 text-xs text-slate-500">
            Replace this plan&apos;s items with a protocol template&apos;s week-by-week schedule.
          </p>
          <ProtocolPanel
            planId={plan.id}
            templates={templates}
            onApplied={(updated) => {
              setPlan(updated);
              setPlanEpoch((epoch) => epoch + 1);
            }}
          />
        </section>
      ) : null}

      {/* Phase 5/6 audit log — only meaningful for an existing plan. */}
      {plan !== null ? (
        <section className="rounded-lg border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="mb-3 text-base font-semibold text-slate-900">Change history</h2>
          <PlanChangeHistory key={planEpoch} planId={plan.id} />
        </section>
      ) : null}
    </div>
  );
}
