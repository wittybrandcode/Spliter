import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  extractUpdateHighlights,
  formatDownloadSize,
  formatUpdatePubDate,
} from './desktopUpdateNotes.ts';

test('extractUpdateHighlights strips Markdown and removes NSIS installer boilerplate', () => {
  const raw = `
## v1.2.0
### What's New
- **Added** voice statement quick presets for live calls
- Fixed \`PGM\` countdown alignment on [RTL panels](https://example.com)
- Windows Installer (NSIS) x64-setup.exe with no admin prompt
- Direct Self-Update via SHA256SUMS.txt
- تحسين سرعة المزامنة مع جسر CasparCG ومخارج NDI
- تحميل الملف وتشغيله بدون صلاحيات مسؤول
  `;

  const ar = extractUpdateHighlights({ notes: raw, version: '1.2.0', locale: 'ar' });
  assert.deepEqual(ar, ['تحسين سرعة المزامنة مع جسر CasparCG ومخارج NDI']);

  const en = extractUpdateHighlights({ notes: raw, version: '1.2.0', locale: 'en' });
  assert.deepEqual(en, [
    'Added voice statement quick presets for live calls',
    'Fixed PGM countdown alignment on RTL panels',
  ]);
});

test('extractUpdateHighlights falls back to curated local notes or concise stability line', () => {
  const curated = extractUpdateHighlights({ notes: '', version: '1.0.0', locale: 'ar' });
  assert.ok(curated.length >= 2);

  const generic = extractUpdateHighlights({ notes: '', version: '9.9.9', locale: 'en' });
  assert.equal(generic.length, 1);
  assert.match(generic[0], /stability/i);
});

test('formatDownloadSize and formatUpdatePubDate format cleanly and reject invalid input', () => {
  assert.equal(formatDownloadSize(9 * 1024 * 1024 + 512 * 1024), '9.5 MB');
  assert.equal(formatDownloadSize(42 * 1024), '42 KB');
  assert.equal(formatDownloadSize(0), null);
  assert.equal(formatDownloadSize(null), null);

  assert.ok(formatUpdatePubDate('2026-12-30T10:00:00Z', 'en'));
  assert.ok(formatUpdatePubDate('2026-12-30T10:00:00Z', 'ar'));
  assert.equal(formatUpdatePubDate('invalid-date', 'en'), null);
  assert.equal(formatUpdatePubDate(null, 'ar'), null);
});
