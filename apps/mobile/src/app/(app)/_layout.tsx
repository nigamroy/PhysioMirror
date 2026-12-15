import { Redirect, Stack } from 'expo-router';
import { useEffect } from 'react';
import { ActivityIndicator, View } from 'react-native';

import { ErrorBoundary } from '../../components/ErrorBoundary';
import { useAuth } from '../../context/AuthContext';
import { startSyncTriggers } from '../../lib/outbox';
import { handleReminderResponse, setupNotificationHandling } from '../../lib/reminders';

/**
 * Auth guard for the signed-in area. While the session restores we show a
 * spinner; signed-out users bounce to /login; staff roles (clinician/admin)
 * bounce to the index gate which shows the web-dashboard notice. Patients,
 * caregivers and self-serve users are allowed in.
 */
export default function AppLayout() {
  const { status, user } = useAuth();

  // Offline-outbox sync triggers + notification handling, once signed in.
  useEffect(() => {
    if (status !== 'signedIn') return;
    void setupNotificationHandling();
    const stopSync = startSyncTriggers();
    const stopReminderTaps = handleReminderResponse();
    return () => {
      stopSync();
      stopReminderTaps();
    };
  }, [status]);

  if (status === 'restoring') {
    return (
      <View className="flex-1 items-center justify-center bg-white">
        <ActivityIndicator size="large" color="#0369a1" />
      </View>
    );
  }
  if (status === 'signedOut' || !user) {
    return <Redirect href="/login" />;
  }
  const role = user.user.role;
  if (role !== 'patient' && role !== 'caregiver' && role !== 'self_user') {
    return <Redirect href="/" />;
  }
  return (
    <ErrorBoundary>
      <Stack screenOptions={{ headerShown: false }} />
    </ErrorBoundary>
  );
}
