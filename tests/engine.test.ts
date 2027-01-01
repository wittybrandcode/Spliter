import assert from 'node:assert/strict';
import test from 'node:test';
import { computeStageLayout, getStageDimensions } from '../src/utils/layoutEngine';
import { findDuplicatePinnedSlots } from '../src/utils/customLayoutEngine';
import { applySourceSwap, evaluateSourceSwap } from '../src/utils/swapRules';
import { buildBridgePayload, effectiveAudioVolume, generateAmcpCommands } from '../src/utils/amcpGenerator';
import { calculateNdiBandwidth } from '../src/utils/ndiBandwidth';
import { deepCloneValue, snapshotsEqual } from '../src/utils/equality';
import { useTelemetryStore } from '../src/store/useTelemetryStore';
import {
  DEFAULT_LT_COLORS,
  getUniformDisplayMode,
  normalizeNameplate,
  resolveEffectiveDisplayMode,
  resolveSlotLowerThirdState,
} from '../src/utils/nameplateRenderer';
import {
  evaluatePreTakeGuardrails,
  getNextRundownIndex,
  resolveAudioMeterLevel,
  resolveSlotAutoOutSeconds,
} from '../src/utils/broadcastHelpers';
import { planSceneTakeAmcp, sanitizeAmcpArg } from '../src/utils/casparAmcpPlanner';
import { GeometrySettings, NameplateSettings, OutputSettings, SceneSnapshot, SlotConfig } from '../src/types';

function makeGeometry(patch?: Partial<GeometrySettings>): GeometrySettings {
  return {
    stageWidth: 1920,
    stageHeight: 1080,
    safeZone: 'broadcast-90',
    safeMarginX: 96,
    safeMarginY: 54,
    tickerHeight: 200,
    tickerBottomOffset: 54,
    outerMargin: 16,
    windowGap: 16,
    borderRadius: 0,
    borderWidth: 2,
    borderColor: '#1e293b',
    backgroundColor: '#000000',
    transparentBg: false,
    fitMode: 'cover',
    heroSide: 'right',
    heroRatio: 0.65,
    pipCorner: 'bottom-left',
    pipScale: 0.25,
    ...patch,
  };
}

function makeNameplate(): NameplateSettings {
  return {
    showAll: true,
    theme: 'news',
    accentColor: '#2563eb',
    accentSide: 'right',
    anchor: 'bottom-right',
    placement: 'per-slot',
    rtl: true,
    showName: true,
    showRole: true,
    showRoleTagBadge: false,
    displayMode: 'both',
    infoLayout: 'stacked',
    cornerRadius: 0,
    livePulse: true,
    ...DEFAULT_LT_COLORS,
    scalePct: 100,
    autoScale: true,
    margin: 20,
    animation: 'slide',
    animDurationMs: 400,
    autoOutSeconds: 0,
    showTitle: false,
    programTitle: '',
    titleCorner: 'top-right',
    showLiveBug: false,
    liveBugText: 'مباشر',
    liveBugPulse: false,
    showChannelBug: false,
    channelBugText: 'NDI BOX',
    bugCorner: 'top-left',
    bugOpacity: 92,
    showClock: false,
    clockFormat: '24h',
    clockCorner: 'top-right',
    showTicker: false,
    tickerLabel: '',
    tickerText: '',
    tickerSpeed: 'normal',
    tickerBgColor: '#dc2626',
  };
}

function makeSlot(id: number, tag: SlotConfig['sourceTag'] = 'guest', enabled = true): SlotConfig {
  return {
    id,
    name: `Source ${id}`,
    role: tag === 'host' ? 'Host' : 'Guest',
    ndiSource: `NDI-SRC-${id}`,
    sourceType: 'ndi',
    enabled,
    showLowerThird: true,
    audioMode: 'afv',
    gain: 100,
    signalStatus: 'online',
    sourceTag: tag,
  };
}

function makeOutput(patch?: Partial<OutputSettings>): OutputSettings {
  return {
    casparChannel: 1,
    baseLayer: 10,
    overlayLayer: 30,
    fps: 50,
    transitionFrames: 18,
    audioFadeFrames: 6,
    easing: 'EASEOUTCUBIC',
    outputNdiName: 'NDI-BOX-PGM (MAIN)',
    ndiAlphaMode: 'off',
    embedAudio: true,
    bridgeUrl: 'ws://localhost:8080',
    ...patch,
  };
}

function makeSnapshot(patch?: Partial<SceneSnapshot>): SceneSnapshot {
  return {
    layout: 'auto-grid',
    offlineBehavior: 'hold',
    heroSlotId: 1,
    hostModeEnabled: true,
    hostSlotId: 1,
    hostSlotIds: [1],
    maxHosts: 2,
    manualOrder: false,
    slots: [
      makeSlot(1, 'host', true),
      makeSlot(2, 'guest', true),
      makeSlot(3, 'graphics', true),
    ],
    geometry: makeGeometry(),
    nameplate: makeNameplate(),
    ...patch,
  };
}

test('Dynamic stage dimensions compute correctly for LED Wall 3840x1080', () => {
  const snap = makeSnapshot({
    geometry: makeGeometry({ stageWidth: 3840, stageHeight: 1080 }),
  });
  const dims = getStageDimensions(snap.geometry);
  assert.equal(dims.width, 3840);
  assert.equal(dims.height, 1080);

  const layout = computeStageLayout(snap);
  assert.equal(layout.stageWidth, 3840);
  assert.equal(layout.stageHeight, 1080);
});

test('amcpGenerator keeps embedAudio === false consistent across AMCP and Bridge JSON', () => {
  const snap = makeSnapshot();
  const out = makeOutput({ embedAudio: false });
  assert.equal(effectiveAudioVolume(out, 1.0), 0);

  const amcp = generateAmcpCommands(snap, out);
  const payload = buildBridgePayload(snap, out);

  const volumeLines = amcp.split('\n').filter((l) => l.includes(' VOLUME '));
  assert.ok(volumeLines.length > 0);
  volumeLines.forEach((line) => assert.match(line, /VOLUME 0\.0000/));

  payload.slots.forEach((s) => assert.equal(s.volume, 0));
});

test('amcpGenerator emits crop, color correction, and horizontal flip commands', () => {
  const snap = makeSnapshot();
  snap.slots[0] = {
    ...snap.slots[0],
    enabled: true,
    cropLeft: 10,
    cropTop: 5,
    brightness: 120,
    contrast: 110,
    saturation: 90,
    flipH: true,
    warmth: 15,
    audioDelayMs: 120,
  };
  const amcp = generateAmcpCommands(snap, makeOutput());
  assert.match(amcp, /MIXER \d+-\d+ CROP 0\.1000 0\.0500 1\.0000 1\.0000/);
  assert.match(amcp, /MIXER \d+-\d+ BRIGHTNESS 1\.2000/);
  assert.match(amcp, /MIXER \d+-\d+ CONTRAST 1\.1000/);
  assert.match(amcp, /MIXER \d+-\d+ SATURATION 0\.9000/);
  assert.match(amcp, /FlipH:ON/);
  assert.match(amcp, /AudioDelay:120ms/);
});

test('swapRules blocks cross-role swap without hero transfer when manualOrder is false', () => {
  const snap = makeSnapshot({
    layout: 'auto-grid',
    manualOrder: false,
    heroSlotId: null,
  });
  const blocked = evaluateSourceSwap(snap, 1, 3);
  assert.equal(blocked.allowed, false);

  const manualSnap = { ...snap, manualOrder: true };
  const allowed = evaluateSourceSwap(manualSnap, 1, 3);
  assert.equal(allowed.allowed, true);
  assert.ok(applySourceSwap(manualSnap, 1, 3) !== null);
});

test('findDuplicatePinnedSlots catches duplicate zone pins', () => {
  const dupes = findDuplicatePinnedSlots({
    type: 'split',
    id: 'root',
    direction: 'row',
    ratio: 0.5,
    a: { type: 'leaf', id: 'a', role: 'host', pinnedSlotId: 2 },
    b: { type: 'leaf', id: 'b', role: 'guest', pinnedSlotId: 2 },
  });
  assert.deepEqual(dupes, [2]);
});

test('calculateNdiBandwidth scales for custom LED Wall and doubles PGM for fill-key alpha', () => {
  const base = calculateNdiBandwidth({
    inputCount: 2,
    includeProgramOut: true,
    includeReturnFeed: false,
    profile: 'full',
    resolution: 'custom',
    customWidth: 3840,
    customHeight: 1080,
    alphaMode: 'off',
    fps: 50,
    linkGbps: 10,
    headroomPct: 20,
  });
  const fillKey = calculateNdiBandwidth({
    inputCount: 2,
    includeProgramOut: true,
    includeReturnFeed: false,
    profile: 'full',
    resolution: 'custom',
    customWidth: 3840,
    customHeight: 1080,
    alphaMode: 'fill-key',
    fps: 50,
    linkGbps: 10,
    headroomPct: 20,
  });
  assert.ok(base.perStreamMbps > 150);
  assert.equal(fillKey.pgmOutMbps, Math.round(base.perStreamMbps * 2 * 10) / 10);
});

test('snapshotsEqual performs structural equality cleanly', () => {
  const a = makeSnapshot();
  const b = deepCloneValue(a);
  assert.equal(snapshotsEqual(a, b), true);
  b.slots[0] = { ...b.slots[0], name: 'Modified Guest' };
  assert.equal(snapshotsEqual(a, b), false);
});

test('useTelemetryStore watchdog flags stopped frames as stale/frozen and decays stuck audio', () => {
  const store = useTelemetryStore.getState();
  store.clearAllProxies();
  store.setProxyFrame(1, 'data:image/jpeg;base64,AAAA');
  store.setAudioLevels({ 1: 85 });

  // Advance virtual clock beyond STALE_FRAME_MS & AUDIO_STALE_MS
  const future = Date.now() + 5000;
  const changed = store.runSignalWatchdog(future);
  assert.equal(changed, true);

  const after = useTelemetryStore.getState();
  assert.equal(after.staleSlots[1], true);
  assert.equal(after.frozenSlots[1], true);
  assert.equal(after.audioLevels[1], 0);
});

test('resolveSlotLowerThirdState defaults live ON and supports independent Option 01 & 02 toggles', () => {
  const np = makeNameplate();

  // Default slot has live ON ('مباشر'), location OFF, name+role ON
  const s1 = resolveSlotLowerThirdState(
    { name: 'طارق', role: 'مقدم', showLowerThird: true },
    np,
  );
  assert.equal(s1.showLive, true);
  assert.equal(s1.liveText, 'مباشر');
  assert.equal(s1.showLocation, false);
  assert.equal(s1.hasBadgeBar, true);
  assert.equal(s1.hasIdentityBar, true);

  // Location only (live OFF, Option 02 OFF)
  const s2 = resolveSlotLowerThirdState(
    {
      name: 'مراسل',
      role: 'القاهرة',
      showLowerThird: false,
      showLive: false,
      showLocation: true,
      locationText: 'القاهرة',
    },
    np,
  );
  assert.equal(s2.showLive, false);
  assert.equal(s2.showLocation, true);
  assert.equal(s2.hasBadgeBar, true);
  assert.equal(s2.hasIdentityBar, false);
  assert.equal(s2.hasAny, true);

  // Both off -> nothing rendered
  const s3 = resolveSlotLowerThirdState(
    { name: 'طارق', role: 'مقدم', showLowerThird: false, showLive: false, showLocation: false },
    np,
  );
  assert.equal(s3.hasAny, false);
});

test('normalizeNameplate forces per-slot placement, disables global LIVE bug, and preserves unified colors', () => {
  const base = makeNameplate();
  const normalized = normalizeNameplate(
    {
      placement: 'global' as 'per-slot',
      showLiveBug: true,
      infoLayout: 'inline',
      liveBgColor: '#111111',
      locationBgColor: '#eeeeee',
      nameBgColor: '#fafafa',
      infoBgColor: '#000000',
      cornerRadius: 8,
    },
    base,
  );
  assert.equal(normalized.placement, 'per-slot');
  assert.equal(normalized.showLiveBug, false);
  assert.equal(normalized.infoLayout, 'inline');
  assert.equal(normalized.cornerRadius, 8);
  assert.equal(normalized.liveBgColor, '#111111');
  assert.equal(normalized.locationBgColor, '#eeeeee');
  assert.equal(normalized.nameBgColor, '#fafafa');
  assert.equal(normalized.infoBgColor, '#000000');

  // Invalid hex falls back safely to defaults
  const fallback = normalizeNameplate({ liveBgColor: 'not-a-hex' }, base);
  assert.equal(fallback.liveBgColor, DEFAULT_LT_COLORS.liveBgColor);
});

test('amcpGenerator includes per-slot live and location fields in Bridge JSON', () => {
  const snap = makeSnapshot();
  snap.slots[0] = {
    ...snap.slots[0],
    showLive: true,
    liveText: 'مباشر الآن',
    showLocation: true,
    locationText: 'الرياض',
  };
  const payload = buildBridgePayload(snap, makeOutput());
  assert.equal(payload.slots[0].showLive, true);
  assert.equal(payload.slots[0].liveText, 'مباشر الآن');
  assert.equal(payload.slots[0].showLocation, true);
  assert.equal(payload.slots[0].locationText, 'الرياض');
});

test('displayMode cleanly switches between both, badge-only, and identity-only without losing slot text', () => {
  const slot = {
    name: 'طارق المنصور',
    role: 'مقدم البرنامج',
    showLowerThird: true,
    showLive: true,
    liveText: 'مباشر',
    showLocation: true,
    locationText: 'الاستوديو',
  };

  const both = resolveSlotLowerThirdState(slot, { ...makeNameplate(), displayMode: 'both' });
  assert.equal(both.hasBadgeBar, true);
  assert.equal(both.hasIdentityBar, true);
  assert.equal(both.hasAny, true);

  const badgeOnly = resolveSlotLowerThirdState(slot, { ...makeNameplate(), displayMode: 'badge-only' });
  assert.equal(badgeOnly.showLive, true);
  assert.equal(badgeOnly.showLocation, true);
  assert.equal(badgeOnly.hasBadgeBar, true);
  assert.equal(badgeOnly.hasIdentityBar, false);
  assert.equal(badgeOnly.showName, false);
  assert.equal(badgeOnly.showInfo, false);

  const identityOnly = resolveSlotLowerThirdState(slot, { ...makeNameplate(), displayMode: 'identity-only' });
  assert.equal(identityOnly.showLive, false);
  assert.equal(identityOnly.showLocation, false);
  assert.equal(identityOnly.hasBadgeBar, false);
  assert.equal(identityOnly.hasIdentityBar, true);
  assert.equal(identityOnly.showName, true);
  assert.equal(identityOnly.showInfo, true);

  // Normalizer keeps valid modes and defaults invalid ones to 'both'
  assert.equal(normalizeNameplate({ displayMode: 'badge-only' }, makeNameplate()).displayMode, 'badge-only');
  assert.equal(normalizeNameplate({ displayMode: 'identity-only' }, makeNameplate()).displayMode, 'identity-only');
  assert.equal(
    normalizeNameplate({ displayMode: 'unknown' as 'both' }, makeNameplate()).displayMode,
    'both',
  );

  // AMCP Bridge payload honors displayMode
  const snapBadge = makeSnapshot({
    nameplate: { ...makeNameplate(), displayMode: 'badge-only' },
  });
  snapBadge.slots[0] = { ...snapBadge.slots[0], showLive: true, showLocation: true, locationText: 'الرياض' };
  const pBadge = buildBridgePayload(snapBadge, makeOutput());
  assert.equal(pBadge.slots[0].showLowerThird, false);
  assert.equal(pBadge.slots[0].showLive, true);
  assert.equal(pBadge.slots[0].showLocation, true);

  const snapId = makeSnapshot({
    nameplate: { ...makeNameplate(), displayMode: 'identity-only' },
  });
  snapId.slots[0] = { ...snapId.slots[0], showLive: true, showLocation: true, locationText: 'الرياض' };
  const pId = buildBridgePayload(snapId, makeOutput());
  assert.equal(pId.slots[0].showLowerThird, true);
  assert.equal(pId.slots[0].showLive, false);
  assert.equal(pId.slots[0].showLocation, false);
  assert.equal(pId.slots[0].showAudioBars, false);
});

test('voice-statement mode shows name + info + audio bars without badge bar and pairs audio-only source on video layer', () => {
  const slot = {
    name: 'د. خالد العتيبي',
    role: 'تصريح صوتي · خبير اقتصادي',
    showLowerThird: true,
    showLive: true,
    liveText: 'مباشر',
    showLocation: true,
    locationText: 'جدة',
    audioOnlySource: 'PHONE-IN-01',
  };

  const voice = resolveSlotLowerThirdState(slot, {
    ...makeNameplate(),
    displayMode: 'voice-statement',
  });
  assert.equal(voice.hasBadgeBar, false);
  assert.equal(voice.showLive, false);
  assert.equal(voice.showLocation, false);
  assert.equal(voice.hasIdentityBar, true);
  assert.equal(voice.showName, true);
  assert.equal(voice.showInfo, true);
  assert.equal(voice.showAudioBars, true);
  assert.equal(voice.audioOnlySource, 'PHONE-IN-01');
  assert.equal(voice.hasAny, true);

  // If the slot hides lower-third, audio bars must also hide
  const hiddenVoice = resolveSlotLowerThirdState(
    { ...slot, showLowerThird: false },
    { ...makeNameplate(), displayMode: 'voice-statement' },
  );
  assert.equal(hiddenVoice.showAudioBars, false);
  assert.equal(hiddenVoice.hasAny, false);

  // Normalizer keeps voice-statement
  assert.equal(
    normalizeNameplate({ displayMode: 'voice-statement' }, makeNameplate()).displayMode,
    'voice-statement',
  );

  // AMCP script routes linked audio-only source on a separate silent-opacity layer
  const snapVoice = makeSnapshot({
    nameplate: { ...makeNameplate(), displayMode: 'voice-statement' },
  });
  snapVoice.slots[0] = {
    ...snapVoice.slots[0],
    enabled: true,
    signalStatus: 'online',
    showLowerThird: true,
    audioOnlySource: 'PHONE-IN-01',
    audioMode: 'on',
    gain: 100,
  };
  const output = makeOutput();
  const payload = buildBridgePayload(snapVoice, output);
  assert.equal(payload.slots[0].showLowerThird, true);
  assert.equal(payload.slots[0].showAudioBars, true);
  assert.equal(payload.slots[0].showLive, false);
  assert.equal(payload.slots[0].showLocation, false);
  assert.equal(payload.slots[0].audioOnlySource, 'PHONE-IN-01');

  const amcp = generateAmcpCommands(snapVoice, output, true);
  assert.match(amcp, /Audio-only linked source on top of video layer 10: PHONE-IN-01/);
  assert.match(amcp, /PLAY 1-\d+ "NDI\/PHONE-IN-01"/);
  assert.match(amcp, /"showAudioBars":true/);
  assert.match(amcp, /"audioOnlySource":"PHONE-IN-01"/);
});

test('per-slot displayMode supports mixed 4-mode scene, fallback, uniform detection, and AMCP/Bridge output', () => {
  const globalNp: NameplateSettings = { ...makeNameplate(), displayMode: 'both', showAll: true };

  // Legacy slot with undefined displayMode inherits global nameplate.displayMode
  const legacySlot: SlotConfig = {
    ...makeSnapshot().slots[0],
    id: 1,
    name: 'طارق',
    role: 'مقدم',
    showLowerThird: true,
    showLive: true,
    liveText: 'مباشر',
    showLocation: true,
    locationText: 'الاستوديو',
    enabled: true,
    signalStatus: 'online',
  };
  assert.equal(resolveEffectiveDisplayMode(legacySlot, globalNp), 'both');
  assert.equal(
    resolveEffectiveDisplayMode(legacySlot, { ...globalNp, displayMode: 'identity-only' }),
    'identity-only',
  );

  // Mixed 4-slot scene: all 4 modes simultaneously
  const slotBoth: SlotConfig = { ...legacySlot, id: 1, displayMode: 'both' };
  const slotBadge: SlotConfig = { ...legacySlot, id: 2, displayMode: 'badge-only', name: 'مراسل' };
  const slotIdentity: SlotConfig = {
    ...legacySlot,
    id: 3,
    displayMode: 'identity-only',
    name: 'ضيفة',
  };
  const slotVoice: SlotConfig = {
    ...legacySlot,
    id: 4,
    displayMode: 'voice-statement',
    name: 'متحدث هاتفي',
    audioOnlySource: 'PHONE-IN-02',
  };

  const rBoth = resolveSlotLowerThirdState(slotBoth, globalNp);
  assert.equal(rBoth.displayMode, 'both');
  assert.equal(rBoth.showLive, true);
  assert.equal(rBoth.showLocation, true);
  assert.equal(rBoth.showName, true);
  assert.equal(rBoth.showInfo, true);
  assert.equal(rBoth.showAudioBars, false);

  const rBadge = resolveSlotLowerThirdState(slotBadge, globalNp);
  assert.equal(rBadge.displayMode, 'badge-only');
  assert.equal(rBadge.showLive, true);
  assert.equal(rBadge.showLocation, true);
  assert.equal(rBadge.showName, false);
  assert.equal(rBadge.showInfo, false);
  assert.equal(rBadge.showAudioBars, false);

  const rIdentity = resolveSlotLowerThirdState(slotIdentity, globalNp);
  assert.equal(rIdentity.displayMode, 'identity-only');
  assert.equal(rIdentity.showLive, false);
  assert.equal(rIdentity.showLocation, false);
  assert.equal(rIdentity.showName, true);
  assert.equal(rIdentity.showInfo, true);
  assert.equal(rIdentity.showAudioBars, false);

  const rVoice = resolveSlotLowerThirdState(slotVoice, globalNp);
  assert.equal(rVoice.displayMode, 'voice-statement');
  assert.equal(rVoice.showLive, false);
  assert.equal(rVoice.showLocation, false);
  assert.equal(rVoice.showName, true);
  assert.equal(rVoice.showInfo, true);
  assert.equal(rVoice.showAudioBars, true);

  // Uniform vs mixed detector
  assert.equal(getUniformDisplayMode([slotBoth, slotBadge, slotIdentity, slotVoice], globalNp), 'mixed');
  assert.equal(
    getUniformDisplayMode([slotVoice, { ...slotBoth, displayMode: 'voice-statement' }], globalNp),
    'voice-statement',
  );
  assert.equal(getUniformDisplayMode([legacySlot, slotBoth], globalNp), 'both');

  // Bridge & AMCP emit per-slot independent flags
  const mixedSnap = makeSnapshot({
    nameplate: globalNp,
    slots: [slotBoth, slotBadge, slotIdentity, slotVoice],
  });
  const output = makeOutput();
  const payload = buildBridgePayload(mixedSnap, output);
  assert.equal(payload.slots[0].displayMode, 'both');
  assert.equal(payload.slots[0].showLowerThird, true);
  assert.equal(payload.slots[0].showLive, true);
  assert.equal(payload.slots[0].showAudioBars, false);

  assert.equal(payload.slots[1].displayMode, 'badge-only');
  assert.equal(payload.slots[1].showLowerThird, false);
  assert.equal(payload.slots[1].showLive, true);
  assert.equal(payload.slots[1].showLocation, true);

  assert.equal(payload.slots[2].displayMode, 'identity-only');
  assert.equal(payload.slots[2].showLowerThird, true);
  assert.equal(payload.slots[2].showLive, false);
  assert.equal(payload.slots[2].showLocation, false);

  assert.equal(payload.slots[3].displayMode, 'voice-statement');
  assert.equal(payload.slots[3].showLowerThird, true);
  assert.equal(payload.slots[3].showAudioBars, true);
  assert.equal(payload.slots[3].showLive, false);
  assert.equal(payload.slots[3].audioOnlySource, 'PHONE-IN-02');

  const amcp = generateAmcpCommands(mixedSnap, output, true);
  assert.match(amcp, /"displayMode":"both"/);
  assert.match(amcp, /"displayMode":"badge-only"/);
  assert.match(amcp, /"displayMode":"identity-only"/);
  assert.match(amcp, /"displayMode":"voice-statement"/);
  assert.match(amcp, /PLAY 1-\d+ "NDI\/PHONE-IN-02"/);
});

test('evaluatePreTakeGuardrails passes clean scenes and flags missing audio, empty badge, empty liveText/location', () => {
  const cleanSnap = makeSnapshot({
    nameplate: { ...makeNameplate(), showAll: true, displayMode: 'both' },
    slots: [
      { ...makeSlot(1, 'host', true), showLive: true, liveText: 'مباشر' },
      { ...makeSlot(2, 'guest', true), showLive: true }, // liveText undefined defaults to 'مباشر'
      { ...makeSlot(3, 'guest', false), displayMode: 'voice-statement', audioOnlySource: '' }, // disabled ignored
    ],
  });
  const clean = evaluatePreTakeGuardrails(cleanSnap);
  assert.equal(clean.canTakeCleanly, true);
  assert.equal(clean.warnings.length, 0);

  // Suppressed entirely when showAll is false
  const hiddenSnap = makeSnapshot({
    nameplate: { ...makeNameplate(), showAll: false },
    slots: [{ ...makeSlot(1, 'host', true), displayMode: 'voice-statement', audioOnlySource: '' }],
  });
  assert.equal(evaluatePreTakeGuardrails(hiddenSnap).canTakeCleanly, true);

  // Triggers specific warning codes
  const badSnap = makeSnapshot({
    nameplate: { ...makeNameplate(), showAll: true },
    slots: [
      { ...makeSlot(1, 'host', true), displayMode: 'voice-statement', showLowerThird: true, audioOnlySource: '   ' },
      { ...makeSlot(2, 'guest', true), displayMode: 'badge-only', showLive: false, showLocation: false },
      { ...makeSlot(3, 'guest', true), displayMode: 'badge-only', showLive: true, liveText: '   ', showLocation: true, locationText: '' },
    ],
  });
  const bad = evaluatePreTakeGuardrails(badSnap);
  assert.equal(bad.canTakeCleanly, false);
  const codes = bad.warnings.map((w) => w.code);
  assert.ok(codes.includes('voice-no-audio'));
  assert.ok(codes.includes('empty-badge'));
  assert.ok(codes.includes('empty-live-text'));
  assert.ok(codes.includes('empty-location'));
});

test('resolveSlotAutoOutSeconds handles inherit, permanent hold (0), and per-slot overrides', () => {
  const globalEight = { autoOutSeconds: 8 };
  assert.equal(resolveSlotAutoOutSeconds({}, globalEight), 8);
  assert.equal(resolveSlotAutoOutSeconds({ autoOutSeconds: undefined }, globalEight), 8);
  assert.equal(resolveSlotAutoOutSeconds({ autoOutSeconds: 0 }, globalEight), 0);
  assert.equal(resolveSlotAutoOutSeconds({ autoOutSeconds: 12 }, globalEight), 12);
  assert.equal(resolveSlotAutoOutSeconds({ autoOutSeconds: 200 }, globalEight), 120);
  assert.equal(resolveSlotAutoOutSeconds({}, { autoOutSeconds: 0 }), 0);
});

test('resolveAudioMeterLevel prefers bound audioOnlySource case-insensitively and falls back to slot meter', () => {
  const slotLevels = { 1: 42, 2: 18 };
  const sourceLevels = { 'PHONE-IN-01': 84 };
  assert.equal(resolveAudioMeterLevel({ id: 1, audioOnlySource: ' phone-in-01 ' }, slotLevels, sourceLevels), 84);
  assert.equal(resolveAudioMeterLevel({ id: 1, audioOnlySource: 'MISSING-SRC' }, slotLevels, sourceLevels), 42);
  assert.equal(resolveAudioMeterLevel({ id: 2, audioOnlySource: '' }, slotLevels, sourceLevels), 18);
  assert.equal(resolveAudioMeterLevel({ id: 9, audioOnlySource: '' }, slotLevels, sourceLevels), 0);
});

test('getNextRundownIndex handles empty, start, advance, clamp, and wrap modes', () => {
  assert.equal(getNextRundownIndex(null, 0), null);
  assert.equal(getNextRundownIndex(null, 3), 0);
  assert.equal(getNextRundownIndex(0, 3), 1);
  assert.equal(getNextRundownIndex(2, 3), 2);
  assert.equal(getNextRundownIndex(2, 3, true), 0);
  assert.equal(getNextRundownIndex(99, 3), 0);
});

test('planSceneTakeAmcp generates multi-NDI video, silent audio-only layers, crop/color/flip, and CG UPDATE', () => {
  const active = new Map<string, string>();
  active.set('1-10', 'OLD-CAM');
  active.set('1-13', 'AUDIO:OLD-PHONE'); // slot 2 (idx 1) previously had audio-only playing

  const plan = planSceneTakeAmcp(
    {
      type: 'SCENE_TAKE',
      playNewSources: true,
      layout: 'hero-side',
      showAllNames: true,
      triggerId: 4,
      output: {
        channel: 1,
        baseLayer: 10,
        overlayLayer: 30,
        fps: 50,
        transitionFrames: 12,
        audioFadeFrames: 6,
        easing: 'EASEOUTCUBIC',
        ndiOutput: 'SPLITER-PGM',
        ndiAlphaMode: 'off',
        embedAudio: true,
      },
      slots: [
        {
          id: 1,
          layer: 10,
          ndiSource: 'CAM-1',
          name: 'مداخلة هاتفية',
          role: 'تصريح صوتي',
          enabled: true,
          state: 'live',
          visible: true,
          fill: { x: 0.5, y: 0, width: 0.5, height: 1 },
          flipH: true,
          cropNorm: { left: 0.1, top: 0.05, right: 0.95, bottom: 1 },
          color: { brightness: 110, contrast: 105, saturation: 95 },
          audioMode: 'on',
          volume: 0.85,
          displayMode: 'voice-statement',
          showLowerThird: true,
          showAudioBars: true,
          audioOnlySource: 'PHONE-IN-01',
        },
        {
          id: 2,
          layer: 11,
          ndiSource: 'CAM-2',
          name: 'ضيفة',
          role: 'محللة',
          enabled: false,
          state: 'hidden',
          visible: false,
          fill: { x: 0, y: 0, width: 0.5, height: 1 },
          audioMode: 'mute',
          volume: 0,
          showLowerThird: false,
        },
      ],
    },
    active,
    1,
  );

  const cmds = plan.commands.map((c) => c.cmd);
  assert.ok(cmds.includes('PLAY 1-9 "#000000"'));
  assert.ok(cmds.includes('PLAY 1-10 "NDI/CAM-1"'));
  assert.ok(cmds.includes('PLAY 1-12 "NDI/PHONE-IN-01"'));
  assert.ok(cmds.includes('MIXER 1-12 OPACITY 0.0000 0 LINEAR'));
  assert.ok(cmds.includes('MIXER 1-12 VOLUME 0.8500 6 LINEAR'));
  // Horizontal flip produces negative width from right-edge origin
  assert.ok(cmds.some((c) => c.includes('MIXER 1-10 FILL 1.0000 0.0000 -0.5000 1.0000')));
  assert.ok(cmds.some((c) => c.includes('MIXER 1-10 CROP 0.1000 0.0500 0.9500 1.0000')));
  assert.ok(cmds.some((c) => c.includes('MIXER 1-10 BRIGHTNESS 1.1000')));
  // Previously active audio-only layer on slot 2 is silenced and stopped
  assert.ok(cmds.includes('MIXER 1-13 VOLUME 0.0000 6 LINEAR'));
  assert.ok(cmds.includes('STOP 1-13'));
  // CG UPDATE contains voice-statement metadata
  assert.match(plan.cgUpdateCommand, /^CG 1-30 UPDATE 1 "/);
  assert.match(plan.cgUpdateCommand, /\\"showAudioBars\\":true/);
  assert.match(plan.cgUpdateCommand, /\\"audioOnlySource\\":\\"PHONE-IN-01\\"/);
  // AMCP injection stripping
  assert.equal(sanitizeAmcpArg('CAM-1\r\nCLEAR 1\0'), 'CAM-1  CLEAR 1');
});

test('planSceneTakeAmcp applies audioRouting PAN, safety ceiling, and voice-statement ducking', () => {
  const active = new Map<string, string>();
  const plan = planSceneTakeAmcp(
    {
      type: 'SCENE_TAKE',
      playNewSources: true,
      layout: 'hero-side',
      showAllNames: true,
      output: {
        channel: 1,
        baseLayer: 10,
        overlayLayer: 30,
        fps: 50,
        transitionFrames: 10,
        audioFadeFrames: 6,
        easing: 'LINEAR',
        ndiOutput: 'SPLITER-PGM',
        ndiAlphaMode: 'off',
        embedAudio: true,
        voiceDuckEnabled: true,
        voiceDuckLevel: 0.3,
      },
      slots: [
        {
          id: 1,
          layer: 10,
          ndiSource: 'BROLL-1',
          name: 'تصريح صوتي',
          role: 'متحدث',
          enabled: true,
          state: 'live',
          visible: true,
          fill: { x: 0, y: 0, width: 0.5, height: 1 },
          audioMode: 'on',
          audioRouting: 'mono-left',
          audioSafetyCeiling: 0.8,
          volume: 1.0,
          displayMode: 'voice-statement',
          showLowerThird: true,
          audioOnlySource: 'PHONE-01',
        },
        {
          id: 2,
          layer: 11,
          ndiSource: 'BG-CAM',
          name: 'مراسل',
          role: 'خلفية',
          enabled: true,
          state: 'live',
          visible: true,
          fill: { x: 0.5, y: 0, width: 0.5, height: 1 },
          audioMode: 'on',
          audioRouting: 'mono-right',
          volume: 1.0,
          displayMode: 'both',
          showLowerThird: true,
        },
      ],
    },
    active,
    1,
  );

  const cmds = plan.commands.map((c) => c.cmd);
  assert.ok(cmds.includes('MIXER 1-12 VOLUME 0.8000 6 LINEAR'));
  assert.ok(cmds.includes('MIXER 1-10 PAN -1.0000'));
  assert.ok(cmds.includes('MIXER 1-11 VOLUME 0.3000 6 LINEAR'));
  assert.ok(cmds.includes('MIXER 1-11 PAN 1.0000'));
});


