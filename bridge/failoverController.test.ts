import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FailoverController } from './failoverController.ts';

test('FailoverController detects split-brain and switches automatically on threshold', () => {
  const fc = new FailoverController({
    mainHost: '10.0.0.10',
    mainPort: 5250,
    backupHost: '10.0.0.11',
    backupPort: 5250,
    autoFailover: true,
    failureThreshold: 2,
  });

  fc.setConnectionState('main', true);
  fc.setConnectionState('backup', true);
  assert.equal(fc.getStatus().activeTarget, 'main');
  assert.equal(fc.getStatus().splitBrain, false);

  fc.recordBatchOutcome({ mainOk: false, backupOk: true, mainError: 'timeout' });
  let status = fc.getStatus();
  assert.equal(status.splitBrain, true);
  assert.equal(status.nodes.main.health, 'DEGRADED');
  assert.equal(status.activeTarget, 'main', 'Should wait until failureThreshold=2');

  fc.recordBatchOutcome({ mainOk: false, backupOk: true, mainError: 'timeout' });
  status = fc.getStatus();
  assert.equal(status.activeTarget, 'backup');
  assert.ok(status.lastFailoverReason?.includes('main'));

  fc.recordBatchOutcome({ mainOk: true, backupOk: true });
  status = fc.getStatus();
  assert.equal(status.splitBrain, false);
  assert.equal(status.nodes.main.health, 'ONLINE');
});

test('FailoverController rejects backup target switch when no backup server is configured', () => {
  const fc = new FailoverController({ mainHost: '127.0.0.1', mainPort: 5250 });
  assert.equal(fc.getStatus().enabled, false);
  assert.equal(fc.forceTarget('backup'), false);
  assert.equal(fc.forceTarget('main'), true);
});
