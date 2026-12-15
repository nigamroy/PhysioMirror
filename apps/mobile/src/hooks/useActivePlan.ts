import { useQuery } from '@tanstack/react-query';

import { getActivePlan } from '../lib/client';

/**
 * The signed-in patient's (or linked patient's) active plan.
 * `data === null` means the API answered 404 — no active plan assigned.
 * Pass `enabled: false` to hold the query until a caregiver's linked
 * patient_id is known (the API requires it for staff roles).
 */
export function useActivePlan(patientId?: string, enabled = true) {
  return useQuery({
    queryKey: ['activePlan', patientId ?? 'self'],
    queryFn: () => getActivePlan(patientId),
    enabled,
  });
}
