import { router } from 'expo-router';
import { useEffect } from 'react';

import { useAuth } from '../context/AuthContext';
import type { UserRole } from '../lib/client';

/** Where each mobile-supported role lands after sign-in. */
export function homeRouteForRole(role: string | null | undefined): '/home' | '/caregiver' | '/' {
  if (role === 'caregiver') return '/caregiver';
  if (role === 'patient' || role === 'self_user') return '/home';
  // Clinician/admin have no mobile home — the index gate shows the
  // "use the web dashboard" notice.
  return '/';
}

/**
 * True for roles that read/write their OWN patient-scoped data (patient +
 * self-serve user) — used wherever a screen decides between "self" and a
 * linked `patient_id`. Caregivers/clinicians are never self-scoped.
 */
export function isSelfDataRole(role: string | null | undefined): boolean {
  return role === 'patient' || role === 'self_user';
}

/**
 * Role guard for (app) screens: returns `true` when the signed-in user's
 * role is allowed; otherwise redirects them to their own home and returns
 * `false` so the screen can render nothing while the redirect happens.
 */
export function useRoleGuard(allowed: UserRole | UserRole[]): boolean {
  const { user } = useAuth();
  const allowedRoles = Array.isArray(allowed) ? allowed : [allowed];
  const role = user?.user.role as UserRole | undefined;
  const isAllowed = !!role && allowedRoles.includes(role);

  useEffect(() => {
    if (user && !isAllowed) {
      router.replace(homeRouteForRole(user.user.role));
    }
  }, [user, isAllowed]);

  return isAllowed;
}
