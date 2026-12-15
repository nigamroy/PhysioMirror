'use client';

/**
 * Route guard for authenticated, clinician-only pages.
 *
 * - restoring session → spinner
 * - no session → redirect to /login
 * - signed-in but not a clinician → "clinicians only" screen (the API would
 *   still enforce RBAC; this is the friendly UX gate)
 */
import { useRouter } from 'next/navigation';
import { useEffect, type ReactNode } from 'react';

import { useAuth } from './auth-provider';

export function AuthGuard({ children }: { children: ReactNode }) {
  const { me, loading, logout } = useAuth();
  const router = useRouter();

  const unauthenticated = !loading && me === null;

  useEffect(() => {
    if (unauthenticated) router.replace('/login');
  }, [unauthenticated, router]);

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center text-sm text-slate-500">
        Restoring session…
      </div>
    );
  }

  if (unauthenticated || me === null) {
    return (
      <div className="flex min-h-screen items-center justify-center text-sm text-slate-500">
        Redirecting to sign in…
      </div>
    );
  }

  if (me.user.role !== 'clinician') {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center gap-4 px-6">
        <div
          role="alert"
          className="rounded-md border border-red-300 bg-red-50 px-4 py-3 text-sm font-medium text-red-900"
        >
          This dashboard is for clinicians only. Your account role ({me.user.role}) does not have
          access.
        </div>
        <button
          type="button"
          onClick={() => {
            void logout();
            router.replace('/login');
          }}
          className="rounded-md bg-slate-800 px-4 py-2 text-sm font-medium text-white hover:bg-slate-700"
        >
          Sign out
        </button>
      </main>
    );
  }

  return <>{children}</>;
}
