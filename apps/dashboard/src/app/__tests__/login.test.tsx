import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AuthProvider } from '@/components/auth-provider';
import { ApiError, api } from '@/lib/client';
import type { MeOut } from '@/lib/types';

import LoginPage from '../login/page';

const replace = vi.hoisted(() => vi.fn());

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace, push: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/login',
}));

vi.mock('@/lib/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/client')>();
  return {
    ...actual,
    api: {
      login: vi.fn(),
      me: vi.fn(),
      refresh: vi.fn(),
      logout: vi.fn(),
    },
  };
});

const TOKEN_PAIR = { access_token: 'access-1', refresh_token: 'refresh-1', token_type: 'bearer' };
const ME: MeOut = {
  user: {
    id: 'u-1',
    email: 'clinician@rehabcoach.dev',
    phone: null,
    role: 'clinician',
    preferred_language: 'en',
    created_at: '2025-01-01T00:00:00Z',
  },
  patient_profile: null,
  clinician_profile: null,
};

function fillAndSubmit(email: string, password: string) {
  fireEvent.change(screen.getByLabelText(/email/i), { target: { value: email } });
  fireEvent.change(screen.getByLabelText(/password/i), { target: { value: password } });
  fireEvent.click(screen.getByRole('button', { name: /sign in/i }));
}

describe('LoginPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
  });

  it('submits credentials, stores tokens and redirects to /patients', async () => {
    vi.mocked(api.login).mockResolvedValue(TOKEN_PAIR);
    vi.mocked(api.me).mockResolvedValue(ME);

    render(
      <AuthProvider>
        <LoginPage />
      </AuthProvider>,
    );
    fillAndSubmit('clinician@rehabcoach.dev', 'Password123!');

    await waitFor(() => {
      expect(api.login).toHaveBeenCalledWith('clinician@rehabcoach.dev', 'Password123!');
    });
    await waitFor(() => {
      expect(replace).toHaveBeenCalledWith('/patients');
    });
    expect(window.localStorage.getItem('physiomirror.access_token')).toBe('access-1');
  });

  it('shows an error when the API rejects the credentials', async () => {
    vi.mocked(api.login).mockRejectedValue(new ApiError(401, 'Invalid credentials'));

    render(
      <AuthProvider>
        <LoginPage />
      </AuthProvider>,
    );
    fillAndSubmit('a@b.c', 'wrong-password');

    expect(await screen.findByText(/invalid email or password/i)).toBeInTheDocument();
    expect(replace).not.toHaveBeenCalled();
  });
});
