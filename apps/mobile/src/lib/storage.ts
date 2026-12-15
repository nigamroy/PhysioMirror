/**
 * Local persistence keys and small helpers.
 *
 * - Secrets (JWTs) live in expo-secure-store (Keychain / Keystore).
 * - Non-secret preferences (language, consent flag, speak-reps toggle) live
 *   in AsyncStorage.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';

// Secure-store keys
const KEY_ACCESS_TOKEN = 'rc.accessToken';
const KEY_REFRESH_TOKEN = 'rc.refreshToken';

// AsyncStorage keys
export const PREF_LANGUAGE = 'rc.pref.language';
export const PREF_SPEAK_REPS = 'rc.pref.speakReps';
export const PREF_REMINDERS = 'rc.pref.reminders';
export const CONSENT_ACCEPTED = 'rc.consent.accepted.v1';
export const CONSENT_PENDING_SYNC = 'rc.consent.pendingSync';
/** Opt-in consent for uploading recorded landmark sequences (P3-T5). */
export const CONSENT_RECORDING_UPLOAD = 'rc.consent.recordingUpload.v1';

export interface StoredTokens {
  accessToken: string;
  refreshToken: string;
}

export async function saveTokens(tokens: StoredTokens): Promise<void> {
  await SecureStore.setItemAsync(KEY_ACCESS_TOKEN, tokens.accessToken);
  await SecureStore.setItemAsync(KEY_REFRESH_TOKEN, tokens.refreshToken);
}

export async function loadTokens(): Promise<StoredTokens | null> {
  const [accessToken, refreshToken] = await Promise.all([
    SecureStore.getItemAsync(KEY_ACCESS_TOKEN),
    SecureStore.getItemAsync(KEY_REFRESH_TOKEN),
  ]);
  if (!accessToken || !refreshToken) return null;
  return { accessToken, refreshToken };
}

export async function loadRefreshToken(): Promise<string | null> {
  return SecureStore.getItemAsync(KEY_REFRESH_TOKEN);
}

export async function clearTokens(): Promise<void> {
  await SecureStore.deleteItemAsync(KEY_ACCESS_TOKEN);
  await SecureStore.deleteItemAsync(KEY_REFRESH_TOKEN);
}

export async function getPref(key: string): Promise<string | null> {
  return AsyncStorage.getItem(key);
}

export async function setPref(key: string, value: string): Promise<void> {
  await AsyncStorage.setItem(key, value);
}
