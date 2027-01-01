import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseCasparInfoLayers, planReconciliationAmcp } from './stateReconciler.ts';
import type { BridgeSceneTakeInput } from '../src/utils/casparAmcpPlanner.ts';

const SAMPLE_XML = `201 INFO OK
<channel>
  <stage>
    <layers>
      <layer_10><foreground><type>ndi-producer</type></foreground></layer_10>
      <layer_11><foreground><type>empty-producer</type></foreground></layer_11>
      <layer_30><foreground><type>html-producer</type></foreground></layer_30>
    </layers>
  </stage>
</channel>`;

test('parseCasparInfoLayers extracts active layers and skips empty producers', () => {
  const layers = parseCasparInfoLayers(SAMPLE_XML);
  assert.equal(layers.has(10), true);
  assert.equal(layers.has(11), false);
  assert.equal(layers.has(30), true);
});

test('planReconciliationAmcp replays only missing layers and keeps healthy layers intact', () => {
  const desired: BridgeSceneTakeInput = {
    type: 'SCENE_TAKE',
    output: {
      channel: 1,
      baseLayer: 10,
      overlayLayer: 30,
      fps: 50,
      transitionFrames: 0,
      audioFadeFrames: 4,
      easing: 'LINEAR',
      ndiOutput: 'PGM',
      ndiAlphaMode: 'off',
      embedAudio: true,
    },
    layout: 'grid',
    slots: [
      {
        id: 1,
        layer: 10,
        ndiSource: 'CAM-1',
        name: 'Host',
        role: 'Anchor',
        enabled: true,
        state: 'live',
        visible: true,
        fill: { x: 0, y: 0, width: 0.5, height: 1 },
        audioMode: 'on',
        volume: 1,
        showLowerThird: true,
      },
      {
        id: 2,
        layer: 11,
        ndiSource: 'CAM-2',
        name: 'Guest',
        role: 'Analyst',
        enabled: true,
        state: 'live',
        visible: true,
        fill: { x: 0.5, y: 0, width: 0.5, height: 1 },
        audioMode: 'afv',
        volume: 1,
        showLowerThird: false,
      },
    ],
  };

  const actual = new Set<number>([10, 30]);
  const prevSources = new Map<string, string>([
    ['1-9', 'COLOR:#000000'],
    ['1-10', 'CAM-1'],
    ['1-11', 'CAM-2'],
  ]);

  const plan = planReconciliationAmcp(desired, actual, prevSources, 1);
  assert.deepEqual(plan.missingLayers, [11]);
  const playCmds = plan.commands.filter((c) => c.cmd.startsWith('PLAY ')).map((c) => c.cmd);
  assert.equal(playCmds.some((c) => c.includes('1-10')), false, 'Healthy layer 10 must not be reloaded');
  assert.equal(playCmds.some((c) => c.includes('1-11 "NDI/CAM-2"')), true, 'Missing layer 11 must replay');
});
