#!/usr/bin/env node
/**
 * Generates `src/pose/fixtures.ts` — a static manifest of every landmark
 * fixture in `<repo>/fixtures/landmarks/<exerciseId>/<scenario>.json`.
 *
 * Metro cannot resolve dynamic `require()` calls, so each fixture JSON is
 * imported through an explicit, generated `require` entry. Re-run this
 * script whenever fixtures are added, removed, or regenerated:
 *
 *   node scripts/gen-fixture-manifest.js
 */

const fs = require('fs');
const path = require('path');

const repoRoot = path.resolve(__dirname, '..', '..', '..');
const landmarksDir = path.join(repoRoot, 'fixtures', 'landmarks');
const outFile = path.join(__dirname, '..', 'src', 'pose', 'fixtures.ts');

const HEADER = `/**
 * GENERATED FILE — do not edit by hand.
 * Regenerate with: node scripts/gen-fixture-manifest.js
 *
 * Static manifest of the BlazePose landmark fixtures in
 * <repo>/fixtures/landmarks/<exerciseId>/<scenario>.json. Metro cannot do
 * dynamic require() calls, so every fixture is referenced explicitly here.
 * The exercise screen's replay mode (dev menu) loads fixtures through
 * {@link getFixture}; tests use {@link listFixtures} to enumerate them.
 */
`;

function main() {
  if (!fs.existsSync(landmarksDir)) {
    console.error(`fixtures directory not found: ${landmarksDir}`);
    process.exit(1);
  }

  /** @type {Map<string, string[]>} exerciseId -> scenarios */
  const exercises = new Map();
  for (const exerciseId of fs.readdirSync(landmarksDir).sort()) {
    const dir = path.join(landmarksDir, exerciseId);
    if (!fs.statSync(dir).isDirectory()) continue;
    const scenarios = fs
      .readdirSync(dir)
      .filter((f) => f.endsWith('.json'))
      .map((f) => f.replace(/\.json$/, ''))
      .sort();
    if (scenarios.length > 0) exercises.set(exerciseId, scenarios);
  }

  const lines = [HEADER];
  lines.push(`import type { LandmarkFixture } from './fixtureTypes';`);

  // Static imports — Metro cannot resolve dynamic require() calls.
  const names = new Map();
  let counter = 0;
  for (const [exerciseId, scenarios] of exercises) {
    for (const scenario of scenarios) {
      const name = `fixture_${counter++}`;
      names.set(`${exerciseId}/${scenario}`, name);
      // Path is relative to src/pose/fixtures.ts -> repo root is ../../../..
      const req = `../../../../fixtures/landmarks/${exerciseId}/${scenario}.json`;
      lines.push(`import ${name} from ${JSON.stringify(req)};`);
    }
  }
  lines.push('');
  lines.push(`const FIXTURES: Record<string, Record<string, LandmarkFixture>> = {`);
  for (const [exerciseId, scenarios] of exercises) {
    lines.push(`  ${JSON.stringify(exerciseId)}: {`);
    for (const scenario of scenarios) {
      lines.push(
        `    ${JSON.stringify(scenario)}: ${names.get(`${exerciseId}/${scenario}`)} as LandmarkFixture,`,
      );
    }
    lines.push(`  },`);
  }
  lines.push(`};\n`);

  lines.push(`export type { LandmarkFixture } from './fixtureTypes';`);
  lines.push('');
  lines.push(`export const FIXTURE_EXERCISES = Object.keys(FIXTURES);`);
  lines.push('');
  lines.push(`/** All available (exerciseId, scenario) replay combinations. */`);
  lines.push(`export function listFixtures(): { exerciseId: string; scenario: string }[] {`);
  lines.push(`  return Object.entries(FIXTURES).flatMap(([exerciseId, scenarios]) =>`);
  lines.push(`    Object.keys(scenarios).map((scenario) => ({ exerciseId, scenario })),`);
  lines.push(`  );`);
  lines.push(`}`);
  lines.push('');
  lines.push(`/** Scenarios available for one exercise. */`);
  lines.push(`export function listScenarios(exerciseId: string): string[] {`);
  lines.push(`  return Object.keys(FIXTURES[exerciseId] ?? {});`);
  lines.push(`}`);
  lines.push('');
  lines.push(`/** Load one fixture. Throws when the combination does not exist. */`);
  lines.push(`export function getFixture(`);
  lines.push(`  exerciseId: string,`);
  lines.push(`  scenario: string,`);
  lines.push(`): LandmarkFixture {`);
  lines.push(`  const fixture = FIXTURES[exerciseId]?.[scenario];`);
  lines.push(`  if (!fixture) {`);
  lines.push(`    throw new Error(\`No landmark fixture for \${exerciseId}/\${scenario}\`);`);
  lines.push(`  }`);
  lines.push(`  return fixture;`);
  lines.push(`}`);
  lines.push('');

  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, lines.join('\n'));
  const count = [...exercises.values()].reduce((n, s) => n + s.length, 0);
  console.log(
    `wrote ${path.relative(repoRoot, outFile)}: ${exercises.size} exercises, ${count} fixtures`,
  );
}

main();
