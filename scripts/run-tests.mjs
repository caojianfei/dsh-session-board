#!/usr/bin/env node
// Single entry point for running the full test suite locally and in GitHub Actions.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function run(cmd, args) {
  const r = spawnSync(cmd, args, { cwd: ROOT, stdio: 'inherit', encoding: 'utf8' });
  return r.status === 0;
}

let failed = false;
const nodeTests = fs.readdirSync(path.join(ROOT, 'tests'))
  .filter(f => f.endsWith('.test.mjs'))
  .sort()
  .map(f => path.join('tests', f));
nodeTests.push('pet/tests/release.test.mjs', 'pet/tests/layout.test.mjs');

for (const t of nodeTests) {
  console.log(`\n== ${t} ==`);
  if (!run(process.execPath, [path.join(ROOT, t)])) failed = true;
}

if (process.platform === 'win32') {
  for (const ps of ['pet/tests/animation.tests.ps1', 'pet/tests/interaction.tests.ps1', 'pet/tests/layout.tests.ps1']) {
    console.log(`\n== ${ps} ==`);
    if (!run('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(ROOT, ps)])) failed = true;
  }
}

if (failed) {
  console.error('\n[tests] Some tests failed.');
  process.exit(1);
}
console.log('\n[tests] All test suites passed.');
