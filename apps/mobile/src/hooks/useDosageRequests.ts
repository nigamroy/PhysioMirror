import { useQuery } from '@tanstack/react-query';

import { listDosageRequests } from '../lib/client';

/**
 * Dosage-change requests for one patient, newest first (GET
 * /api/v1/patients/{id}/dosage-requests). Enabled once the linked
 * patient_id is known — caregivers must always scope by patient.
 */
export function useDosageRequests(patientId: string | undefined) {
  return useQuery({
    queryKey: ['dosageRequests', patientId],
    queryFn: () => listDosageRequests(patientId as string),
    enabled: patientId != null,
  });
}
