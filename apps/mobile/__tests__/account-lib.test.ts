import AsyncStorage from '@react-native-async-storage/async-storage';
import { beforeEach, describe, expect, jest, test } from '@jest/globals';
import { Alert } from 'react-native';

import { resetMockStores, routerMock } from '../jest-setup';
import { confirmAndDeleteAccount, latestConsent, listConsents } from '../src/lib/account';
import * as client from '../src/lib/client';
import type { ConsentOut } from '../src/lib/client';
import { saveTokens } from '../src/lib/storage';

const RECORD_OLD: ConsentOut = {
  id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
  consent_type: 'research_prototype',
  granted: true,
  version: '0.9',
  timestamp: '2025-01-01T00:00:00Z',
};
const RECORD_NEW: ConsentOut = {
  id: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
  consent_type: 'research_prototype',
  granted: true,
  version: '1.0',
  timestamp: '2025-02-01T00:00:00Z',
};

beforeEach(async () => {
  jest.restoreAllMocks();
  jest.clearAllMocks();
  resetMockStores();
  await AsyncStorage.clear();
});

describe('latestConsent', () => {
  test('picks the newest research-consent record', () => {
    expect(latestConsent([RECORD_NEW, RECORD_OLD])).toEqual(RECORD_NEW);
    expect(latestConsent([RECORD_OLD, RECORD_NEW])).toEqual(RECORD_NEW);
  });

  test('ignores other consent types and returns null when empty', () => {
    expect(latestConsent([{ ...RECORD_NEW, consent_type: 'marketing' }])).toBeNull();
    expect(latestConsent([])).toBeNull();
  });
});

describe('listConsents', () => {
  test('GETs /api/v1/consents with the stored token, newest first', async () => {
    await saveTokens({ accessToken: 'tok-123', refreshToken: 'ref-456' });
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      status: 200,
      json: () => Promise.resolve([RECORD_OLD, RECORD_NEW]),
    } as Response);

    const records = await listConsents();

    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining('/api/v1/consents'),
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: 'Bearer tok-123' }),
      }),
    );
    expect(records[0].id).toBe(RECORD_NEW.id);
  });

  test('throws ApiError on a non-OK response', async () => {
    jest.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: false, status: 500 } as Response);
    await expect(listConsents()).rejects.toMatchObject({ status: 500 });
  });
});

describe('confirmAndDeleteAccount', () => {
  test('requires two confirmations, then deletes + signs out + routes to login', async () => {
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const deleteSpy = jest.spyOn(client, 'deleteMe').mockResolvedValue(undefined);
    const signOut = jest.fn<() => Promise<void>>().mockResolvedValue(undefined);

    confirmAndDeleteAccount(signOut);

    // First dialog — continue is destructive.
    expect(alertSpy).toHaveBeenCalledTimes(1);
    const firstButtons = alertSpy.mock.calls[0][2] ?? [];
    const continueButton = firstButtons.find((b) => b.style === 'destructive');
    expect(continueButton).toBeDefined();
    continueButton?.onPress?.();

    // Second dialog — the final gate.
    expect(alertSpy).toHaveBeenCalledTimes(2);
    const secondButtons = alertSpy.mock.calls[1][2] ?? [];
    const deleteButton = secondButtons.find((b) => b.style === 'destructive');
    expect(deleteButton).toBeDefined();
    await deleteButton?.onPress?.();
    // Flush the async deletion chain.
    await new Promise((resolve) => setImmediate(resolve));

    expect(deleteSpy).toHaveBeenCalled();
    expect(signOut).toHaveBeenCalled();
    expect(routerMock.replace).toHaveBeenCalledWith('/login');
  });

  test('a failed delete keeps the session (no sign-out)', async () => {
    jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    jest.spyOn(client, 'deleteMe').mockRejectedValue(new client.ApiError(500, 'boom'));
    const signOut = jest.fn<() => Promise<void>>().mockResolvedValue(undefined);

    confirmAndDeleteAccount(signOut);
    const alertSpy = jest.mocked(Alert.alert);
    alertSpy.mock.calls[0][2]?.find((b) => b.style === 'destructive')?.onPress?.();
    await alertSpy.mock.calls[1][2]?.find((b) => b.style === 'destructive')?.onPress?.();
    await new Promise((resolve) => setImmediate(resolve));

    expect(signOut).not.toHaveBeenCalled();
    expect(routerMock.replace).not.toHaveBeenCalled();
  });
});
