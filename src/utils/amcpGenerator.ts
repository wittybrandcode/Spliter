import { OutputSettings, SceneSnapshot, SlotConfig } from '../types';
import { computeStageLayout } from './layoutEngine';
import { resolveEffectiveDisplayMode } from './nameplateRenderer';
import { resolveSlotTag } from './sourceTags';

function fmt(n: number): string {
  return n.toFixed(4);
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

export function effectiveAudioVolume(output: OutputSettings, computedVolume: number): number {
  if (output.embedAudio === false) return 0;
  return clamp(computedVolume, 0, 1.5);
}

function computeCropBounds(slot: SlotConfig) {
  const left = clamp((slot.cropLeft ?? 0) / 100, 0, 0.4);
  const top = clamp((slot.cropTop ?? 0) / 100, 0, 0.4);
  const rightInset = clamp((slot.cropRight ?? 0) / 100, 0, 0.4);
  const bottomInset = clamp((slot.cropBottom ?? 0) / 100, 0, 0.4);
  const isCropped = left > 0 || top > 0 || rightInset > 0 || bottomInset > 0;
  return {
    left,
    top,
    right: Math.max(left + 0.05, 1 - rightInset),
    bottom: Math.max(top + 0.05, 1 - bottomInset),
    rawPct: {
      top: slot.cropTop ?? 0,
      right: slot.cropRight ?? 0,
      bottom: slot.cropBottom ?? 0,
      left: slot.cropLeft ?? 0,
    },
    isCropped,
  };
}

function computeColorCorrection(slot: SlotConfig) {
  const brightness = clamp(slot.brightness ?? 100, 50, 150);
  const contrast = clamp(slot.contrast ?? 100, 50, 150);
  const saturation = clamp(slot.saturation ?? 100, 0, 200);
  const warmth = clamp(slot.warmth ?? 0, -50, 50);
  return {
    brightness,
    contrast,
    saturation,
    warmth,
    normBrightness: brightness / 100,
    normContrast: contrast / 100,
    normSaturation: saturation / 100,
  };
}

function computeFillRect(norm: { x: number; y: number; width: number; height: number }, flipH: boolean) {
  if (!flipH) return norm;
  // Standard CasparCG horizontal mirror via negative width and right-edge origin
  return {
    x: norm.x + norm.width,
    y: norm.y,
    width: -norm.width,
    height: norm.height,
  };
}

export function generateAmcpCommands(
  snapshot: SceneSnapshot,
  output: OutputSettings,
  includePlayCommands = false,
): string {
  const layout = computeStageLayout(snapshot);
  const ch = output.casparChannel;
  const frames = output.transitionFrames;
  const audioFrames = output.audioFadeFrames;
  const easing = output.easing;

  const activeHostIds = snapshot.hostModeEnabled
    ? (snapshot.hostSlotIds ?? (snapshot.hostSlotId != null ? [snapshot.hostSlotId] : []))
    : [];

  const lines: string[] = [
    `# NDI Box Engine -> CasparCG AMCP Batch`,
    `# Target: CH${ch} (${output.outputNdiName}) | ${layout.stageWidth}x${layout.stageHeight}@${output.fps}fps | Alpha: ${output.ndiAlphaMode ?? 'off'} | AudioEmbed: ${output.embedAudio !== false ? 'ON' : 'OFF'}`,
    `# Layout: ${snapshot.layout} | Order: ${snapshot.manualOrder ? 'MANUAL' : 'ROLE'} | Rule: ${layout.compositionRule ?? 'standard'} | SafeZone: ${snapshot.geometry.safeZone}`,
    '',
  ];

  // Clear or hide background if transparent
  if (!snapshot.geometry.transparentBg && output.ndiAlphaMode !== 'fill-key') {
    lines.push(`# Stage background layer`);
    lines.push(`PLAY ${ch}-${Math.max(1, output.baseLayer - 1)} "${snapshot.geometry.backgroundColor}"`);
    lines.push('');
  }

  snapshot.slots.forEach((slot, idx) => {
    const layer = output.baseLayer + idx;
    const computed = layout.slots[slot.id];
    if (!computed) return;

    const tag = resolveSlotTag(slot, activeHostIds);
    const fitMode =
      slot.fitMode ?? computed.zoneFitMode ?? (tag === 'graphics' ? 'contain' : snapshot.geometry.fitMode);
    const label = slot.name || `Slot ${slot.id}`;
    const vol = effectiveAudioVolume(output, computed.audioVolume);
    const crop = computeCropBounds(slot);
    const color = computeColorCorrection(slot);
    const flipH = Boolean(slot.flipH);
    const zoom = clamp(slot.zoom ?? 1, 1, 2.5);
    const panX = clamp(slot.panX ?? 50, 0, 100);
    const panY = clamp(slot.panY ?? 50, 0, 100);
    const audioDelayMs = clamp(slot.audioDelayMs ?? 0, 0, 500);
    const fill = computeFillRect(computed.norm, flipH);

    lines.push(
      `# Slot ${slot.id}: ${label} [${tag.toUpperCase()} / ${fitMode}] (${slot.audioMode.toUpperCase()} / ${slot.signalStatus})`,
    );

    if (includePlayCommands && slot.enabled && slot.ndiSource) {
      lines.push(`PLAY ${ch}-${layer} "NDI/${slot.ndiSource}"`);
    }

    const audioOnlySrc = (slot.audioOnlySource ?? '').trim();
    if (audioOnlySrc) {
      const audioLayer = output.baseLayer + snapshot.slots.length + idx;
      lines.push(`# Audio-only linked source on top of video layer ${layer}: ${audioOnlySrc}`);
      if (includePlayCommands && slot.enabled && computed.visible && computed.state === 'live') {
        lines.push(`PLAY ${ch}-${audioLayer} "NDI/${audioOnlySrc}"`);
        lines.push(`MIXER ${ch}-${audioLayer} OPACITY 0.0000 0 LINEAR`);
        lines.push(`MIXER ${ch}-${audioLayer} VOLUME ${fmt(vol)} ${audioFrames} LINEAR`);
      }
    }

    if (flipH || zoom > 1 || panX !== 50 || panY !== 50 || color.warmth !== 0 || audioDelayMs > 0) {
      lines.push(
        `# Corrections -> FlipH:${flipH ? 'ON' : 'OFF'} | Zoom:${zoom.toFixed(2)}x Pan:(${panX},${panY}) | Warmth:${color.warmth} | AudioDelay:${audioDelayMs}ms (Bridge-assisted)`,
      );
    }

    if (!computed.visible || computed.state === 'hidden') {
      lines.push(`MIXER ${ch}-${layer} VOLUME ${fmt(vol)} ${audioFrames} LINEAR`);
      lines.push(`MIXER ${ch}-${layer} OPACITY 0.0000 ${frames} ${easing}`);
      lines.push(
        `MIXER ${ch}-${layer} FILL ${fmt(computed.norm.x)} ${fmt(computed.norm.y)} 0.0000 0.0000 ${frames} ${easing}`,
      );
    } else if (computed.state === 'hold') {
      lines.push(`MIXER ${ch}-${layer} VOLUME 0.0000 ${audioFrames} LINEAR`);
      lines.push(`MIXER ${ch}-${layer} OPACITY 0.6500 ${Math.min(frames, 8)} LINEAR`);
      lines.push(
        `MIXER ${ch}-${layer} FILL ${fmt(fill.x)} ${fmt(fill.y)} ${fmt(fill.width)} ${fmt(fill.height)} ${frames} ${easing}`,
      );
      lines.push(
        `MIXER ${ch}-${layer} CROP ${fmt(crop.left)} ${fmt(crop.top)} ${fmt(crop.right)} ${fmt(crop.bottom)}`,
      );
      lines.push(`MIXER ${ch}-${layer} BRIGHTNESS ${fmt(color.normBrightness)}`);
      lines.push(`MIXER ${ch}-${layer} CONTRAST ${fmt(color.normContrast)}`);
      lines.push(`MIXER ${ch}-${layer} SATURATION ${fmt(color.normSaturation)}`);
    } else {
      lines.push(
        `MIXER ${ch}-${layer} FILL ${fmt(fill.x)} ${fmt(fill.y)} ${fmt(fill.width)} ${fmt(fill.height)} ${frames} ${easing}`,
      );
      lines.push(
        `MIXER ${ch}-${layer} CROP ${fmt(crop.left)} ${fmt(crop.top)} ${fmt(crop.right)} ${fmt(crop.bottom)}`,
      );
      lines.push(`MIXER ${ch}-${layer} BRIGHTNESS ${fmt(color.normBrightness)}`);
      lines.push(`MIXER ${ch}-${layer} CONTRAST ${fmt(color.normContrast)}`);
      lines.push(`MIXER ${ch}-${layer} SATURATION ${fmt(color.normSaturation)}`);
      lines.push(`MIXER ${ch}-${layer} OPACITY 1.0000 ${frames} ${easing}`);
      lines.push(`MIXER ${ch}-${layer} VOLUME ${fmt(vol)} ${audioFrames} LINEAR`);
    }
    lines.push('');
  });

  // Clean HTML5 overlay sync note for rounded borders & lower thirds
  const globalDisplayMode = snapshot.nameplate.displayMode ?? 'both';
  const overlayPayload = JSON.stringify({
    layout: snapshot.layout,
    showAllNames: snapshot.nameplate.showAll,
    displayMode: globalDisplayMode,
    nameplate: snapshot.nameplate,
    visibleNames: snapshot.slots
      .map((s) => {
        const slotMode = resolveEffectiveDisplayMode(s, snapshot.nameplate);
        const allowBadge = slotMode === 'both' || slotMode === 'badge-only';
        const allowIdentity = slotMode !== 'badge-only';
        const isVoiceStatement = slotMode === 'voice-statement';
        return { s, slotMode, allowBadge, allowIdentity, isVoiceStatement };
      })
      .filter(
        ({ s, allowBadge, allowIdentity }) =>
          s.enabled &&
          s.signalStatus === 'online' &&
          ((allowIdentity && s.showLowerThird) ||
            (allowBadge && ((s.showLive ?? true) || Boolean(s.showLocation)))),
      )
      .map(({ s, slotMode, allowBadge, allowIdentity, isVoiceStatement }) => ({
        id: s.id,
        name: s.name,
        role: s.role,
        displayMode: slotMode,
        showLowerThird: allowIdentity && s.showLowerThird,
        showAudioBars: isVoiceStatement && s.showLowerThird,
        audioOnlySource: (s.audioOnlySource ?? '').trim(),
        showLive: allowBadge && (s.showLive ?? true),
        liveText: s.liveText ?? 'مباشر',
        showLocation: allowBadge && Boolean(s.showLocation),
        locationText: s.locationText ?? '',
      })),
  });
  lines.push(`# Optional HTML5 graphics & lower-thirds overlay (Layer ${output.overlayLayer})`);
  lines.push(`CG ${ch}-${output.overlayLayer} UPDATE 1 '${overlayPayload.replace(/'/g, "\\'")}'`);

  return lines.join('\n');
}

export function buildBridgePayload(snapshot: SceneSnapshot, output: OutputSettings) {
  const layout = computeStageLayout(snapshot);
  const activeHostIds = snapshot.hostModeEnabled
    ? (snapshot.hostSlotIds ?? (snapshot.hostSlotId != null ? [snapshot.hostSlotId] : []))
    : [];
  return {
    type: 'SCENE_TAKE',
    timestamp: new Date().toISOString(),
    output: {
      channel: output.casparChannel,
      baseLayer: output.baseLayer,
      overlayLayer: output.overlayLayer,
      width: layout.stageWidth,
      height: layout.stageHeight,
      fps: output.fps,
      transitionFrames: output.transitionFrames,
      audioFadeFrames: output.audioFadeFrames,
      easing: output.easing,
      ndiOutput: output.outputNdiName,
      ndiAlphaMode: output.ndiAlphaMode ?? 'off',
      embedAudio: output.embedAudio !== false,
      ...(output.voiceDuckEnabled ? { voiceDuckEnabled: true } : {}),
      ...(typeof output.voiceDuckLevel === 'number'
        ? { voiceDuckLevel: output.voiceDuckLevel }
        : {}),
      ...(typeof snapshot.nameplate.autoOutSeconds === 'number' &&
      snapshot.nameplate.autoOutSeconds > 0
        ? { autoOutSeconds: snapshot.nameplate.autoOutSeconds }
        : {}),
    },
    layout: snapshot.layout,
    manualOrder: Boolean(snapshot.manualOrder),
    customLayoutName: snapshot.activeCustomLayout?.name ?? null,
    compositionRule: layout.compositionRule ?? 'standard',
    overlapBlocked: Boolean(layout.overlapBlocked),
    voiceOver: Boolean(snapshot.voiceOver),
    offlineBehavior: snapshot.offlineBehavior,
    safeZone: snapshot.geometry.safeZone,
    showAllNames: snapshot.nameplate.showAll,
    nameplate: snapshot.nameplate,
    slots: snapshot.slots.map((slot, idx) => {
      const c = layout.slots[slot.id];
      const tag = resolveSlotTag(slot, activeHostIds);
      const fitMode =
        slot.fitMode ?? c.zoneFitMode ?? (tag === 'graphics' ? 'contain' : snapshot.geometry.fitMode);
      const crop = computeCropBounds(slot);
      const color = computeColorCorrection(slot);
      const flipH = Boolean(slot.flipH);
      const slotMode = resolveEffectiveDisplayMode(slot, snapshot.nameplate);
      const allowBadge = slotMode === 'both' || slotMode === 'badge-only';
      const allowIdentity = slotMode !== 'badge-only';
      const isVoiceStatement = slotMode === 'voice-statement';
      return {
        id: slot.id,
        layer: output.baseLayer + idx,
        ndiSource: slot.ndiSource,
        name: slot.name,
        role: slot.role,
        sourceTag: tag,
        fitMode,
        panX: clamp(slot.panX ?? 50, 0, 100),
        panY: clamp(slot.panY ?? 50, 0, 100),
        zoom: clamp(slot.zoom ?? 1, 1, 2.5),
        crop: crop.rawPct,
        cropNorm: {
          left: crop.left,
          top: crop.top,
          right: crop.right,
          bottom: crop.bottom,
        },
        flipH,
        color: {
          brightness: color.brightness,
          contrast: color.contrast,
          saturation: color.saturation,
          warmth: color.warmth,
        },
        audioDelayMs: clamp(slot.audioDelayMs ?? 0, 0, 500),
        enabled: slot.enabled,
        state: c.state,
        visible: c.visible,
        isHero: c.isHero,
        isPip: c.isPip,
        zIndex: c.zIndex,
        fill: c.norm,
        fillWithFlip: computeFillRect(c.norm, flipH),
        audioMode: slot.audioMode,
        ...(slot.audioRouting ? { audioRouting: slot.audioRouting } : {}),
        ...(typeof slot.audioSafetyCeiling === 'number'
          ? { audioSafetyCeiling: slot.audioSafetyCeiling }
          : {}),
        volume: effectiveAudioVolume(output, c.audioVolume),
        displayMode: slotMode,
        showLowerThird: allowIdentity && slot.showLowerThird && snapshot.nameplate.showAll,
        showAudioBars: isVoiceStatement && slot.showLowerThird && snapshot.nameplate.showAll,
        audioOnlySource: (slot.audioOnlySource ?? '').trim(),
        showLive: allowBadge && (slot.showLive ?? true) && snapshot.nameplate.showAll,
        liveText: slot.liveText ?? 'مباشر',
        showLocation: allowBadge && Boolean(slot.showLocation) && snapshot.nameplate.showAll,
        locationText: slot.locationText ?? '',
      };
    }),
  };
}
