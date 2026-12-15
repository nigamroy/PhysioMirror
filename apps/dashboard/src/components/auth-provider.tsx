'use client';

/**
 * Client-side auth context.
 *
 * On mount it restores tokens from localStorage and validates them against
 * `GET /auth/me`, transparently trying `POST /auth/refresh` once when the
 * access token has expired (30 min lifetime). All dashboard pages are
 * client components because auth state lives entirely in the browser — see
 * README for the tradeoff discussion.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';

import { api } from '@/lib/client';
import { clearTokens, loadTokens, saveTokens } from '@/lib/session';
import type { MeOut } from '@/lib/types';

export interface AuthContextValue {
  /** null while the stored session is being restored. */
  me: MeOut | null;
  accessToken: string | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<MeOut>;
  logout: () => Promise<void>;
}

export const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<MeOut | null>(null);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;

    async function restore() {
      const { accessToken: storedAccess, refreshToken: storedRefresh } = loadTokens();
      if (!storedAccess && !storedRefresh) {
        setLoading(false);
        return;
      }
      try {
        let token = storedAccess;
        let meOut: MeOut | null = null;
        if (token) {
          try {
            meOut = await api.me(token);
          } catch {
            meOut = null;
          }
        }
        if (!meOut && storedRefresh) {
          const pair = await api.refresh(storedRefresh);
          saveTokens(pair);
          token = pair.access_token;
          meOut = await api.me(token);
        }
        if (cancelled) return;
        if (meOut && token) {
          setAccessToken(token);
          setMe(meOut);
        } else {
          clearTokens();
        }
      } catch {
        if (!cancelled) clearTokens();
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void restore();
    return () => {
      cancelled = true;
    };
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    const pair = await api.login(email, password);
    saveTokens(pair);
    const meOut = await api.me(pair.access_token);
    setAccessToken(pair.access_token);
    setMe(meOut);
    return meOut;
  }, []);

  const logout = useCallback(async () => {
    const { refreshToken } = loadTokens();
    if (refreshToken) {
      try {
        await api.logout(refreshToken);
      } catch {
        // Best-effort server-side revocation; local cleanup always proceeds.
      }
    }
    clearTokens();
    setAccessToken(null);
    setMe(null);
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({ me, accessToken, loading, login, logout }),
    [me, accessToken, loading, login, logout],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}
