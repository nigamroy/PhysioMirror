/**
 * Global jest mocks for native-only modules used by the app shell.
 * Test files can still override these with their own jest.mock calls.
 */
const { jest } = require('@jest/globals');

// react-native-safe-area-context needs native metrics at runtime;
// inline mock returns zero insets and a fixed frame.
jest.mock('react-native-safe-area-context', () => {
  const insets = { top: 0, bottom: 0, left: 0, right: 0 };
  const frame = { x: 0, y: 0, width: 320, height: 640 };
  const Passthrough = ({ children }) => children ?? null;
  return {
    SafeAreaProvider: Passthrough,
    SafeAreaView: Passthrough,
    SafeAreaInsetsContext: { Consumer: Passthrough, Provider: Passthrough },
    useSafeAreaInsets: () => insets,
    useSafeAreaFrame: () => frame,
    initialWindowMetrics: { insets, frame },
  };
});

// Device locale — deterministic 'en' for tests.
jest.mock('expo-localization', () => ({
  getLocales: () => [{ languageCode: 'en', languageTag: 'en-US' }],
  getCalendars: () => [],
}));

// Constants.expoConfig?.version is rendered on the settings screen.
jest.mock('expo-constants', () => ({
  __esModule: true,
  default: { expoConfig: { version: '0.1.0' } },
}));

// --- Phase 4 native-module mocks -------------------------------------------
// VisionCamera v5, worklets, Nitro and the local pose-landmarker module are
// all native-only — they cannot load under jest. Tests exercise the pose
// pipeline through ReplaySource instead.
jest.mock('react-native-vision-camera', () => {
  const React = require('react');
  const { View } = require('react-native');
  return {
    __esModule: true,
    Camera: (props) => React.createElement(View, props),
    useCameraDevice: () => undefined,
    useCameraDevices: () => [],
    useFrameOutput: () => ({}),
    usePreviewOutput: () => ({}),
    useCameraPermission: () => ({
      status: 'not-determined',
      hasPermission: false,
      canRequestPermission: true,
      requestPermission: jest.fn(() => Promise.resolve(true)),
    }),
    CommonResolutions: {
      VGA_16_9: { width: 480, height: 854 },
      VGA_4_3: { width: 480, height: 640 },
    },
    VisionCamera: {},
  };
});

jest.mock('react-native-worklets', () => ({
  scheduleOnRN: (fn, ...args) => fn(...args),
  runOnJS:
    (fn) =>
    (...args) =>
      fn(...args),
}));

jest.mock('react-native-nitro-modules', () => ({
  NitroModules: {
    createHybridObject: () => {
      throw new Error('Nitro hybrid objects are not available in jest');
    },
  },
}));

jest.mock('@physiomirror/pose-landmarker', () => ({
  createPoseLandmarker: () => {
    throw new Error('pose-landmarker is not available in jest');
  },
}));

jest.mock('expo-speech', () => ({
  speak: jest.fn(),
  stop: jest.fn(),
}));

// --- Phase 5 mocks -----------------------------------------------------------
// expo-notifications / netinfo are native-only; tests assert on the jest
// functions (e.g. scheduleNotificationAsync) directly.
jest.mock('expo-notifications', () => ({
  setNotificationHandler: jest.fn(),
  setNotificationChannelAsync: jest.fn(() => Promise.resolve(null)),
  getPermissionsAsync: jest.fn(() => Promise.resolve({ granted: true, canAskAgain: true })),
  requestPermissionsAsync: jest.fn(() => Promise.resolve({ granted: true })),
  scheduleNotificationAsync: jest.fn(() => Promise.resolve('notif-id')),
  cancelAllScheduledNotificationsAsync: jest.fn(() => Promise.resolve()),
  getAllScheduledNotificationsAsync: jest.fn(() => Promise.resolve([])),
  addNotificationResponseReceivedListener: jest.fn(() => ({
    remove: jest.fn(),
  })),
  SchedulableTriggerInputTypes: {
    CALENDAR: 'calendar',
    DAILY: 'daily',
    WEEKLY: 'weekly',
    MONTHLY: 'monthly',
    YEARLY: 'yearly',
    DATE: 'date',
    TIME_INTERVAL: 'timeInterval',
  },
  AndroidImportance: { DEFAULT: 3 },
}));

jest.mock('@react-native-community/netinfo', () => ({
  __esModule: true,
  default: {
    addEventListener: jest.fn(() => jest.fn()),
    fetch: jest.fn(() => Promise.resolve({ isConnected: true })),
  },
}));

// expo-sqlite → in-memory fake supporting the outbox statements.
jest.mock('expo-sqlite', () => ({
  openDatabaseAsync: jest.fn(() => Promise.resolve(require('./testing/fakeDb').getFakeDb())),
}));

// --- Motion kit mocks ----------------------------------------------------------
// react-native-reanimated needs its native worklets runtime; a lightweight
// local mock swaps Animated.View/createAnimatedComponent for plain RN
// components and makes animation helpers resolve to their target values.
// (The package's own mock.js still imports worklets internals — this avoids it.)
jest.mock('react-native-reanimated', () => {
  const RN = require('react-native');
  const ID = (x) => x;
  const Animated = {
    View: RN.View,
    Text: RN.Text,
    Image: RN.Image,
    ScrollView: RN.ScrollView,
    FlatList: RN.FlatList,
    createAnimatedComponent: ID,
  };
  return {
    __esModule: true,
    default: Animated,
    ...Animated,
    useSharedValue: (init) => ({ value: init }),
    useAnimatedStyle: (fn) => fn(),
    useAnimatedProps: (fn) => fn(),
    useDerivedValue: (fn) => ({ value: fn() }),
    useAnimatedReaction: () => {},
    useReducedMotion: () => false,
    cancelAnimation: () => {},
    withTiming: (toValue) => toValue,
    withSpring: (toValue) => toValue,
    withDecay: (toValue) => toValue,
    withDelay: (_delayMs, next) => next,
    withRepeat: ID,
    withSequence: (...animations) => animations[animations.length - 1],
    interpolate: () => 0,
    interpolateColor: () => undefined,
    Extrapolation: { CLAMP: 'clamp', EXTEND: 'extend', IDENTITY: 'identity' },
    Easing: {
      linear: ID,
      ease: ID,
      quad: ID,
      in: ID,
      out: ID,
      inOut: ID,
      bezier: () => ID,
    },
    runOnJS:
      (fn) =>
      (...args) =>
        fn(...args),
  };
});

// expo-haptics is native-only; keep jest functions so tests can assert calls.
jest.mock('expo-haptics', () => ({
  impactAsync: jest.fn(() => Promise.resolve()),
  notificationAsync: jest.fn(() => Promise.resolve()),
  selectionAsync: jest.fn(() => Promise.resolve()),
  performAndroidHapticsAsync: jest.fn(() => Promise.resolve()),
  ImpactFeedbackStyle: { Light: 'light', Medium: 'medium', Heavy: 'heavy' },
  NotificationFeedbackType: { Success: 'success', Warning: 'warning', Error: 'error' },
  AndroidHaptics: {},
}));
