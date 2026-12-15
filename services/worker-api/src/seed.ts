/** Idempotent demo-data seed — port of services/api/scripts/seed.py.
 *
 * Creates: 1 admin, 1 clinician, 2 patients, 1 caregiver, care links, the
 * four exercise templates, an active plan for patient1 (+ a draft for
 * patient2), and sample sessions / rep_results / pain_entries.
 *
 * All seeded users share the password `Password123!` (dev only). Passwords
 * are hashed with the worker's PBKDF2 scheme at seed time so seed users can
 * actually log in.
 */

import { nowIso, one, uuid, type ExerciseTemplateRow, type PlanRow, type UserRow } from './db';
import { hashPassword } from './security';

export const SEED_PASSWORD = 'Password123!';

// Exercise definitions shaped after docs/EXERCISES.md and the engine's
// ExerciseDefinition type. Landmark indices follow BlazePose numbering.
const EXERCISE_DEFINITIONS: Record<string, unknown>[] = [
  {
    id: 'seated_knee_extension',
    displayNameKey: 'exercise.seatedKneeExtension',
    side: 'both',
    cameraView: 'side',
    requiredLandmarks: [23, 24, 25, 26, 27, 28],
    primaryAngle: { a: 23, vertex: 25, b: 27 },
    rules: {
      minAngleDeg: 90,
      targetAngleDeg: 165,
      toleranceDeg: 10,
      holdMs: 3000,
      maxSpeedDegPerSec: 120,
    },
    parameters: { startFlexionDeg: 90, targetExtensionDeg: 165 },
    requiresClinicianReview: true,
  },
  {
    id: 'heel_slide',
    displayNameKey: 'exercise.heelSlide',
    side: 'both',
    cameraView: 'side',
    requiredLandmarks: [23, 24, 25, 26, 27, 28],
    primaryAngle: { a: 23, vertex: 25, b: 27 },
    rules: {
      minAngleDeg: 90,
      targetAngleDeg: 110,
      toleranceDeg: 10,
      maxSpeedDegPerSec: 90,
    },
    parameters: { flexionTargetDeg: 110, keepHipStable: true },
    requiresClinicianReview: true,
  },
  {
    id: 'straight_leg_raise',
    displayNameKey: 'exercise.straightLegRaise',
    side: 'both',
    cameraView: 'side',
    requiredLandmarks: [11, 12, 23, 24, 25, 26],
    primaryAngle: { a: 11, vertex: 23, b: 25 },
    rules: {
      targetAngleDeg: 40,
      toleranceDeg: 10,
      keepStraightDeg: 10,
      maxSpeedDegPerSec: 90,
    },
    parameters: { hipFlexionTargetDeg: 40, kneeToleranceDeg: 10 },
    requiresClinicianReview: true,
  },
  {
    id: 'mini_squat',
    displayNameKey: 'exercise.miniSquat',
    side: 'both',
    cameraView: 'side',
    requiredLandmarks: [23, 24, 25, 26, 27, 28],
    primaryAngle: { a: 23, vertex: 25, b: 27 },
    rules: {
      minAngleDeg: 135,
      toleranceDeg: 10,
      maxSpeedDegPerSec: 90,
    },
    parameters: { maxKneeFlexionDeg: 45, trunkLeanMaxDeg: 20 },
    requiresClinicianReview: true,
  },
];

function daysAgo(n: number): string {
  return new Date(Date.now() - n * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function hoursAgo(n: number): string {
  return new Date(Date.now() - n * 60 * 60 * 1000).toISOString();
}

async function getOrCreateUser(
  db: D1Database,
  email: string,
  role: string,
  passwordHash: string,
  phone: string | null = null,
): Promise<UserRow> {
  const existing = await one<UserRow>(
    db.prepare('SELECT * FROM users WHERE email = ?').bind(email),
  );
  if (existing !== null) return existing;
  const now = nowIso();
  const id = uuid();
  await db
    .prepare(
      `INSERT INTO users (id, email, phone, password_hash, role, preferred_language, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'en', ?, ?)`,
    )
    .bind(id, email, phone, passwordHash, role, now, now)
    .run();
  return (await one<UserRow>(db.prepare('SELECT * FROM users WHERE id = ?').bind(id)))!;
}

async function getOrCreateLink(
  db: D1Database,
  patientId: string,
  linkedUserId: string,
  relationship: string,
  role: string,
): Promise<void> {
  const existing = await one<{ id: string }>(
    db
      .prepare('SELECT id FROM care_links WHERE patient_id = ? AND linked_user_id = ?')
      .bind(patientId, linkedUserId),
  );
  if (existing !== null) return;
  const now = nowIso();
  await db
    .prepare(
      `INSERT INTO care_links (id, patient_id, linked_user_id, relationship, role, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(uuid(), patientId, linkedUserId, relationship, role, now, now)
    .run();
}

async function upsertTemplate(
  db: D1Database,
  definition: Record<string, unknown>,
): Promise<ExerciseTemplateRow> {
  const key = String(definition.id);
  const existing = await one<ExerciseTemplateRow>(
    db.prepare('SELECT * FROM exercise_templates WHERE key = ?').bind(key),
  );
  const now = nowIso();
  if (existing === null) {
    const id = uuid();
    await db
      .prepare(
        `INSERT INTO exercise_templates (id, key, version, definition, created_at, updated_at)
         VALUES (?, ?, 1, ?, ?, ?)`,
      )
      .bind(id, key, JSON.stringify(definition), now, now)
      .run();
    return (await one<ExerciseTemplateRow>(
      db.prepare('SELECT * FROM exercise_templates WHERE id = ?').bind(id),
    ))!;
  }
  await db
    .prepare('UPDATE exercise_templates SET definition = ?, updated_at = ? WHERE id = ?')
    .bind(JSON.stringify(definition), now, existing.id)
    .run();
  return existing;
}

async function insertPlanItem(
  db: D1Database,
  planId: string,
  templateId: string,
  item: {
    side: string;
    sets: number;
    reps: number;
    hold_seconds: number;
    frequency_per_day: number;
    parameter_overrides: Record<string, unknown>;
  },
): Promise<void> {
  const now = nowIso();
  await db
    .prepare(
      `INSERT INTO plan_items
         (id, plan_id, exercise_template_id, side, sets, reps, hold_seconds,
          frequency_per_day, parameter_overrides, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      uuid(),
      planId,
      templateId,
      item.side,
      item.sets,
      item.reps,
      item.hold_seconds,
      item.frequency_per_day,
      JSON.stringify(item.parameter_overrides),
      now,
      now,
    )
    .run();
}

/** Run the seed. Safe to call repeatedly — upserts by email/key. */
export async function runSeed(db: D1Database): Promise<{ users: string[] }> {
  const passwordHash = await hashPassword(SEED_PASSWORD);

  // --- users ------------------------------------------------------------
  await getOrCreateUser(db, 'admin@rehabcoach.dev', 'admin', passwordHash);
  const clinician = await getOrCreateUser(
    db,
    'clinician@rehabcoach.dev',
    'clinician',
    passwordHash,
  );
  const clinicianProfile = await one<{ id: string }>(
    db.prepare('SELECT id FROM clinician_profiles WHERE user_id = ?').bind(clinician.id),
  );
  if (clinicianProfile === null) {
    const now = nowIso();
    await db
      .prepare(
        `INSERT INTO clinician_profiles
           (id, user_id, registration_number, specialty, organization, created_at, updated_at)
         VALUES (?, ?, 'PT-2024-0042', 'Orthopedic rehabilitation', 'PhysioMirror Clinic', ?, ?)`,
      )
      .bind(uuid(), clinician.id, now, now)
      .run();
  }

  const patient1 = await getOrCreateUser(db, 'patient1@rehabcoach.dev', 'patient', passwordHash);
  const patient2 = await getOrCreateUser(db, 'patient2@rehabcoach.dev', 'patient', passwordHash);
  const caregiver = await getOrCreateUser(
    db,
    'caregiver@rehabcoach.dev',
    'caregiver',
    passwordHash,
  );

  for (const [patient, surgery, back] of [
    [patient1, 'Total knee arthroplasty', 21],
    [patient2, 'ACL reconstruction', 10],
  ] as const) {
    const profile = await one<{ id: string }>(
      db.prepare('SELECT id FROM patient_profiles WHERE user_id = ?').bind(patient.id),
    );
    if (profile === null) {
      const now = nowIso();
      await db
        .prepare(
          `INSERT INTO patient_profiles (id, user_id, surgery_type, surgery_date, notes, created_at, updated_at)
           VALUES (?, ?, ?, ?, 'Seeded demo patient.', ?, ?)`,
        )
        .bind(uuid(), patient.id, surgery, daysAgo(back), now, now)
        .run();
    }
  }

  // --- care links --------------------------------------------------------
  await getOrCreateLink(db, patient1.id, clinician.id, 'treating physiotherapist', 'clinician');
  await getOrCreateLink(db, patient2.id, clinician.id, 'treating physiotherapist', 'clinician');
  await getOrCreateLink(db, patient1.id, caregiver.id, 'spouse', 'caregiver');

  // --- exercise templates -------------------------------------------------
  const templates: Record<string, ExerciseTemplateRow> = {};
  for (const def of EXERCISE_DEFINITIONS) {
    templates[String(def.id)] = await upsertTemplate(db, def);
  }

  // --- plans ---------------------------------------------------------------
  let plan1 = await one<PlanRow>(
    db.prepare('SELECT * FROM plans WHERE patient_id = ?').bind(patient1.id),
  );
  const now = nowIso();
  if (plan1 === null) {
    const p1Id = uuid();
    await db
      .prepare(
        `INSERT INTO plans (id, patient_id, clinician_id, start_date, end_date, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'active', ?, ?)`,
      )
      .bind(p1Id, patient1.id, clinician.id, daysAgo(7), daysAgo(-21), now, now)
      .run();

    await insertPlanItem(db, p1Id, templates['seated_knee_extension']!.id, {
      side: 'right',
      sets: 3,
      reps: 10,
      hold_seconds: 3,
      frequency_per_day: 2,
      parameter_overrides: { targetAngleDeg: 160, holdMs: 3000 },
    });
    await insertPlanItem(db, p1Id, templates['heel_slide']!.id, {
      side: 'right',
      sets: 2,
      reps: 12,
      hold_seconds: 0,
      frequency_per_day: 2,
      parameter_overrides: { minAngleDeg: 100 },
    });
    await insertPlanItem(db, p1Id, templates['mini_squat']!.id, {
      side: 'both',
      sets: 2,
      reps: 8,
      hold_seconds: 0,
      frequency_per_day: 1,
      parameter_overrides: { minAngleDeg: 140 },
    });

    const p2Id = uuid();
    await db
      .prepare(
        `INSERT INTO plans (id, patient_id, clinician_id, start_date, end_date, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, NULL, 'draft', ?, ?)`,
      )
      .bind(p2Id, patient2.id, clinician.id, daysAgo(0), now, now)
      .run();
    await insertPlanItem(db, p2Id, templates['straight_leg_raise']!.id, {
      side: 'left',
      sets: 3,
      reps: 10,
      hold_seconds: 2,
      frequency_per_day: 1,
      parameter_overrides: { targetAngleDeg: 35 },
    });

    plan1 = await one<PlanRow>(db.prepare('SELECT * FROM plans WHERE id = ?').bind(p1Id));
  }

  // --- sessions / rep_results / pain ----------------------------------------
  const anySession = await one<{ id: string }>(
    db.prepare('SELECT id FROM sessions WHERE patient_id = ? LIMIT 1').bind(patient1.id),
  );
  if (anySession === null && plan1 !== null) {
    const item = await one<{ id: string }>(
      db
        .prepare('SELECT id FROM plan_items WHERE plan_id = ? ORDER BY rowid LIMIT 1')
        .bind(plan1.id),
    );
    if (item !== null) {
      for (const [idx, ago] of [26, 3].entries()) {
        const sessionId = uuid();
        const started = hoursAgo(ago);
        const ended = new Date(Date.now() - ago * 60 * 60 * 1000 + 12 * 60 * 1000).toISOString();
        const ts = nowIso();
        await db
          .prepare(
            `INSERT INTO sessions
               (id, patient_id, plan_item_id, started_at, ended_at, completed, summary,
                app_version, model_variant, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, 1, ?, '0.1.0', 'blazepose_lite', ?, ?)`,
          )
          .bind(
            sessionId,
            patient1.id,
            item.id,
            started,
            ended,
            JSON.stringify({ completedReps: 8, targetReps: 10, peakAngleDeg: 158.4 }),
            ts,
            ts,
          )
          .run();
        for (let repIdx = 0; repIdx < 3; repIdx++) {
          await db
            .prepare(
              `INSERT INTO rep_results
                 (id, session_id, rep_index, peak_angle, valid, violations, created_at, updated_at)
               VALUES (?, ?, ?, ?, 1, '[]', ?, ?)`,
            )
            .bind(uuid(), sessionId, repIdx, 150.0 + repIdx * 3 + idx, ts, ts)
            .run();
        }
        for (const [timing, score] of [
          ['before', 3],
          ['after', 4],
        ] as const) {
          await db
            .prepare(
              `INSERT INTO pain_entries
                 (id, patient_id, session_id, timing, score, note, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, NULL, ?, ?)`,
            )
            .bind(uuid(), patient1.id, sessionId, timing, score, ts, ts)
            .run();
        }
      }
    }
  }

  return {
    users: [
      'admin@rehabcoach.dev',
      'clinician@rehabcoach.dev',
      'patient1@rehabcoach.dev',
      'patient2@rehabcoach.dev',
      'caregiver@rehabcoach.dev',
    ],
  };
}
