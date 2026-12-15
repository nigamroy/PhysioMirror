# @physiomirror/mobile

Expo **development-build** React Native app for the PhysioMirror rehab-coaching
monorepo. Phase 0 scaffold.

## Requirements

- Node 20+, pnpm (monorepo root installs all workspace deps — run
  `pnpm install` at the repo root, **not** `npm install` here)
- Xcode (iOS) / Android Studio + SDK (Android)
- A physical device or emulator — **Expo Go cannot run this app**

## Why Expo Go is impossible

The pose pipeline (Phase 4) uses `react-native-vision-camera` v5 with a custom
BlazePose **frame-processor plugin** backed by `react-native-worklets` — native
code that does not exist in the Expo Go sandbox. The app must always run as a
development build (`expo-dev-client`).

## Getting started

```sh
# from the repo root
pnpm install

cd apps/mobile
cp .env.example .env            # set EXPO_PUBLIC_API_URL if not localhost:8000

# create + run the development build (first build takes a while)
pnpm android                    # or: pnpm ios

# afterwards, day-to-day dev:
pnpm start                      # expo start --dev-client, then connect the build
```

EAS Build is also configured: `eas build --profile development` produces an
internal-distribution dev-client build (see `eas.json`).

## Quality gates

```sh
pnpm typecheck                  # tsc --noEmit
pnpm lint                       # eslint .
pnpm test                       # jest (jest-expo + @testing-library/react-native)
pnpm api:types                  # regenerate src/lib/api-types.ts from services/api/openapi.json
```

## Layout

| Path                     | Purpose                                                                |
| ------------------------ | ---------------------------------------------------------------------- |
| `src/app/`               | expo-router routes (`_layout.tsx` = root Stack + React Query provider) |
| `src/pose/PoseSource.ts` | Pose-source contract (implementations in Phase 4)                      |
| `src/i18n/`              | i18next + `en.json`/`hi.json`/`mr.json` resources                      |
| `src/lib/api.ts`         | `API_BASE_URL` from `EXPO_PUBLIC_API_URL`                              |
| `src/components/`        | Shared UI (e.g. `DisclaimerBanner`)                                    |

## Phase 3 (app shell) notes

### Routes (expo-router)

| Route                 | Screen                                                                                                                   |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `/`                   | Entry gate — consent flag → auth → role home (staff get a "use the web dashboard" notice)                                |
| `/consent`            | First-launch disclaimer + consent (checkbox required)                                                                    |
| `/login`, `/register` | `(auth)` group — sign-in / self-register (patient, caregiver)                                                            |
| `/home`               | `(app)` patient home — today's exercises (`useActivePlan`)                                                               |
| `/plan/[itemId]`      | Exercise detail + clinician parameter overrides + Start (patient only)                                                   |
| `/exercise/[itemId]`  | Pose-coaching screen — pain-before → positioning → coaching → pain-after → summary                                       |
| `/caregiver`          | `(app)` caregiver read-only view — linked patient's plan + recent sessions                                               |
| `/progress`           | Adherence, ROM/pain trend charts, recent sessions, ad-hoc pain entry (patient); read-only with `?patientId=` (caregiver) |
| `/settings`           | Language (en/hi/mr), speak-reps pref, daily reminders toggle, export/delete account, logout                              |

`(app)` is guarded by `src/app/(app)/_layout.tsx` (signed-out → `/login`,
staff roles → `/`); per-screen role checks live in
`src/hooks/useRoleGuard.ts`. Auth/session state is in
`src/context/AuthContext.tsx` (restore-on-launch rotates the stored
refresh token via `POST /auth/refresh`).

`src/lib/client.ts` is a typed fetch wrapper over the generated
`src/lib/api-types.ts` (regenerate with `pnpm api:types`). JWTs live in
`expo-secure-store` (`src/lib/storage.ts`); the access token is injected
via `setAccessToken` and refreshed by `AuthContext` on launch.
Non-secret preferences (language, consent flags, speak-reps) live in
AsyncStorage.

### Consent flow

First launch routes to `/consent`; ticking the checkbox calls
`recordConsentLocally()` (`rc.consent.accepted.v1` + a
`rc.consent.pendingSync` flag in AsyncStorage). Once signed in,
`syncPendingConsent()` POSTs `/api/v1/consents
{consent_type: 'research_prototype', granted: true, version: '1.0'}` and
clears the flag; failures leave it pending so the next launch/sign-in
retries — the Phase 3 offline queue.

### i18n — review flag

Resources live in `src/i18n/{en,hi,mr}.json`; `en.json` is the source of
truth. **hi/mr are best-effort translations that NEED NATIVE-SPEAKER
REVIEW before user testing** — see `src/i18n/README.md`. Language
resolution: persisted choice (AsyncStorage `rc.pref.language`) → device
locale (`expo-localization`) → `en`; switched on `/settings`.

## Phase 4 notes (pose pipeline)

- VisionCamera v5 needs **no** config-plugin entry in `app.json` — do not add one.
- `react-native-worklets` (SWM) + Reanimated 4 register their babel transforms
  internally — do not add `react-native-worklets/plugin` or `reanimated/plugin`
  to `babel.config.js` (duplicate plugin = crash).
- BlazePose `.task` model files are gitignored (`*.task`); bundling/loading
  instructions will be documented when the frame-processor plugin lands.
- `@physiomirror/exercise-engine` is consumed as a workspace package; its pure-TS
  source is also reachable via the `tsconfig.json` `paths` mapping so typecheck
  works before the package is built.

## Phase 5 notes (pain, offline sync, reminders, progress)

- **Pain flow**: live exercise runs
  `pain-before → positioning → coaching → pain-after → done`
  (`src/app/(app)/exercise/[itemId].tsx`); the 0–10 + note UI is
  `src/components/PainEntry.tsx`. `before` entries always carry
  `session_id: null`; `after` entries link the session when it synced in
  time. Replay mode skips pain prompts and uploads entirely.
- **Offline outbox**: `src/lib/db.ts` + `src/lib/outbox.ts` — a SQLite
  `outbox` table (`kind`, JSON `payload` with `client_request_id`,
  `attempts`, `last_error`) fronted by `SyncEngine`. Every session/pain
  write is persisted first, then pushed; triggers are enqueue, app
  foreground and NetInfo reconnect. Back-off is exponential-ish
  (15 s × 2^failedPasses, capped at 10 min); rows dead-letter after 8
  attempts but stay queued (badge tap = `retryAll`). The API does not
  dedupe yet, so a retry after an ambiguous timeout can double-post —
  see `docs/MANUAL_TESTING.md`.
- **Reminders**: `src/lib/reminders.ts` — local daily notifications via
  expo-notifications; count = `max(frequency_per_day)` across plan items,
  spread 09:00–19:00 (single 09:00 when no plan). Settings toggle +
  reschedule on plan refresh; taps deep-link to `/home`.
- **Progress**: `/progress` — week adherence, ROM + pain trend charts
  (`src/components/LineChart.tsx`, react-native-svg only), recent
  sessions, and the patient-only ad-hoc pain logger. Caregivers get the
  read-only variant via `?patientId=` from the caregiver home.
