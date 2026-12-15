import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import i18n from '../i18n';
import { listTemplates, type ExerciseTemplateOut, type PlanItemOut } from '../lib/client';

/** Exercise template catalogue — static per server seed, cache aggressively. */
export function useTemplates() {
  return useQuery({
    queryKey: ['exerciseTemplates'],
    queryFn: listTemplates,
    staleTime: Infinity,
  });
}

function humanizeKey(key: string): string {
  return key.replace(/[_-]+/g, ' ').replace(/\b\w/g, (char) => char.toUpperCase());
}

function displayNameKey(template: ExerciseTemplateOut): string | null {
  const raw = template.definition['displayNameKey'];
  return typeof raw === 'string' && raw.length > 0 ? raw : null;
}

/** Resolve a plan item's display name for one template. */
export function exerciseNameFor(
  template: ExerciseTemplateOut | undefined,
  t: (key: string) => string,
): string {
  if (!template) return '';
  const key = displayNameKey(template);
  if (key && i18n.exists(key)) return t(key);
  return humanizeKey(template.key);
}

/**
 * Translated display name for a plan item's exercise. Falls back to a
 * humanized template key when the template has no known i18n key, and to an
 * empty string while templates are still loading.
 */
export function useExerciseName(item: PlanItemOut | undefined): string {
  const { t } = useTranslation();
  const { data: templates } = useTemplates();
  if (!item) return '';
  const template = templates?.find((tpl) => tpl.id === item.exercise_template_id);
  return exerciseNameFor(template, t);
}
