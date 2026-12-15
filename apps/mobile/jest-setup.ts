/**
 * Jest environment for the mobile app.
 *
 * - expo-secure-store / AsyncStorage are replaced with in-memory mocks
 *   (jest.setup.js additionally mocks safe-area-context, expo-localization
 *   and expo-constants).
 * - expo-router is mocked to a no-navigation router; tests assert on
 *   `router.push` / `router.replace` calls instead of real navigation.
 * - `global.fetch` is NOT mocked here — tests stub the typed wrappers in
 *   src/lib/client via jest.spyOn, which keeps request-shape bugs visible.
 */
import { jest } from '@jest/globals';

// In-memory SecureStore (name must start with `mock` for jest.mock factories).
const mockSecureStore = new Map<string, string>();

jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn((key: string) => Promise.resolve(mockSecureStore.get(key) ?? null)),
  setItemAsync: jest.fn((key: string, value: string) => {
    mockSecureStore.set(key, value);
    return Promise.resolve();
  }),
  deleteItemAsync: jest.fn((key: string) => {
    mockSecureStore.delete(key);
    return Promise.resolve();
  }),
}));

jest.mock('@react-native-async-storage/async-storage', () =>
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

const mockRouter = {
  push: jest.fn(),
  replace: jest.fn(),
  back: jest.fn(),
};

jest.mock('expo-router', () => {
  const Passthrough = ({ children }: { children?: unknown }) => children ?? null;
  return {
    router: mockRouter,
    useRouter: () => mockRouter,
    useLocalSearchParams: () => ({}),
    Redirect: () => null,
    Stack: Object.assign(Passthrough, { Screen: () => null }),
    Link: Passthrough,
  };
});

/** Test handle for asserting navigation. */
export const routerMock = mockRouter;

/** Reset all stores/mocks between tests (called from test files). */
export function resetMockStores(): void {
  mockSecureStore.clear();
  mockRouter.push.mockReset();
  mockRouter.replace.mockReset();
  mockRouter.back.mockReset();
}
