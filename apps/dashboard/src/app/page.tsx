'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

import { useAuth } from '@/components/auth-provider';

/**
 * Entry point: authenticated clinicians go to the patient list, everyone
 * else goes to /login.
 */
export default function Home() {
  const { me, loading } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (loading) return;
    router.replace(me ? '/patients' : '/login');
  }, [me, loading, router]);

  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-6 px-6">
      <div
        role="alert"
        className="rounded-md border border-amber-300 bg-amber-50 px-4 py-3 text-sm font-medium text-amber-900"
      >
        Research prototype — not a certified medical device
      </div>
      <p className="text-sm text-slate-500">Redirecting…</p>
    </main>
  );
}
