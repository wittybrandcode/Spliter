import {
  type BridgeSceneTakeInput,
  type PlannedAmcpCommand,
  planSceneTakeAmcp,
} from '../src/utils/casparAmcpPlanner.ts';

/**
 * Pure CasparCG State Reconciler.
 * Compares live `INFO <channel>` layer state reported by CasparCG after TCP reconnect
 * against the bridge's desired last program snapshot so missing/restarted layers are
 * restored immediately without disturbing healthy playing layers.
 */

export interface ReconcilePlan {
  channel: number;
  missingLayers: number[];
  commands: PlannedAmcpCommand[];
  cgUpdateCommand: string;
}

/**
 * Parses CasparCG `INFO <channel>` XML or plain-text replies to extract
 * currently populated layer indices (e.g., <layer_10> or "layer_10").
 */
export function parseCasparInfoLayers(reply: string): Set<number> {
  const active = new Set<number>();
  if (!reply || typeof reply !== 'string') return active;

  // XML style from CasparCG 2.1–2.4+: <layer_10> ... <producer> ... </layer_10>
  const xmlRegex = /<layer_(\d+)>([\s\S]*?)<\/layer_\1>/gi;
  let match: RegExpExecArray | null;
  while ((match = xmlRegex.exec(reply)) !== null) {
    const layer = Number(match[1]);
    const body = match[2];
    if (!Number.isInteger(layer) || layer <= 0) continue;
    // Treat layer as active only if it has a producer/file/destination other than empty
    const isEmpty = /<type>\s*empty-producer\s*<\/type>/i.test(body) || body.trim().length === 0;
    if (!isEmpty) {
      active.add(layer);
    }
  }

  // Fallback compact XML/text format: <layer><index>10</index><foreground><producer>...
  if (active.size === 0) {
    const compactRegex = /<index>\s*(\d+)\s*<\/index>/gi;
    while ((match = compactRegex.exec(reply)) !== null) {
      const layer = Number(match[1]);
      if (Number.isInteger(layer) && layer > 0) active.add(layer);
    }
  }

  return active;
}

/**
 * Computes a minimal recovery AMCP command batch:
 *  - Layers already active on CasparCG remain untouched (no PLAY reload flash).
 *  - Missing layers receive `PLAY` + `MIXER` commands to restore the program scene.
 */
export function planReconciliationAmcp(
  desiredProgram: BridgeSceneTakeInput,
  actualActiveLayers: ReadonlySet<number>,
  previousLayerSources: ReadonlyMap<string, string>,
  defaultChannel = 1,
): ReconcilePlan {
  const ch = desiredProgram.output?.channel ?? defaultChannel;
  const effectiveSources = new Map<string, string>();

  // Only mark a layer as "already playing" if CasparCG confirms it is live
  for (const [key, src] of previousLayerSources.entries()) {
    const parts = key.split('-');
    if (parts.length !== 2) continue;
    const keyCh = Number(parts[0]);
    const keyLayer = Number(parts[1]);
    if (keyCh === ch && actualActiveLayers.has(keyLayer)) {
      effectiveSources.set(key, src);
    }
  }

  const missingLayers: number[] = [];
  for (const slot of desiredProgram.slots) {
    if (slot.enabled && !actualActiveLayers.has(slot.layer)) {
      missingLayers.push(slot.layer);
    }
  }

  const plan = planSceneTakeAmcp(
    { ...desiredProgram, playNewSources: true },
    effectiveSources,
    defaultChannel,
  );

  return {
    channel: plan.channel,
    missingLayers,
    commands: plan.commands,
    cgUpdateCommand: plan.cgUpdateCommand,
  };
}
