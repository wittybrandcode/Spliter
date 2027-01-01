import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluatePreShowChecks } from './preShowCheck.ts';

test('evaluatePreShowChecks reports ready when all checks pass', () => {
  const res = evaluatePreShowChecks({
    projectName: 'نشرة التاسعة',
    bridgeUrl: 'ws://127.0.0.1:8080',
    bridgeTokenConfigured: true,
    onAirLocked: true,
    enabledSources: 4,
    offlineSources: 0,
    missingNameSlots: 0,
    diagnostics: {
      ok: true,
      casparConnected: true,
      casparHost: '127.0.0.1',
      casparPort: 5250,
      authRequired: true,
      maintenanceMode: false,
      osc: { listening: true, port: 6250, packetCount: 42 },
      airLog: { fileCount: 2, totalBytes: 2048 },
      failover: {
        enabled: true,
        activeTarget: 'main',
        splitBrain: false,
        nodes: { main: { connected: true }, backup: { connected: true } },
      },
    },
  });

  assert.equal(res.ready, true);
  assert.equal(res.failCount, 0);
  assert.equal(res.warnCount, 0);
  assert.ok(res.passCount >= 7);
});

test('evaluatePreShowChecks flags offline sources, disconnected CasparCG, and split-brain as fail', () => {
  const res = evaluatePreShowChecks({
    projectName: '',
    bridgeUrl: 'ws://127.0.0.1:8080',
    bridgeTokenConfigured: false,
    onAirLocked: false,
    enabledSources: 2,
    offlineSources: 1,
    missingNameSlots: 1,
    diagnostics: {
      ok: true,
      casparConnected: false,
      maintenanceMode: true,
      osc: { listening: false },
      failover: { enabled: true, splitBrain: true, nodes: { backup: { connected: false } } },
    },
  });

  assert.equal(res.ready, false);
  assert.equal(res.failCount, 3);
  assert.ok(res.warnCount >= 4);
});
