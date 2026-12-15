/**
 * Research-use consent bookkeeping.
 *
 * The user accepts the disclaimer/consent screen once, before sign-in, so the
 * acceptance is recorded locally immediately (`CONSENT_ACCEPTED`) and a
 * `CONSENT_PENDING_SYNC` flag is set. Once authenticated, `syncConsent()`
 * POSTs the record to /api/v1/consents and clears the flag; if the app was
 * offline the flag survives and the sync is retried on the next launch/login.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';

import { createConsent } from './client';
import { CONSENT_ACCEPTED, CONSENT_PENDING_SYNC, CONSENT_RECORDING_UPLOAD } from './storage';

/** Consent record identity — bump `version` when the copy changes. */
export const CONSENT_TYPE = 'research_prototype';
export const CONSENT_VERSION = '1.0';

/** Consent type for uploading recorded landmark sequences (P3-T5/P6-T3). */
export const RECORDING_UPLOAD_CONSENT_TYPE = 'recording_upload';

export async function hasAcceptedConsent(): Promise<boolean> {
  return (await AsyncStorage.getItem(CONSENT_ACCEPTED)) === 'yes';
}

/**
 * Whether the user has opted in to uploading session landmark recordings.
 * The local flag is the gate — absent/denied means recordings stay
 * device-only (`uploadable: false`). Never defaults to true.
 */
export async function hasRecordingUploadConsent(): Promise<boolean> {
  return (await AsyncStorage.getItem(CONSENT_RECORDING_UPLOAD)) === 'yes';
}

/**
 * Grant or revoke recording-upload consent. The local flag flips
 * immediately; the server consent record is best-effort (the upload path
 * must re-check the flag before sending anyway).
 */
export async function setRecordingUploadConsent(granted: boolean): Promise<void> {
  await AsyncStorage.setItem(CONSENT_RECORDING_UPLOAD, granted ? 'yes' : 'no');
  try {
    await createConsent({
      consent_type: RECORDING_UPLOAD_CONSENT_TYPE,
      granted,
      version: CONSENT_VERSION,
    });
  } catch {
    // Offline / unauthenticated — the local flag still governs.
  }
}

/** Record the acceptance locally and mark it for server sync. */
export async function recordConsentLocally(): Promise<void> {
  await AsyncStorage.setItem(CONSENT_ACCEPTED, 'yes');
  await AsyncStorage.setItem(CONSENT_PENDING_SYNC, 'yes');
}

/**
 * Push a pending consent record to the API. Safe to call on every launch and
 * after every sign-in — it no-ops when nothing is pending, and leaves the
 * flag in place when the request fails (offline, 401 mid-refresh, …).
 */
export async function syncPendingConsent(): Promise<void> {
  const pending = await AsyncStorage.getItem(CONSENT_PENDING_SYNC);
  if (pending !== 'yes') return;
  try {
    await createConsent({
      consent_type: CONSENT_TYPE,
      granted: true,
      version: CONSENT_VERSION,
    });
    await AsyncStorage.removeItem(CONSENT_PENDING_SYNC);
  } catch {
    // Stay pending — retried on next launch / sign-in.
  }
}
