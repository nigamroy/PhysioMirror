import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithAuth } from '@/test/helpers';

import Home from '../page';

const replace = vi.hoisted(() => vi.fn());

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace, push: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/',
}));

describe('Home page', () => {
  it('shows the medical-device disclaimer', () => {
    renderWithAuth(<Home />);
    expect(
      screen.getByText(/research prototype — not a certified medical device/i),
    ).toBeInTheDocument();
  });

  it('redirects unauthenticated visitors to /login', () => {
    renderWithAuth(<Home />, {
      me: null,
      accessToken: null,
      loading: false,
      login: vi.fn(),
      logout: vi.fn(),
    });
    expect(replace).toHaveBeenCalledWith('/login');
  });
});
