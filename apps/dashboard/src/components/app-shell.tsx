'use client';

/**
 * Persistent dashboard chrome: disclaimer ribbon, header with app name +
 * user menu, and a sidebar with the primary navigation.
 */
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useState, type ReactNode } from 'react';

import { useAuth } from './auth-provider';

const NAV_ITEMS = [
  { href: '/digest', label: 'Digest' },
  { href: '/patients', label: 'Patients' },
  { href: '/alerts', label: 'Alerts' },
];

export function AppShell({ children }: { children: ReactNode }) {
  const { me, logout } = useAuth();
  const pathname = usePathname();
  const router = useRouter();
  const [menuOpen, setMenuOpen] = useState(false);

  async function handleLogout() {
    await logout();
    router.replace('/login');
  }

  return (
    <div className="flex min-h-screen flex-col">
      <div
        role="alert"
        className="border-b border-amber-300 bg-amber-50 px-4 py-1.5 text-center text-xs font-medium text-amber-900 print:hidden"
      >
        Research prototype — not a certified medical device
      </div>

      <header className="flex items-center justify-between border-b border-slate-200 bg-white px-4 py-3 sm:px-6 print:hidden">
        <Link
          href="/patients"
          className="flex items-center gap-2.5 text-base font-semibold tracking-tight text-slate-900"
        >
          {/* eslint-disable-next-line @next/next/no-img-element -- static mark, no optimization needed */}
          <img src="/logo.png" alt="" className="h-7 w-7 rounded-md" />
          <span>
            PhysioMirror <span className="font-normal text-slate-500">Clinician Dashboard</span>
          </span>
        </Link>

        <div className="relative">
          <button
            type="button"
            onClick={() => setMenuOpen((open) => !open)}
            className="flex items-center gap-2 rounded-md px-3 py-1.5 text-sm text-slate-700 transition-colors hover:bg-slate-100"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            aria-label={me?.user.email ? `Account menu for ${me.user.email}` : 'Account menu'}
          >
            <span className="hidden sm:inline">{me?.user.email ?? ''}</span>
            <span aria-hidden>▾</span>
          </button>
          {menuOpen ? (
            <div
              role="menu"
              className="absolute right-0 z-20 mt-1 w-56 rounded-md border border-slate-200 bg-white py-1 shadow-lg"
            >
              <div className="border-b border-slate-100 px-3 py-2 text-xs text-slate-500">
                {me?.clinician_profile?.organization ?? me?.user.email}
              </div>
              <button
                type="button"
                role="menuitem"
                onClick={() => void handleLogout()}
                className="block w-full px-3 py-2 text-left text-sm text-slate-700 transition-colors hover:bg-slate-100"
              >
                Sign out
              </button>
            </div>
          ) : null}
        </div>
      </header>

      <div className="flex flex-1">
        <aside className="w-44 shrink-0 border-r border-slate-200 bg-white px-2 py-4 print:hidden">
          <nav aria-label="Primary" className="flex flex-col gap-1">
            {NAV_ITEMS.map((item) => {
              const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? 'page' : undefined}
                  className={`rounded-md px-3 py-2 text-sm font-medium transition-colors ${
                    active
                      ? 'bg-teal-50 text-teal-800'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  {item.label}
                </Link>
              );
            })}
          </nav>
        </aside>

        {/* key remounts on navigation so the fade-in replays per page. */}
        <main
          key={pathname}
          className="animate-fade-in flex-1 px-4 py-6 sm:px-8 print:px-0 print:py-0"
        >
          {children}
        </main>
      </div>
    </div>
  );
}
