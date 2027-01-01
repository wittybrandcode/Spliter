import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  PROJECT_FILE_SCHEMA_VERSION,
  parseProjectFile,
  sanitizeProjectName,
  serializeProjectFile,
  suggestProjectFilename,
} from './projectFile.ts';
import type { OutputSettings, SceneSnapshot } from '../types.ts';

const SAMPLE_SCENE: SceneSnapshot = {
  layout: 'grid',
  heroSlotId: 1,
  offlineBehavior: 'hold',
  geometry: {
    safeZone: 'full',
    stageWidth: 1920,
    stageHeight: 1080,
    outerMargin: 24,
    windowGap: 12,
    borderWidth: 2,
    borderColor: '#ffffff',
    bgColor: '#000000',
    cornerRadius: 0,
    fitMode: 'cover',
    transparentBg: false,
  },
  nameplate: {
    showAll: false,
    accentColor: '#2563eb',
    bgColor: '#0b0f17',
    textColor: '#ffffff',
    autoOutSeconds: 0,
  },
  slots: [
    {
      id: 1,
      enabled: true,
      name: 'Guest 1',
      role: 'Host',
      ndiSource: 'CAM-1',
      audioMode: 'afv',
      audioLevel: 0,
      signalStatus: 'online',
      isHost: true,
      zoom: 1,
      offsetX: 0,
      offsetY: 0,
    },
  ],
} as unknown as SceneSnapshot;

const SAMPLE_OUTPUT: OutputSettings = {
  bridgeUrl: 'ws://127.0.0.1:8080',
  bridgeToken: '',
  casparChannel: 1,
  baseLayer: 10,
  overlayLayer: 20,
  fps: 50,
  transitionFrames: 10,
  audioFadeFrames: 4,
} as unknown as OutputSettings;

test('serializeProjectFile and parseProjectFile round-trip valid .spliter projects', () => {
  const raw = serializeProjectFile(
    'نشرة المساء الرئيسية',
    {
      program: SAMPLE_SCENE,
      preview: SAMPLE_SCENE,
      presets: [],
      customLayouts: [],
      nameplatePresets: [],
      voicePresets: [],
      rundown: [],
      output: SAMPLE_OUTPUT,
      transitionStyle: 'smooth',
      directMode: false,
      autoHero: {
        enabled: true,
        locked: false,
        threshold: 40,
        holdSeconds: 2,
        cooldownSeconds: 3,
        autoTake: false,
      },
    },
    '2027-01-01T10:00:00.000Z',
  );

  const result = parseProjectFile(raw);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.project.format, 'spliter-studio-project');
  assert.equal(result.project.schemaVersion, PROJECT_FILE_SCHEMA_VERSION);
  assert.equal(result.project.projectName, 'نشرة المساء الرئيسية');
  assert.equal(result.project.data.transitionStyle, 'smooth');
  assert.equal(result.project.data.autoHero.enabled, true);
});

test('parseProjectFile rejects corrupt JSON, wrong format, and unsupported schema versions', () => {
  assert.equal(parseProjectFile('').ok, false);
  assert.equal(parseProjectFile('{bad json').ok, false);
  assert.equal(parseProjectFile(JSON.stringify({ format: 'other', schemaVersion: 1 })).ok, false);
  assert.equal(
    parseProjectFile(
      JSON.stringify({
        format: 'spliter-studio-project',
        schemaVersion: 99,
        data: {},
      }),
    ).ok,
    false,
  );
  assert.equal(
    parseProjectFile(
      JSON.stringify({
        format: 'spliter-studio-project',
        schemaVersion: 1,
        data: { program: {}, preview: {} },
      }),
    ).ok,
    false,
  );
});

test('sanitizeProjectName and suggestProjectFilename remove control and path chars', () => {
  assert.equal(sanitizeProjectName('   \u0000  '), 'Untitled Show');
  assert.equal(suggestProjectFilename('Evening News / 2027: Main?'), 'evening-news-2027-main.spliter');
});
