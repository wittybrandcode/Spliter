import assert from 'node:assert/strict';
import test from 'node:test';
import {
  exportRundownCsv,
  neutralizeCsvCell,
  parseRundownCsv,
  parseRundownImport,
  parseRundownJson,
} from './rundownImport.ts';

test('parseRundownCsv parses quoted Arabic rows, BOM, and sanitizes displayMode/autoOut', () => {
  const csv = [
    '\uFEFFtitle,name,role,location,displayMode,presetId,autoOutSeconds,note',
    '"افتتاحية النشرة","أحمد محمود","مذيع أخبار","القاهرة",both,p-open,8,"بدء مباشر"',
    '"تصريح هاتفي","د. سارة علي","خبيرة اقتصادية","دبي",voice-statement,,12,"مع صور أرشيف"',
    '"فقرة خام",محمد,,,invalid-mode,,-5,"تم التصحيح"',
  ].join('\r\n');

  const res = parseRundownCsv(csv);
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.equal(res.items.length, 3);
  assert.equal(res.items[0].title, 'افتتاحية النشرة');
  assert.equal(res.items[0].presetId, 'p-open');
  assert.equal(res.items[0].autoOutSeconds, 8);
  assert.equal(res.items[1].displayMode, 'voice-statement');
  assert.equal(res.items[2].displayMode, undefined);
  assert.equal(res.items[2].autoOutSeconds, undefined);
});

test('parseRundownJson supports array and { items } envelope and skips invalid rows', () => {
  const res = parseRundownJson(
    JSON.stringify({
      items: [
        { title: 'مقدمة', name: 'مذيع', role: 'استوديو' },
        'bad-row',
        { heading: 'خاتمة', autoOut: 150 },
      ],
    }),
  );
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.equal(res.items.length, 2);
  assert.equal(res.warnings.length, 1);
  assert.equal(res.items[1].title, 'خاتمة');
  assert.equal(res.items[1].autoOutSeconds, 120);
});

test('neutralizeCsvCell blocks formula injection and exportRundownCsv round-trips safely', () => {
  assert.equal(neutralizeCsvCell('=CMD|"/C calc"!A0'), '"\'=CMD|""/C calc""!A0"');
  assert.equal(neutralizeCsvCell('+1+2'), "'+1+2");
  assert.equal(neutralizeCsvCell('@SUM(A1)'), "'@SUM(A1)");
  assert.equal(neutralizeCsvCell('عادي'), 'عادي');

  const csv = exportRundownCsv([
    {
      title: '=DANGER',
      presetId: 'p-1',
      note: 'ملاحظة, مهمة',
      snapshot: {
        slots: [{ enabled: true, name: 'ضيف', role: 'محلل', locationText: 'الرياض', displayMode: 'both', autoOutSeconds: 10 }],
      },
    },
  ]);
  assert.ok(csv.includes("'=DANGER"));
  assert.ok(csv.includes('"ملاحظة, مهمة"'));

  const reparsed = parseRundownImport(csv, 'rundown.csv');
  assert.equal(reparsed.ok, true);
});
