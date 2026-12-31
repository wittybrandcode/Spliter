#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';

const SEMVER_PATTERN = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const rawArg = process.argv[2];

if (!rawArg) {
  console.error('Usage: node scripts/sync-version.mjs <version> (e.g. 1.2.0 or v1.2.0)');
  process.exit(1);
}

const version = rawArg.trim().replace(/^v/i, '');
if (!SEMVER_PATTERN.test(version)) {
  console.error(`Invalid SemVer version: "${rawArg}"`);
  process.exit(1);
}

const root = path.resolve(import.meta.dirname, '..');

// 1. Update package.json
const pkgPath = path.join(root, 'package.json');
const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
pkg.version = version;
fs.writeFileSync(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`, 'utf8');

// 2. Update src-tauri/tauri.conf.json (if present)
const tauriConfPath = path.join(root, 'src-tauri', 'tauri.conf.json');
if (fs.existsSync(tauriConfPath)) {
  const tauriConf = JSON.parse(fs.readFileSync(tauriConfPath, 'utf8'));
  tauriConf.version = version;
  fs.writeFileSync(tauriConfPath, `${JSON.stringify(tauriConf, null, 2)}\n`, 'utf8');
}

// 3. Update src-tauri/Cargo.toml ONLY under [package]
const cargoPath = path.join(root, 'src-tauri', 'Cargo.toml');
if (fs.existsSync(cargoPath)) {
  const cargo = fs.readFileSync(cargoPath, 'utf8');
  const updated = cargo.replace(
    /(\[package\][\s\S]*?^\s*version\s*=\s*")[^"]+(")/m,
    `$1${version}$2`,
  );
  if (updated === cargo && !new RegExp(`version\\s*=\\s*"${version.replace(/\./g, '\\.')}"`).test(cargo)) {
    console.error('Failed to update version field inside [package] section of src-tauri/Cargo.toml');
    process.exit(1);
  }
  fs.writeFileSync(cargoPath, updated, 'utf8');
}

console.log(`Synced version to ${version} across package.json, tauri.conf.json, and Cargo.toml.`);
