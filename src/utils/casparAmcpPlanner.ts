/**
 * Pure, decoupled CasparCG AMCP command planner shared by bridge/server.ts and unit tests.
 * Keeps all sanitization, layer allocation, audio-only routing, flip/crop/color, and
 * HTML5 CG payload generation strictly deterministic and free of I/O.
 */

export const ALLOWED_EASINGS = new Set([
  'LINEAR',
  'EASEOUTCUBIC',
  'EASEINCUBIC',
  'EASEINOUTCUBIC',
  'EASEOUTQUAD',
  'EASEINQUAD',
  'EASEINOUTQUAD',
]);

export interface BridgeSlotInput {
  id: number;
  layer: number;
  ndiSource: string;
  name: string;
  role: string;
  enabled: boolean;
  state: 'live' | 'hold' | 'hidden';
  visible: boolean;
  isHero?: boolean;
  fill: { x: number; y: number; width: number; height: number };
  fillWithFlip?: { x: number; y: number; width: number; height: number };
  flipH?: boolean;
  cropNorm?: { left: number; top: number; right: number; bottom: number };
  color?: { brightness?: number; contrast?: number; saturation?: number; warmth?: number };
  audioMode: 'afv' | 'on' | 'mute';
  audioRouting?: 'stereo' | 'mono-left' | 'mono-right';
  audioSafetyCeiling?: number;
  volume: number;
  displayMode?: 'both' | 'badge-only' | 'identity-only' | 'voice-statement';
  showLowerThird: boolean;
  showAudioBars?: boolean;
  audioOnlySource?: string;
  showLive?: boolean;
  liveText?: string;
  showLocation?: boolean;
  locationText?: string;
}

export interface BridgeSceneTakeInput {
  type: 'SCENE_TAKE';
  playNewSources?: boolean;
  output: {
    channel: number;
    baseLayer: number;
    overlayLayer: number;
    fps: number;
    transitionFrames: number;
    audioFadeFrames: number;
    easing: string;
    ndiOutput: string;
    ndiAlphaMode?: 'off' | 'straight' | 'fill-key';
    embedAudio?: boolean;
    voiceDuckEnabled?: boolean;
    voiceDuckLevel?: number;
    autoOutSeconds?: number;
  };
  layout: string;
  offlineBehavior?: string;
  safeZone?: string;
  showAllNames?: boolean;
  nameplate?: Record<string, unknown>;
  triggerId?: number;
  slots: BridgeSlotInput[];
}

export interface PlannedAmcpCommand {
  cmd: string;
  /** Optional layer tracking update after the command succeeds */
  trackLayerKey?: string;
  trackSource?: string | null;
}

export interface AmcpPlanResult {
  channel: number;
  commands: PlannedAmcpCommand[];
  cgUpdateCommand: string;
}

export function clampNum(n: unknown, min: number, max: number, fallback = min): number {
  const num = typeof n === 'number' && Number.isFinite(n) ? n : fallback;
  return Math.min(max, Math.max(min, num));
}

export function sanitizeAmcpArg(value: unknown, maxLen = 180): string {
  return String(value ?? '')
    .replace(/[\r\n\0]/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .trim()
    .slice(0, maxLen);
}

export function sanitizeHexColor(value: unknown, fallback = '#000000'): string {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed) || /^#[0-9a-fA-F]{3}$/.test(trimmed)) {
    return trimmed.toUpperCase();
  }
  return fallback;
}

export function sanitizeEasing(value: unknown): string {
  const upper = String(value ?? 'EASEOUTCUBIC').toUpperCase();
  return ALLOWED_EASINGS.has(upper) ? upper : 'EASEOUTCUBIC';
}

function fmt(n: number): string {
  return n.toFixed(4);
}

function resolveFill(slot: BridgeSlotInput): { x: number; y: number; w: number; h: number } {
  const baseX = clampNum(slot.fill?.x, 0, 1, 0.5);
  const baseY = clampNum(slot.fill?.y, 0, 1, 0.5);
  const baseW = clampNum(slot.fill?.width, 0, 1, 0);
  const baseH = clampNum(slot.fill?.height, 0, 1, 0);

  if (slot.fillWithFlip) {
    return {
      x: clampNum(slot.fillWithFlip.x, -1, 2, baseX),
      y: clampNum(slot.fillWithFlip.y, -1, 2, baseY),
      w: clampNum(slot.fillWithFlip.width, -1, 1, baseW),
      h: clampNum(slot.fillWithFlip.height, -1, 1, baseH),
    };
  }
  if (slot.flipH) {
    return { x: baseX + baseW, y: baseY, w: -baseW, h: baseH };
  }
  return { x: baseX, y: baseY, w: baseW, h: baseH };
}

/**
 * Generates the exact ordered CasparCG AMCP batch for a SCENE_TAKE payload,
 * including multi-port NDI video layers, silent audio-only linked layers,
 * crop/color/flip corrections, and HTML5 lower-third overlay updates.
 */
export function planSceneTakeAmcp(
  payload: BridgeSceneTakeInput,
  activeLayerSources: ReadonlyMap<string, string>,
  defaultChannel = 1,
): AmcpPlanResult {
  const ch = Math.round(clampNum(payload.output?.channel, 1, 16, defaultChannel));
  const baseLayer = Math.round(clampNum(payload.output?.baseLayer, 1, 900, 10));
  const frames = Math.round(clampNum(payload.output?.transitionFrames, 0, 120, 18));
  const audioFrames = Math.round(clampNum(payload.output?.audioFadeFrames, 0, 30, 6));
  const easing = sanitizeEasing(payload.output?.easing);
  const overlayLayer = Math.round(clampNum(payload.output?.overlayLayer, 1, 999, 30));
  const alphaMode = payload.output?.ndiAlphaMode ?? 'off';
  const embedAudio = payload.output?.embedAudio !== false;
  const playNew = Boolean(payload.playNewSources);

  const commands: PlannedAmcpCommand[] = [];
  const slots = Array.isArray(payload.slots) ? payload.slots.slice(0, 32) : [];

  const duckEnabled = Boolean(payload.output?.voiceDuckEnabled);
  const duckFactor = clampNum(payload.output?.voiceDuckLevel, 0.1, 0.95, 0.35);
  const hasActiveVoiceStatement =
    duckEnabled &&
    slots.some(
      (s) =>
        s.enabled &&
        s.visible &&
        s.state === 'live' &&
        s.displayMode === 'voice-statement' &&
        Boolean(sanitizeAmcpArg(s.audioOnlySource ?? '', 128)),
    );

  // Optional opaque stage background on baseLayer - 1 (skipped on straight/fill-key alpha outputs)
  const bgLayer = Math.max(1, baseLayer - 1);
  if (alphaMode !== 'fill-key' && alphaMode !== 'straight' && bgLayer < baseLayer) {
    const bgKey = `${ch}-${bgLayer}`;
    const bgColor = sanitizeHexColor('#000000');
    if (playNew && activeLayerSources.get(bgKey) !== `COLOR:${bgColor}`) {
      commands.push({
        cmd: `PLAY ${ch}-${bgLayer} "${bgColor}"`,
        trackLayerKey: bgKey,
        trackSource: `COLOR:${bgColor}`,
      });
    }
  }

  slots.forEach((slot, idx) => {
    const layer = Math.round(clampNum(slot.layer, 1, 999, baseLayer + idx));
    const layerKey = `${ch}-${layer}`;
    const safeSource = sanitizeAmcpArg(slot.ndiSource, 128);
    const maxVol =
      typeof slot.audioSafetyCeiling === 'number'
        ? clampNum(slot.audioSafetyCeiling, 0.3, 1.5, 1.0)
        : 1.5;
    const isVoiceStatementSlot =
      slot.displayMode === 'voice-statement' &&
      Boolean(sanitizeAmcpArg(slot.audioOnlySource ?? '', 128));
    const baseVol = embedAudio ? clampNum(slot.volume, 0, maxVol, 0) : 0;
    const vol =
      hasActiveVoiceStatement && !isVoiceStatementSlot ? baseVol * duckFactor : baseVol;

    if (playNew && slot.enabled && safeSource) {
      if (activeLayerSources.get(layerKey) !== safeSource) {
        commands.push({
          cmd: `PLAY ${ch}-${layer} "NDI/${safeSource}"`,
          trackLayerKey: layerKey,
          trackSource: safeSource,
        });
      }
    } else if (playNew && !slot.enabled && activeLayerSources.has(layerKey)) {
      commands.push({
        cmd: `STOP ${ch}-${layer}`,
        trackLayerKey: layerKey,
        trackSource: null,
      });
    }

    // Audio-only linked source layer (e.g. voice-statement over video B-roll)
    const audioLayer = baseLayer + slots.length + idx;
    const audioLayerKey = `${ch}-${audioLayer}`;
    const audioOnlySrc = sanitizeAmcpArg(slot.audioOnlySource ?? '', 128);
    const shouldPlayAudioOnly =
      Boolean(audioOnlySrc) && slot.enabled && slot.visible && slot.state === 'live';

    if (shouldPlayAudioOnly) {
      if (playNew && activeLayerSources.get(audioLayerKey) !== `AUDIO:${audioOnlySrc}`) {
        commands.push({
          cmd: `PLAY ${ch}-${audioLayer} "NDI/${audioOnlySrc}"`,
          trackLayerKey: audioLayerKey,
          trackSource: `AUDIO:${audioOnlySrc}`,
        });
      }
      commands.push({ cmd: `MIXER ${ch}-${audioLayer} OPACITY 0.0000 0 LINEAR` });
      commands.push({
        cmd: `MIXER ${ch}-${audioLayer} VOLUME ${fmt(vol)} ${audioFrames} LINEAR`,
      });
    } else if (activeLayerSources.get(audioLayerKey)?.startsWith('AUDIO:')) {
      commands.push({
        cmd: `MIXER ${ch}-${audioLayer} VOLUME 0.0000 ${audioFrames} LINEAR`,
      });
      if (playNew) {
        commands.push({
          cmd: `STOP ${ch}-${audioLayer}`,
          trackLayerKey: audioLayerKey,
          trackSource: null,
        });
      }
    }

    const fill = resolveFill(slot);
    const cropLeft = clampNum(slot.cropNorm?.left, 0, 0.45, 0);
    const cropTop = clampNum(slot.cropNorm?.top, 0, 0.45, 0);
    const cropRight = clampNum(slot.cropNorm?.right, cropLeft + 0.05, 1, 1);
    const cropBottom = clampNum(slot.cropNorm?.bottom, cropTop + 0.05, 1, 1);
    const brightness = clampNum((slot.color?.brightness ?? 100) / 100, 0.5, 1.5, 1);
    const contrast = clampNum((slot.color?.contrast ?? 100) / 100, 0.5, 1.5, 1);
    const saturation = clampNum((slot.color?.saturation ?? 100) / 100, 0, 2, 1);

    if (!slot.visible || slot.state === 'hidden') {
      commands.push({ cmd: `MIXER ${ch}-${layer} VOLUME ${fmt(vol)} ${audioFrames} LINEAR` });
      commands.push({ cmd: `MIXER ${ch}-${layer} OPACITY 0.0000 ${frames} ${easing}` });
      commands.push({
        cmd: `MIXER ${ch}-${layer} FILL ${fmt(fill.x)} ${fmt(fill.y)} 0.0000 0.0000 ${frames} ${easing}`,
      });
    } else if (slot.state === 'hold') {
      commands.push({ cmd: `MIXER ${ch}-${layer} VOLUME 0.0000 ${audioFrames} LINEAR` });
      commands.push({
        cmd: `MIXER ${ch}-${layer} OPACITY 0.6500 ${Math.min(frames, 8)} LINEAR`,
      });
      commands.push({
        cmd: `MIXER ${ch}-${layer} FILL ${fmt(fill.x)} ${fmt(fill.y)} ${fmt(fill.w)} ${fmt(fill.h)} ${frames} ${easing}`,
      });
      commands.push({
        cmd: `MIXER ${ch}-${layer} CROP ${fmt(cropLeft)} ${fmt(cropTop)} ${fmt(cropRight)} ${fmt(cropBottom)}`,
      });
      commands.push({ cmd: `MIXER ${ch}-${layer} BRIGHTNESS ${fmt(brightness)}` });
      commands.push({ cmd: `MIXER ${ch}-${layer} CONTRAST ${fmt(contrast)}` });
      commands.push({ cmd: `MIXER ${ch}-${layer} SATURATION ${fmt(saturation)}` });
    } else {
      commands.push({
        cmd: `MIXER ${ch}-${layer} FILL ${fmt(fill.x)} ${fmt(fill.y)} ${fmt(fill.w)} ${fmt(fill.h)} ${frames} ${easing}`,
      });
      commands.push({
        cmd: `MIXER ${ch}-${layer} CROP ${fmt(cropLeft)} ${fmt(cropTop)} ${fmt(cropRight)} ${fmt(cropBottom)}`,
      });
      commands.push({ cmd: `MIXER ${ch}-${layer} BRIGHTNESS ${fmt(brightness)}` });
      commands.push({ cmd: `MIXER ${ch}-${layer} CONTRAST ${fmt(contrast)}` });
      commands.push({ cmd: `MIXER ${ch}-${layer} SATURATION ${fmt(saturation)}` });
      commands.push({ cmd: `MIXER ${ch}-${layer} OPACITY 1.0000 ${frames} ${easing}` });
      commands.push({ cmd: `MIXER ${ch}-${layer} VOLUME ${fmt(vol)} ${audioFrames} LINEAR` });
    }

    if (slot.audioRouting === 'mono-left') {
      commands.push({ cmd: `MIXER ${ch}-${layer} PAN -1.0000` });
    } else if (slot.audioRouting === 'mono-right') {
      commands.push({ cmd: `MIXER ${ch}-${layer} PAN 1.0000` });
    }
  });

  const visibleNames = slots
    .filter(
      (s) =>
        s.enabled &&
        s.state === 'live' &&
        (s.showLowerThird || s.showLive || s.showLocation),
    )
    .map((s) => ({
      id: s.id,
      name: String(s.name ?? '').slice(0, 80),
      role: String(s.role ?? '').slice(0, 80),
      ...(s.displayMode ? { displayMode: s.displayMode } : {}),
      showLowerThird: Boolean(s.showLowerThird),
      ...(s.showAudioBars ? { showAudioBars: true } : {}),
      ...(s.audioOnlySource ? { audioOnlySource: sanitizeAmcpArg(s.audioOnlySource, 64) } : {}),
      ...(typeof s.showLive === 'boolean' ? { showLive: s.showLive } : {}),
      ...(s.liveText ? { liveText: String(s.liveText).slice(0, 40) } : {}),
      ...(typeof s.showLocation === 'boolean' ? { showLocation: s.showLocation } : {}),
      ...(s.locationText ? { locationText: String(s.locationText).slice(0, 64) } : {}),
    }));

  const cgJson = JSON.stringify({
    layout: String(payload.layout ?? ''),
    ...(typeof payload.showAllNames === 'boolean' ? { showAllNames: payload.showAllNames } : {}),
    ...(typeof payload.triggerId === 'number' ? { triggerId: payload.triggerId } : {}),
    visibleNames,
  }).replace(/[\r\n]/g, ' ');
  const escapedCg = cgJson.replace(/\\/g, '\\\\').replace(/"/g, '\\"');

  return {
    channel: ch,
    commands,
    cgUpdateCommand: `CG ${ch}-${overlayLayer} UPDATE 1 "${escapedCg}"`,
  };
}
