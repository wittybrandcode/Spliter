export type NdiProfile = 'full' | 'hx3' | 'hx2';
export type NdiResolution = '720p' | '1080p' | '2160p' | 'custom';
export type LinkCapacityGbps = 1 | 2.5 | 10;
export type NdiAlphaMode = 'off' | 'straight' | 'fill-key';

export interface NdiBandwidthInput {
  inputCount: number;
  includeProgramOut: boolean;
  includeReturnFeed: boolean;
  profile: NdiProfile;
  resolution: NdiResolution;
  customWidth?: number;
  customHeight?: number;
  alphaMode?: NdiAlphaMode;
  fps: 25 | 30 | 50 | 60;
  linkGbps: LinkCapacityGbps;
  headroomPct: number;
}

export interface NdiBandwidthResult {
  perStreamMbps: number;
  pgmOutMbps: number;
  audioPerStreamMbps: number;
  inputsMbps: number;
  outputsMbps: number;
  rawTotalMbps: number;
  recommendedMbps: number;
  linkCapacityMbps: number;
  utilizationPct: number;
  status: 'safe' | 'caution' | 'critical';
  suggestedLinkGbps: LinkCapacityGbps | null;
  summary: string;
}

// Typical real-world peak video bitrate per NDI stream (Mbps)
const VIDEO_BITRATE_TABLE: Record<NdiProfile, Record<'720p' | '1080p' | '2160p', Record<'low' | 'high', number>>> = {
  full: {
    '720p': { low: 50, high: 75 },
    '1080p': { low: 95, high: 125 },
    '2160p': { low: 200, high: 250 },
  },
  hx3: {
    '720p': { low: 14, high: 22 },
    '1080p': { low: 24, high: 40 },
    '2160p': { low: 55, high: 80 },
  },
  hx2: {
    '720p': { low: 6, high: 10 },
    '1080p': { low: 11, high: 20 },
    '2160p': { low: 30, high: 45 },
  },
};

// Uncompressed 48kHz PCM stereo overhead + minimal metadata/TCP framing
const AUDIO_MBPS_PER_STREAM = 2.4;
const REF_1080P_PIXELS = 1920 * 1080;

export function calculateNdiBandwidth(input: NdiBandwidthInput): NdiBandwidthResult {
  const fpsTier = input.fps >= 50 ? 'high' : 'low';
  const fpsFactor = input.fps === 50 ? 0.9 : input.fps === 25 ? 0.92 : 1;

  let baseVideoMbps: number;
  if (input.resolution === 'custom' && input.customWidth && input.customHeight) {
    const ref1080 = VIDEO_BITRATE_TABLE[input.profile]['1080p'][fpsTier] * fpsFactor;
    const pixels = Math.max(640 * 360, input.customWidth * input.customHeight);
    // NDI bitrate scales sub-linearly with pixel area (~0.82 exponent matches real codec measurements)
    const areaScale = Math.pow(pixels / REF_1080P_PIXELS, 0.82);
    baseVideoMbps = ref1080 * Math.max(0.35, Math.min(4.5, areaScale));
  } else {
    const tierKey = input.resolution === 'custom' ? '1080p' : input.resolution;
    baseVideoMbps = VIDEO_BITRATE_TABLE[input.profile][tierKey][fpsTier] * fpsFactor;
  }

  const perStreamMbps = Math.round((baseVideoMbps + AUDIO_MBPS_PER_STREAM) * 10) / 10;

  // Alpha Fill+Key sends two synchronized streams on output (roughly 2x video bitrate); Straight adds ~20% overhead
  const alphaMultiplier =
    input.alphaMode === 'fill-key' ? 2 : input.alphaMode === 'straight' ? 1.2 : 1;
  const pgmOutMbps = Math.round(perStreamMbps * alphaMultiplier * 10) / 10;

  const safeInputs = Math.max(0, Math.round(input.inputCount));
  const inputsMbps = Math.round(safeInputs * perStreamMbps);
  const outputsMbps = Math.round(
    (input.includeProgramOut ? pgmOutMbps : 0) + (input.includeReturnFeed ? perStreamMbps : 0),
  );
  const rawTotalMbps = inputsMbps + outputsMbps;

  const headroom = Math.max(0, Math.min(60, input.headroomPct));
  const recommendedMbps = Math.round(rawTotalMbps * (1 + headroom / 100));
  const linkCapacityMbps = Math.round(input.linkGbps * 1000);
  const utilizationPct = Math.round((recommendedMbps / linkCapacityMbps) * 100);

  let status: NdiBandwidthResult['status'] = 'safe';
  if (utilizationPct > 85) {
    status = 'critical';
  } else if (utilizationPct > 65) {
    status = 'caution';
  }

  let suggestedLinkGbps: LinkCapacityGbps | null = null;
  if (recommendedMbps > 8500) {
    suggestedLinkGbps = 10;
  } else if (recommendedMbps > 2125) {
    suggestedLinkGbps = 10;
  } else if (recommendedMbps > 850) {
    suggestedLinkGbps = 2.5;
  }

  let summary = '';
  if (status === 'safe') {
    summary = `سعة الشبكة ${input.linkGbps}GbE كافية ومريحة لهذا المشهد.`;
  } else if (status === 'caution') {
    summary =
      suggestedLinkGbps && suggestedLinkGbps > input.linkGbps
        ? `الاستهلاك يقترب من سقف ${input.linkGbps}GbE — يُنصح بـ ${suggestedLinkGbps}GbE أو استخدام NDI|HX3 للضيوف.`
        : `حمل مرتفع — خصّص كرت شبكة/VLAN مستقل لحركة NDI.`;
  } else {
    summary =
      input.linkGbps < 10
        ? `الشبكة مشبعة — ارفع السرعة إلى ${suggestedLinkGbps ?? 10}GbE أو حوّل المصادر إلى NDI|HX2/HX3.`
        : `تجاوز ميزانية كرت 10GbE الواحد — قلّل عدد مصادر Full NDI أو استخدم HX3.`;
  }

  return {
    perStreamMbps,
    pgmOutMbps,
    audioPerStreamMbps: AUDIO_MBPS_PER_STREAM,
    inputsMbps,
    outputsMbps,
    rawTotalMbps,
    recommendedMbps,
    linkCapacityMbps,
    utilizationPct,
    status,
    suggestedLinkGbps,
    summary,
  };
}

export function deriveBridgeHttpBase(bridgeWsUrl: string): string {
  const trimmed = (bridgeWsUrl || '').trim();
  if (!trimmed) return 'http://127.0.0.1:8080';
  try {
    const parsed = new URL(trimmed);
    const protocol = parsed.protocol === 'wss:' ? 'https:' : 'http:';
    return `${protocol}//${parsed.host}`;
  } catch {
    return 'http://127.0.0.1:8080';
  }
}
