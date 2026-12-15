# i18n resources

`en.json` is the source of truth — every UI string must exist there first.

> **REVIEW NEEDED:** `hi.json` (Hindi) and `mr.json` (Marathi) are
> best-effort machine-assisted translations for the Phase 3 shell and the
> Phase 5 additions (`pain.*`, `sync.*`, `reminders.*`, `progress.*`,
> `exercise.uploadPending`, `exercise.doneTimeInRange`,
> `exercise.doneViolations`, `exercise.painSummary`, `settings.reminders`)
> and have **not** been reviewed by a native speaker. Before any
> user-facing study, have a native speaker review both files — especially
> the consent copy (`consent.*`), which carries legal/ethical weight, the
> exercise names (`exercise.*`), which should match what clinicians
> actually say, and the pain-scale copy (`pain.*`), which patients must
> interpret correctly.

Key conventions:

- `exercise.*` holds display names for exercise templates. Both the
  snake_case keys used by `@physiomirror/exercise-engine`
  (`exercise.seated_knee_extension`) and the camelCase keys used by the
  seeded API definitions (`exercise.seatedKneeExtension`) are mapped.
  Unknown keys fall back to a humanized template key — see
  `useExerciseName` in `src/hooks/useTemplates.ts`.
- Interpolation uses `{{name}}` (i18next default).
- The persisted language preference lives in AsyncStorage under
  `rc.pref.language`; the device locale (`expo-localization`) is only the
  first-launch default.
