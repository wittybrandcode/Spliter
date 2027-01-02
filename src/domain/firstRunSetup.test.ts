import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCasparMultiNdiXml,
  shouldAutoOpenFirstRunSetup,
  validateCasparSetupInput,
  wsUrlToHttpBase,
} from './firstRunSetup.ts';

test('validateCasparSetupInput accepts valid values and rejects invalid host/port/channel', () => {
  assert.deepEqual(
    validateCasparSetupInput({ casparHost: '127.0.0.1', casparPort: 5250, casparChannel: 1 }),
    { valid: true },
  );
  assert.equal(
    validateCasparSetupInput({ casparHost: 'bad host', casparPort: 5250, casparChannel: 1 }).valid,
    false,
  );
  assert.equal(
    validateCasparSetupInput({ casparHost: '127.0.0.1', casparPort: 0, casparChannel: 1 }).valid,
    false,
  );
  assert.equal(
    validateCasparSetupInput({ casparHost: '127.0.0.1', casparPort: 70000, casparChannel: 1 }).valid,
    false,
  );
  assert.equal(
    validateCasparSetupInput({ casparHost: '127.0.0.1', casparPort: 5250, casparChannel: 17 }).valid,
    false,
  );
});

test('wsUrlToHttpBase converts ws/wss cleanly and rejects unsafe schemes', () => {
  assert.equal(wsUrlToHttpBase('ws://127.0.0.1:8080/sync?a=1'), 'http://127.0.0.1:8080');
  assert.equal(wsUrlToHttpBase('wss://studio.local:9443'), 'https://studio.local:9443');
  assert.equal(wsUrlToHttpBase('ftp://studio.local'), null);
  assert.equal(wsUrlToHttpBase('not-a-url'), null);
});

test('shouldAutoOpenFirstRunSetup opens only on unconfigured desktop after welcome closes', () => {
  assert.equal(
    shouldAutoOpenFirstRunSetup({
      isDesktop: true,
      dismissed: false,
      welcomeOpen: false,
      casparConnected: false,
    }),
    true,
  );
  assert.equal(
    shouldAutoOpenFirstRunSetup({
      isDesktop: false,
      dismissed: false,
      welcomeOpen: false,
      casparConnected: false,
    }),
    false,
  );
  assert.equal(
    shouldAutoOpenFirstRunSetup({
      isDesktop: true,
      dismissed: true,
      welcomeOpen: false,
      casparConnected: false,
    }),
    false,
  );
  assert.equal(
    shouldAutoOpenFirstRunSetup({
      isDesktop: true,
      dismissed: false,
      welcomeOpen: true,
      casparConnected: false,
    }),
    false,
  );
  assert.equal(
    shouldAutoOpenFirstRunSetup({
      isDesktop: true,
      dismissed: false,
      welcomeOpen: false,
      casparConnected: true,
    }),
    false,
  );
});

test('buildCasparMultiNdiXml injects fps, AMCP port, and OSC port accurately', () => {
  const xml = buildCasparMultiNdiXml({ fps: 60, amcpPort: 5255, oscPort: 6255 });
  assert.ok(xml.includes('<video-mode>1080p6000</video-mode>'));
  assert.ok(xml.includes('<port>5255</port>'));
  assert.ok(xml.includes('<default-port>6255</default-port>'));
  assert.ok(xml.includes('<name>SPLITER-PGM</name>'));
  assert.ok(xml.includes('<name>SPLITER-OVERLAY</name>'));
  assert.ok(xml.includes('<name>SPLITER-PVW</name>'));
});
