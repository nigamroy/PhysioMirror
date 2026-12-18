# Lessons

One line per correction the user gives. Terse, high-signal, dated.

- 2026-09: Never call JS closures inside Reanimated worklets — kills release builds silently (jest won't catch it).
- 2026-09: Edge-to-edge makes `adjustResize` a no-op; KeyboardAvoidingView under-measures Gboard's toolbar — pad manually from `endCoordinates.height`.
- 2026-09: Gradle ignores env files as bundle inputs — delete `index.android.bundle` before release builds or stale config ships.
- 2026-09: Worker reasoning must stream on its own SSE channel — never let chain-of-thought reach user-visible text.
- 2026-09: Every change must also update README.md, docs/\*.md, and rules files (AGENTS.md/CLAUDE.md) — docs drift is a defect, not an afterthought.
- 2026-09: Cloudflare Containers scale to zero after ~10min idle — first request cold-starts ~10-11s (migrations included). Slow first login on the phone is this, not a bug.
- 2026-12: When guiding a user through the app, quote exact on-screen labels (from en.json / a uiautomator dump), never paraphrased names ("Register" ≠ "New here? Create an account").
