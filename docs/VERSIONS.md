# Version pins and compatibility reasoning

Researched 2026-09-16 against npm registries, Expo SDK 57 changelog/docs, and
the GitHub issue trackers of each native library. Sources listed at the end.

## The mandated-stack conflict (and how it was resolved)

The original spec asked for `react-native-vision-camera` **v4** +
`react-native-mediapipe-posedetection`. That combination does **not** work on a
current Expo SDK:

- VC v4 frame processors and `react-native-mediapipe-posedetection` both
  require `react-native-worklets-core`.
- Expo SDK 57 ships RN 0.86 with **Reanimated 4**, which requires
  `react-native-worklets` (SWM) — a different, incompatible runtime.
- On Android (RN ≥ 0.83) both packages expose a `WorkletsPackage` class →
  autolinking generates ambiguous imports in `PackageList.java` → build fails
  (worklets-core #266, vision-camera #3563). On iOS the two runtimes can't
  share a Babel plugin and crash in frame processors (#3701).
- VC v4 is archived/EOL (last release 4.7.3, 2025-11-12); RN 0.86
  compatibility unverified; needs a patch for Xcode 26 (#3849).
- `react-native-mediapipe-posedetection` 0.4.0 is a single-maintainer 0.x
  package (Dec 2025) with a near-identical fork, a license discrepancy
  (listed MIT, spec assumed Apache 2.0), and reported iOS build failures.

**Resolution (chosen with stakeholder approval — "do what you recommend, you
can change the tech stack"):** VisionCamera **v5** + SWM `react-native-worklets`

- Reanimated 4.5, with pose delivered by a **custom BlazePose frame-processor
  plugin** wrapping Google's MediaPipe `tasks-vision` library (Apache 2.0 — the
  BlazePose licensing rule is preserved; only the wrapper changes). The custom
  plugin is Phase 4 work; the `PoseSource` abstraction means the app is fully
  testable via `ReplaySource` regardless.

Spec deviations, explicitly: VC v5 instead of v4; our own plugin instead of
`react-native-mediapipe-posedetection`. Alternative considered: keep VC v4 +
the pose lib and drop Reanimated — rejected because it ties the project to an
EOL camera library and an unmaintained pose package to save an animation
library we don't need to drop.

## Mobile (apps/mobile) — Expo SDK 57 / RN 0.86

| Package                                | Pin               | Reason                                                  |
| -------------------------------------- | ----------------- | ------------------------------------------------------- |
| expo                                   | ~57.0.x           | Current stable SDK (2026-06). RN 0.86, React 19.2.3     |
| react / react-dom                      | 19.2.3            | Exact version Expo SDK 57 expects                       |
| react-native                           | 0.86.x            | Bundled by SDK 57                                       |
| react-native-reanimated                | ~4.5.x            | SDK 57 bundles 4.5; requires nativewind ≥ 4.2           |
| react-native-worklets                  | ~0.10.x           | Peer of Reanimated 4.5 and VC v5 frame processors       |
| react-native-vision-camera             | 5.2.x             | v5 auto-detects SWM worklets via Nitro → SDK-57-clean   |
| react-native-nitro-modules             | per VC peer       | Required by VC v5                                       |
| react-native-svg                       | 15.15.x           | SDK-57-aligned release line                             |
| react-native-gesture-handler           | ~2.32.x           | SDK 57 bump (2.31 → 2.32)                               |
| nativewind                             | 4.2.x             | Latest stable v4; ≥4.2.0 required for Reanimated 4      |
| tailwindcss                            | 3.4.18            | NativeWind v4 requires Tailwind v3.4 (v4 is NW v5-only) |
| expo-router                            | ~57.0.x           | Expo SDK-major-aligned versioning                       |
| expo-speech / -sqlite / -notifications | ~57.0.x           | Same                                                    |
| expo-dev-client                        | per Expo pin      | Development builds (VC cannot run in Expo Go)           |
| @tanstack/react-query                  | ^5.102.x          | Current stable                                          |
| i18next / react-i18next                | ^26.4.x / ^17.0.x | react-i18next 17 requires i18next ≥ 26.0.1              |
| jest                                   | ~29.7.0           | Expo does not support Jest 30 (expo/expo#44188)         |
| jest-expo                              | ~57.0.x           | SDK-aligned                                             |
| @testing-library/react-native          | 14.0.x            | v14 requires React 19 / Node ≥22.13 — fits SDK 57       |
| test-renderer                          | ~1.2.x            | Required peer of RNTL v14                               |
| typescript                             | ~5.9.x            | TS 6 is expo-doctor's suggestion but has known friction |
|                                        |                   | with react-native-svg `.ts` sources under pnpm          |
|                                        |                   | (expo/expo#46359) — 5.9 is the safe pin                 |
| openapi-typescript                     | 7.13.x            | Generates API types for mobile + dashboard              |

Node **≥ 22.13** required by SDK 57 (repo `engines` says ≥20; mobile dev
effectively needs 22.13+ — CI uses Node 22).

## Backend (services/api) — Python 3.12

Resolved by `uv lock` (see `services/api/uv.lock`): fastapi 0.141.x,
sqlalchemy 2.0.x, pydantic 2.13.x, pydantic-settings 2.15.x, alembic 1.20.x,
psycopg 3.3.x (+binary), pyjwt 2.14.x, pwdlib 0.3.x (+argon2-cffi 25.x),
uvicorn 0.53.x, python-multipart 0.0.x. Dev: pytest 8.4.x, httpx 0.28.x,
ruff 0.16.x, mypy 1.20.x.

## Dashboard (apps/dashboard)

Next.js latest stable (see `apps/dashboard/package.json`), React matching,
Tailwind CSS 3.4.x (aligned with mobile), Recharts current stable,
openapi-typescript 7.13.x, vitest + Testing Library for tests.

## Shared package (packages/exercise-engine)

TypeScript ~5.9.x, Vitest 3.x, ESLint 9 + typescript-eslint 8. Zero runtime
dependencies — purity is an architecture rule, not a preference.

## Maintenance notes / known risks

- **Do not** add `"react-native-vision-camera"` to `plugins` in app.json for
  v5 (vision-camera #3966); the BlazePose plugin registers itself in Phase 4.
- Do not add `react-native-worklets/plugin` to babel manually — Reanimated 4
  includes it internally (duplicate-plugin error otherwise).
- Reanimated import adds ~25–30% memory under Hermes V1 on RN 0.85+; worklets
  bundle mode is the workaround if it bites (Expo SDK 57 changelog).
- Expo Go is impossible: VisionCamera needs a development build.
  `docs/MANUAL_TESTING.md` covers device verification.

## Sources

- https://docs.expo.dev/versions/v57.0.0/ · https://expo.dev/changelog/sdk-57
- https://github.com/mrousavy/react-native-vision-camera (v4 archive notice,
  v5.0 release notes, issues #3563/#3684/#3701/#3762/#3849/#3966)
- https://github.com/margelo/react-native-worklets-core/issues/266
- https://github.com/EndLess728/react-native-mediapipe-posedetection +
  https://libraries.io/npm/react-native-mediapipe-posedetection
- https://www.npmjs.com/package/nativewind · tailwindcss v3.4.18 release
- https://github.com/callstack/react-native-testing-library (v14)
- https://github.com/expo/expo/pull/44188 (Jest 30) · expo/expo#46359 (TS6/svg)
