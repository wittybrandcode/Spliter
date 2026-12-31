import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import {
  APP_RELEASE_INFO,
  APP_VERSION,
  APP_VERSION_TAG,
  SEMVER_PATTERN,
  formatVersionTag,
  normalizeVersion,
} from './appVersion.ts';

const ROOT = path.resolve(import.meta.dirname, '..', '..');

function readCargoPackageVersion(cargoPath: string): string {
  const content = fs.readFileSync(cargoPath, 'utf8');
  const pkgSection = content.match(/\[package\]([\s\S]*?)(?:\n\[|$)/);
  assert.ok(pkgSection, 'Cargo.toml must contain a [package] section');
  const verMatch = pkgSection[1].match(/^\s*version\s*=\s*"([^"]+)"/m);
  assert.ok(verMatch, 'Cargo.toml [package] must contain a version field');
  return verMatch[1];
}

test('APP_VERSION is valid SemVer and matches package.json, tauri.conf.json, and Cargo.toml', () => {
  assert.match(APP_VERSION, SEMVER_PATTERN);
  assert.equal(APP_VERSION_TAG, `v${APP_VERSION}`);
  assert.equal(APP_RELEASE_INFO.version, APP_VERSION);
  assert.equal(APP_RELEASE_INFO.releaseTag, APP_VERSION_TAG);

  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')) as {
    version: string;
  };
  const tauriConf = JSON.parse(
    fs.readFileSync(path.join(ROOT, 'src-tauri', 'tauri.conf.json'), 'utf8'),
  ) as { version: string };
  const cargoVersion = readCargoPackageVersion(path.join(ROOT, 'src-tauri', 'Cargo.toml'));

  assert.equal(pkg.version, APP_VERSION, 'package.json version drifted from APP_VERSION');
  assert.equal(tauriConf.version, APP_VERSION, 'tauri.conf.json version drifted from APP_VERSION');
  assert.equal(cargoVersion, APP_VERSION, 'Cargo.toml version drifted from APP_VERSION');
});

test('normalizeVersion and formatVersionTag handle leading v and reject invalid SemVer', () => {
  assert.equal(normalizeVersion('v1.4.0'), '1.4.0');
  assert.equal(normalizeVersion('2.0.0-beta.3'), '2.0.0-beta.3');
  assert.equal(formatVersionTag('1.2.3'), 'v1.2.3');
  assert.throws(() => normalizeVersion('not-a-version'));
});
