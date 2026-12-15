/**
 * Client-side token storage.
 *
 * Research-prototype tradeoff: tokens live in `localStorage`, which is
 * readable by any script running on this origin (XSS exposure). The proper
 * production approach is an httpOnly, SameSite cookie set by the API or a
 * BFF layer — deliberately out of scope for Phase 6. See README.
 */
import type { TokenPair } from './types';

const ACCESS_KEY = 'physiomirror.access_token';
const REFRESH_KEY = 'physiomirror.refresh_token';

export interface StoredTokens {
  accessToken: string | null;
  refreshToken: string | null;
}

function storage(): Storage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function loadTokens(): StoredTokens {
  const store = storage();
  if (!store) return { accessToken: null, refreshToken: null };
  return {
    accessToken: store.getItem(ACCESS_KEY),
    refreshToken: store.getItem(REFRESH_KEY),
  };
}

export function saveTokens(tokens: TokenPair): void {
  const store = storage();
  if (!store) return;
  store.setItem(ACCESS_KEY, tokens.access_token);
  store.setItem(REFRESH_KEY, tokens.refresh_token);
}

export function clearTokens(): void {
  const store = storage();
  if (!store) return;
  store.removeItem(ACCESS_KEY);
  store.removeItem(REFRESH_KEY);
}
