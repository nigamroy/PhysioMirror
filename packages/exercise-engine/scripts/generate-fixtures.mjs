/**
 * Writes the synthesized landmark fixtures to the repo-level fixtures dir:
 *   fixtures/landmarks/{exerciseId}/{scenario}.json
 *
 * Usage (from packages/exercise-engine):
 *   npm run build && node scripts/generate-fixtures.mjs
 * or simply:
 *   npm run generate:fixtures
 *
 * The script imports the built dist output; the generator itself is pure
 * (see src/fixtures/generate.ts). Output is deterministic — regenerate and
 * commit whenever skeleton models or exercise defaults change.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateAllFixtures } from '../dist/fixtures/generate.js';

const here = dirname(fileURLToPath(import.meta.url));
const outRoot = join(here, '..', '..', '..', 'fixtures', 'landmarks');

const fixtures = generateAllFixtures();
for (const fixture of fixtures) {
  const dir = join(outRoot, fixture.exerciseId);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${fixture.scenario}.json`);
  writeFileSync(file, `${JSON.stringify(fixture, null, 2)}\n`);
  console.log(`wrote ${file} (${fixture.frames.length} frames)`);
}
console.log(`generated ${fixtures.length} fixtures into ${outRoot}`);
