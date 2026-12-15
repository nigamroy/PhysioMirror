/**
 * Account & privacy helpers: data export, consent records, account deletion.
 *
 * - `shareAccountExport` pulls GET /api/v1/me/export and hands the JSON to
 *   the OS share sheet (React Native's built-in Share API) so the user can
 *   save or send the file wherever they like.
 * - `confirmAndDeleteAccount` runs the DELETE /api/v1/me flow behind a
 *   double Alert.alert confirmation; the local session is only dropped
 *   after the server delete succeeds.
 * - `listConsents` reads the caller's consent history (GET /api/v1/consents).
 *   client.ts's `request` helper is module-private, so this uses a minimal
 *   fetch with the stored access token — same endpoint shape as the typed
 *   wrappers.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { router } from 'expo-router';
import { Alert, Share } from 'react-native';

import i18n from '../i18n';
import { API_BASE_URL } from './api';
import { ApiError, deleteMe, exportMe, type ConsentOut } from './client';
import { CONSENT_TYPE } from './consent';
import { loadTokens, PREF_SPEAK_REPS } from './storage';

/** Export the caller's data and open the OS share sheet with the JSON. */
export async function shareAccountExport(): Promise<void> {
  const data = await exportMe();
  await Share.share({
    title: i18n.t('settings.exportTitle'),
    message: JSON.stringify(data, null, 2),
  });
}

/**
 * The caller's consent records, newest first. Throws ApiError on failure —
 * callers should fall back to the local consent flag (hasAcceptedConsent).
 */
export async function listConsents(): Promise<ConsentOut[]> {
  const tokens = await loadTokens();
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (tokens?.accessToken) headers.Authorization = `Bearer ${tokens.accessToken}`;

  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}/api/v1/consents`, { headers });
  } catch (cause) {
    throw new ApiError(0, cause instanceof Error ? cause.message : 'Network request failed');
  }
  if (!response.ok) {
    throw new ApiError(response.status, `Request failed (${response.status})`);
  }
  const records = (await response.json()) as ConsentOut[];
  return [...records].sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
}

/** The newest research-consent record, if any. */
export function latestConsent(records: ConsentOut[]): ConsentOut | null {
  const matching = records.filter((record) => record.consent_type === CONSENT_TYPE);
  if (matching.length === 0) return null;
  return [...matching].sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp))[0];
}

async function runAccountDeletion(signOut: () => Promise<void>): Promise<void> {
  try {
    await deleteMe();
  } catch {
    // Keep the session on failure — the user can retry.
    Alert.alert(i18n.t('common.error'));
    return;
  }
  await AsyncStorage.removeItem(PREF_SPEAK_REPS);
  await signOut();
  router.replace('/login');
}

/**
 * DELETE /api/v1/me behind a double confirmation. Both dialogs are
 * destructive-styled; the second is the final "cannot be undone" gate.
 * `signOut` comes from AuthContext — passed in so this module stays
 * usable outside a component tree.
 */
export function confirmAndDeleteAccount(signOut: () => Promise<void>): void {
  Alert.alert(i18n.t('settings.deleteConfirmTitle'), i18n.t('settings.deleteConfirmBody'), [
    { text: i18n.t('common.cancel'), style: 'cancel' },
    {
      text: i18n.t('account.deleteContinue'),
      style: 'destructive',
      onPress: () => {
        Alert.alert(i18n.t('account.deleteFinalTitle'), i18n.t('account.deleteFinalBody'), [
          { text: i18n.t('common.cancel'), style: 'cancel' },
          {
            text: i18n.t('settings.delete'),
            style: 'destructive',
            onPress: () => {
              void runAccountDeletion(signOut);
            },
          },
        ]);
      },
    },
  ]);
}
