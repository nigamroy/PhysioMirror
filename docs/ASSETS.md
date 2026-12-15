# Generated visual assets

All raster artwork under `apps/mobile/assets/` and
`apps/dashboard/public/logo.png` was generated with **FLUX.2-pro** (Black
Forest Labs) served through Azure AI Foundry on the `callmissed-resource`
endpoint (`/providers/blackforestlabs/v1/flux-2-pro`).

| File                                                           | Purpose                                                                                            |
| -------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `apps/mobile/assets/icon.png` (1024²)                          | App icon (iOS + Android legacy)                                                                    |
| `apps/mobile/assets/adaptive-icon.png` (1024²)                 | Android adaptive-icon foreground, `#0E7C86` background                                             |
| `apps/mobile/assets/splash-icon.png` (640²)                    | Splash screen mark on `#0E7C86`                                                                    |
| `apps/mobile/assets/illustrations/<exercise_id>.png` (640²)    | "How to do it" panel per exercise template — all 13 templates                                      |
| `apps/mobile/assets/illustrations/consent-hero.png` (640²)     | Consent screen header                                                                              |
| `apps/mobile/assets/empty/{done,data,alerts}.png` (640²)       | Empty states (done-for-day, history/progress, alerts)                                              |
| `apps/dashboard/public/logo.png`, `src/app/icon.png`           | Dashboard header logo + favicon                                                                    |
| `apps/mobile/assets/illustrations/onboarding-{1..4}.png`       | Onboarding carousel pages (camera setup, tracking, clinician link, privacy)                        |
| `apps/mobile/assets/illustrations/positioning-silhouette.png`  | Full-body ghost silhouette overlaid on the live camera during positioning                          |
| `apps/mobile/assets/illustrations/ai-coach.png`                | AI coach/insights header art                                                                       |
| `apps/mobile/assets/illustrations/{warmup,cooldown}.png`       | Warm-up and cool-down tip cards in the exercise library                                            |
| `apps/mobile/assets/illustrations/steps/<template>_{1..3}.png` | Three-step pose guides per exercise template (start / hold / return) — all 13 templates, 39 images |
| `apps/mobile/assets/empty/{achievements,library,error}.png`    | Empty/error states for the new guidance screens and the error boundary                             |

## Style anchor

Flat vector illustration; soft rounded geometric shapes; teal `#0E7C86` +
sky `#38BDF8` palette with soft amber accents; light-gray `#F1F5F9`
backgrounds; side-profile figures matching the camera's side view.

## Regenerating

Prompts live in the generation script used at the time (not committed —
keys must never be committed). To regenerate, call the Foundry FLUX route
with the same style anchor and save PNGs to the paths above, then run
`expo prebuild` to refresh native icon/splash resources.

The exercise illustrations are **generic visual guides only** — the
clinician's plan and overrides remain the source of truth, and the app
labels them as general guidance, not medical advice.
