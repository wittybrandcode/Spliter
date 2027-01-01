import assert from 'node:assert/strict';
import test from 'node:test';
import { buildMosAckXml, parseMosXmlMessage } from './mosAdapter.ts';

test('parseMosXmlMessage parses roCreate stories safely and strips entities', () => {
  const xml = `
    <mos>
      <mosID>OCTOPUS.NEWS</mosID>
      <messageID>42</messageID>
      <roCreate>
        <roID>NEWS-9PM</roID>
        <roSlug>نشرة التاسعة &amp; التحليل</roSlug>
        <story>
          <storyID>S1</storyID>
          <storySlug>افتتاحية الأخبار</storySlug>
          <storyBody>مقدمة المذيع</storyBody>
        </story>
        <story>
          <storyID>S2</storyID>
          <storySlug>مداخلة اقتصادية</storySlug>
        </story>
      </roCreate>
    </mos>
  `;
  const res = parseMosXmlMessage(xml, '2027-01-01T18:00:00.000Z');
  assert.equal(res.ackStatus, 'ACK');
  assert.equal(res.messageId, '42');
  assert.ok(res.packet);
  assert.equal(res.packet?.roId, 'NEWS-9PM');
  assert.equal(res.packet?.roSlug, 'نشرة التاسعة & التحليل');
  assert.equal(res.packet?.stories.length, 2);
  assert.equal(res.packet?.stories[0].title, 'افتتاحية الأخبار');

  const ack = buildMosAckXml('NEWS-9PM', '42', 'ACK');
  assert.ok(ack.includes('<roStatus>ACK</roStatus>'));
  assert.ok(ack.includes('<messageID>42</messageID>'));
});

test('parseMosXmlMessage blocks DTD/ENTITY XXE attempts', () => {
  const malicious = `<!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><mos><roCreate><roID>&xxe;</roID></roCreate></mos>`;
  const res = parseMosXmlMessage(malicious);
  assert.equal(res.ackStatus, 'NACK');
  assert.equal(res.packet, null);
});
