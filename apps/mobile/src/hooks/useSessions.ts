import { useQuery } from '@tanstack/react-query';

import { listSessions, type SessionFilters } from '../lib/client';

/** Sessions visible to the caller (own for patients; linked for caregivers). */
export function useSessions(filters: SessionFilters = {}, enabled = true) {
  return useQuery({
    queryKey: ['sessions', filters],
    queryFn: () => listSessions(filters),
    enabled,
  });
}
