#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const searchDirs = [path.join(root, 'src'), path.join(root, 'tests'), path.join(root, 'bridge')];

function collectTests(dir, acc = []) {
  if (!fs.existsSync(dir)) return acc;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === 'dist-server') {
      continue;
    }
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectTests(full, acc);
    } else if (entry.isFile() && entry.name.endsWith('.test.ts')) {
      acc.push(path.relative(root, full));
    }
  }
  return acc;
}

const files = searchDirs.flatMap((dir) => collectTests(dir)).sort();

if (files.length === 0) {
  console.error('No *.test.ts files found under src/ or tests/.');
  process.exit(1);
}

console.log(`Running ${files.length} unit test file(s):`);
for (const file of files) {
  console.log(`  - ${file}`);
}

const tsxBin = path.join(root, 'node_modules', '.bin', process.platform === 'win32' ? 'tsx.cmd' : 'tsx');
const command = fs.existsSync(tsxBin) ? tsxBin : 'npx';
const args = fs.existsSync(tsxBin) ? ['--test', ...files] : ['tsx', '--test', ...files];

const result = spawnSync(command, args, {
  cwd: root,
  stdio: 'inherit',
  shell: process.platform === 'win32',
});

process.exit(result.status ?? 1);
