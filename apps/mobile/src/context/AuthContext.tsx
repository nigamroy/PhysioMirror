/**
 * Auth state for the app: token persistence in SecureStore, restore-on-launch
 * via the rotating /auth/refresh endpoint, and the signed-in `MeOut` profile.
 *
 * Tests inject a fake value through `AuthContext.Provider` directly; only the
 * real app mounts `AuthProvider` (which performs network I/O on mount).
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

import {
  login as apiLogin,
  logoutRemote,
  me as apiMe,
  refreshTokens,
  register as apiRegister,
  setAccessToken,
  type MeOut,
  type RegisterRequest,
} from '../lib/client';
import { syncPendingConsent } from '../lib/consent';
import { clearTokens, loadRefreshToken, loadTokens, saveTokens } from '../lib/storage';

export type AuthStatus = 'restoring' | 'signedOut' | 'signedIn';

export interface AuthValue {
  status: AuthStatus;
  user: MeOut | null;
  /** Sign in and resolve with the authenticated profile. */
  signIn: (email: string, password: string) => Promise<MeOut>;
  /** Self-register (patient/caregiver) and resolve with the profile. */
  registerAccount: (input: RegisterRequest) => Promise<MeOut>;
  signOut: () => Promise<void>;
}

export const AuthContext = createContext<AuthValue | null>(null);

export function useAuth(): AuthValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error('useAuth must be used inside AuthProvider');
  return value;
}

async function finishSignIn(
  pair: { access_token: string; refresh_token: string },
  setState: (status: AuthStatus, user: MeOut | null) => void,
): Promise<MeOut> {
  await saveTokens({
    accessToken: pair.access_token,
    refreshToken: pair.refresh_token,
  });
  setAccessToken(pair.access_token);
  const profile = await apiMe();
  setState('signedIn', profile);
  // Fire-and-forget: if the consent record hasn't reached the server yet
  // (accepted offline before sign-in), push it now.
  void syncPendingConsent();
  return profile;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<AuthStatus>('restoring');
  const [user, setUser] = useState<MeOut | null>(null);

  const setState = useCallback((next: AuthStatus, nextUser: MeOut | null) => {
    setStatus(next);
    setUser(nextUser);
  }, []);

  // Restore-on-launch: rotate the stored refresh token into a fresh pair.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const stored = await loadTokens();
      if (!stored) {
        if (!cancelled) setState('signedOut', null);
        return;
      }
      try {
        setAccessToken(stored.accessToken);
        const pair = await refreshTokens(stored.refreshToken);
        await saveTokens({
          accessToken: pair.access_token,
          refreshToken: pair.refresh_token,
        });
        setAccessToken(pair.access_token);
        const profile = await apiMe();
        if (!cancelled) {
          setState('signedIn', profile);
          void syncPendingConsent();
        }
      } catch {
        await clearTokens();
        setAccessToken(null);
        if (!cancelled) setState('signedOut', null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [setState]);

  const signIn = useCallback(
    async (email: string, password: string) => {
      const pair = await apiLogin(email, password);
      return finishSignIn(pair, setState);
    },
    [setState],
  );

  const registerAccount = useCallback(
    async (input: RegisterRequest) => {
      const pair = await apiRegister(input);
      return finishSignIn(pair, setState);
    },
    [setState],
  );

  const signOut = useCallback(async () => {
    const refreshToken = await loadRefreshToken();
    if (refreshToken) {
      try {
        await logoutRemote(refreshToken);
      } catch {
        // Logout is best-effort — local cleanup happens regardless.
      }
    }
    await clearTokens();
    setAccessToken(null);
    setState('signedOut', null);
  }, [setState]);

  const value = useMemo<AuthValue>(
    () => ({ status, user, signIn, registerAccount, signOut }),
    [status, user, signIn, registerAccount, signOut],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
