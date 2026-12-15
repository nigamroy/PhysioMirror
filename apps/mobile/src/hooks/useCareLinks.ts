import { useQuery } from '@tanstack/react-query';

import { listCareLinks } from '../lib/client';

/**
 * The signed-in caregiver/clinician's care links — used to resolve the
 * `patient_id` that staff roles must pass to plan/session endpoints.
 * Phase 3 assumes a single linked patient (the common caregiver case) and
 * uses the first link.
 */
export function useCareLinks() {
  return useQuery({ queryKey: ['careLinks'], queryFn: listCareLinks });
}

export function useLinkedPatientId(): {
  patientId: string | undefined;
  isLoading: boolean;
  isError: boolean;
  refetch: () => Promise<unknown>;
} {
  const query = useCareLinks();
  return {
    patientId: query.data?.[0]?.patient_id,
    isLoading: query.isLoading,
    isError: query.isError,
    refetch: query.refetch,
  };
}
