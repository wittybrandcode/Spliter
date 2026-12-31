import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { DEFAULT_LT_COLORS } from '../src/utils/nameplateRenderer';
import { SceneSnapshot } from '../src/types';
import {
  computeConnectionState,
  createSyncEnvelope,
  DEFAULT_RUNTIME_SYNC,
  getSameOriginSyncWsUrl,
  isValidEnvelope,
  normalizeSyncWebSocketUrl,
  parseOutputParams,
  shouldAcceptEnvelope,
  STANDBY_AFTER_MS,
  STALE_AFTER_MS,
} from '../src/sync/protocol';
import { CompositeOutputTransport, OutputTransport, SyncMessageHandler } from '../src/sync/transport';
import { useOutputFollowerStore } from '../src/sync/followerStore';
import {
  buildOutputUrl,
  pruneStaleWindows,
  useWindowManagerStore,
  WINDOW_PRUNE_MS,
  WINDOW_STALE_MS,
} from '../src/sync/windowManager';

function makeSnapshot(label: string): SceneSnapshot {
  return {
    layout: 'hero-side',
    heroSlotId: 1,
    offlineBehavior: 'hold',
    slots: [
      {
        id: 1,
        name: label,
        role: 'مقدم البرنامج',
        ndiSource: 'CAM-1',
        sourceType: 'ndi',
        sourceTag: 'host',
        imageUrl: '',
        enabled: true,
        audioMode: 'on',
        gain: 100,
        signalStatus: 'online',
        showLowerThird: true,
        showLive: true,
        liveText: 'مباشر',
        showLocation: true,
        locationText: 'الاستوديو',
      },
    ],
    geometry: {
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
    },
    nameplate: {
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
      channelBugText: '',
      bugCorner: 'top-left',
      bugOpacity: 92,
      showClock: false,
      clockFormat: '24h',
      clockCorner: 'top-right',
      showTicker: false,
      tickerText: '',
      tickerSpeed: 'normal',
      tickerBgColor: '#090d14',
      tickerLabel: '',
    },
  };
}

describe('sync protocol', () => {
  it('parses output target, mode, transport, bridge URL, and legacy layer=overlay accurately', () => {
    assert.deepEqual(parseOutputParams(''), {
      outputParam: null,
      outputMode: 'clean',
      overlayOnly: false,
      transportMode: 'auto',
      bridgeSyncUrl: null,
    });
    assert.deepEqual(parseOutputParams('?output=pgm'), {
      outputParam: 'pgm',
      outputMode: 'clean',
      overlayOnly: false,
      transportMode: 'auto',
      bridgeSyncUrl: null,
    });
    assert.deepEqual(parseOutputParams('?output=pgm&layer=overlay'), {
      outputParam: 'pgm',
      outputMode: 'overlay',
      overlayOnly: true,
      transportMode: 'auto',
      bridgeSyncUrl: null,
    });
    assert.deepEqual(parseOutputParams('?output=pgm&mode=overlay&transport=ws&bridge=ws://192.168.1.50:8080'), {
      outputParam: 'pgm',
      outputMode: 'overlay',
      overlayOnly: true,
      transportMode: 'ws',
      bridgeSyncUrl: 'ws://192.168.1.50:8080/sync',
    });
    assert.deepEqual(parseOutputParams('?output=pvw'), {
      outputParam: 'pvw',
      outputMode: 'monitor',
      overlayOnly: false,
      transportMode: 'auto',
      bridgeSyncUrl: null,
    });
    assert.deepEqual(parseOutputParams('?output=pvw&mode=clean&transport=bc&bridge=javascript:alert(1)'), {
      outputParam: 'pvw',
      outputMode: 'clean',
      overlayOnly: false,
      transportMode: 'bc',
      bridgeSyncUrl: null,
    });
    assert.deepEqual(parseOutputParams('?output=pvw&mode=monitor'), {
      outputParam: 'pvw',
      outputMode: 'monitor',
      overlayOnly: false,
      transportMode: 'auto',
      bridgeSyncUrl: null,
    });
  });

  it('normalizes ws/wss URLs and rejects unsafe schemes', () => {
    assert.equal(normalizeSyncWebSocketUrl('ws://localhost:8080'), 'ws://localhost:8080/sync');
    assert.equal(normalizeSyncWebSocketUrl('wss://studio.local:8443/sync'), 'wss://studio.local:8443/sync');
    assert.equal(normalizeSyncWebSocketUrl('ws://10.0.0.5:8080/relay/'), 'ws://10.0.0.5:8080/relay/sync');
    assert.equal(normalizeSyncWebSocketUrl('http://localhost:8080'), null);
    assert.equal(normalizeSyncWebSocketUrl('javascript:alert(1)'), null);
    assert.equal(normalizeSyncWebSocketUrl('not-a-url'), null);
    assert.equal(normalizeSyncWebSocketUrl(''), null);
  });

  it('derives same-origin WebSocket /sync URL automatically for http and https', () => {
    assert.equal(
      getSameOriginSyncWsUrl({ protocol: 'http:', host: 'localhost:3000' }),
      'ws://localhost:3000/sync',
    );
    assert.equal(
      getSameOriginSyncWsUrl({ protocol: 'https:', host: 'studio.example.run.app' }),
      'wss://studio.example.run.app/sync',
    );
    assert.equal(getSameOriginSyncWsUrl({ protocol: 'https:', host: '' }), null);
  });

  it('validates envelope shape and protocol version', () => {
    const valid = createSyncEnvelope({
      sessionId: 's1',
      sourceId: 'leader-1',
      channel: 'pvw',
      seq: 1,
      type: 'PVW_UPDATE',
      payload: { preview: makeSnapshot('Host') },
    });
    assert.equal(isValidEnvelope(valid), true);
    assert.equal(isValidEnvelope(null), false);
    assert.equal(isValidEnvelope({ ...valid, protocolVersion: 99 }), false);
    assert.equal(isValidEnvelope({ ...valid, seq: -1 }), false);
    assert.equal(isValidEnvelope({ ...valid, type: 'UNKNOWN' }), false);
  });

  it('rejects self-echo and out-of-order sequences while accepting new leader sessions', () => {
    const selfEnv = createSyncEnvelope({
      sessionId: 's1',
      sourceId: 'out-1',
      channel: 'control',
      seq: 1,
      type: 'SYNC_REQUEST',
      payload: {},
    });
    assert.deepEqual(shouldAcceptEnvelope(selfEnv, 'out-1', 's1', {}), {
      accept: false,
      resetSession: false,
      reason: 'self',
    });

    const staleEnv = createSyncEnvelope({
      sessionId: 's1',
      sourceId: 'leader-1',
      channel: 'pvw',
      seq: 4,
      type: 'PVW_UPDATE',
      payload: {},
    });
    assert.deepEqual(shouldAcceptEnvelope(staleEnv, 'out-1', 's1', { pvw: 5 }), {
      accept: false,
      resetSession: false,
      reason: 'out-of-order',
    });

    const dupEnv = { ...staleEnv, seq: 5 };
    assert.deepEqual(shouldAcceptEnvelope(dupEnv, 'out-1', 's1', { pvw: 5 }), {
      accept: false,
      resetSession: false,
      reason: 'out-of-order',
    });

    const restartedLeaderEnv = createSyncEnvelope({
      sessionId: 's2',
      sourceId: 'leader-2',
      channel: 'pgm',
      seq: 1,
      type: 'SYNC_SNAPSHOT',
      payload: {},
    });
    assert.deepEqual(shouldAcceptEnvelope(restartedLeaderEnv, 'out-1', 's1', { pgm: 42 }), {
      accept: true,
      resetSession: true,
    });
  });

  it('computes connection health thresholds cleanly', () => {
    assert.equal(computeConnectionState(null, 10_000, false), 'connecting');
    assert.equal(computeConnectionState(10_000, 10_000 + STALE_AFTER_MS - 1, true), 'synced');
    assert.equal(computeConnectionState(10_000, 10_000 + STALE_AFTER_MS, true), 'stale');
    assert.equal(computeConnectionState(10_000, 10_000 + STANDBY_AFTER_MS, true), 'standby');
  });

  it('accepts LEADER_CLAIM and LEADER_STATUS envelopes and bypasses follower sequence drops', () => {
    const claim = createSyncEnvelope({
      sessionId: 'ctrl-a',
      sourceId: 'ctrl-a',
      channel: 'control',
      seq: 1,
      type: 'LEADER_CLAIM',
      payload: { sourceId: 'ctrl-a', sessionId: 'ctrl-a' },
    });
    assert.equal(isValidEnvelope(claim), true);
    assert.equal(shouldAcceptEnvelope(claim, 'ctrl-b', 'ctrl-b', { control: 99 }).accept, true);

    const status = createSyncEnvelope({
      sessionId: 'relay',
      sourceId: 'relay-server',
      channel: 'control',
      seq: 1,
      type: 'LEADER_STATUS',
      payload: { activeLeaderSourceId: 'ctrl-a', activeLeaderSessionId: 'ctrl-a', updatedAt: 1000 },
    });
    assert.equal(isValidEnvelope(status), true);
    assert.equal(shouldAcceptEnvelope(status, 'ctrl-b', 'ctrl-b', { control: 99 }).accept, true);
  });
});

describe('OutputFollowerStore', () => {
  beforeEach(() => {
    useOutputFollowerStore.getState().reset();
  });

  it('hydrates SYNC_SNAPSHOT with skipTransition=true and isolates PVW from PGM', () => {
    const store = useOutputFollowerStore.getState();
    const pgmSnap = makeSnapshot('PGM-HOST');
    const pvwSnap = makeSnapshot('PVW-HOST');

    const snapEnv = createSyncEnvelope({
      sessionId: 's1',
      sourceId: 'leader-1',
      channel: 'pgm',
      seq: 1,
      type: 'SYNC_SNAPSHOT',
      payload: {
        program: pgmSnap,
        preview: pvwSnap,
        transitionStyle: 'snappy',
        namesTriggerId: 7,
        runtime: { ...DEFAULT_RUNTIME_SYNC, showGuides: true, selectedSlotId: 2 },
      },
    });

    assert.equal(store.applyEnvelope(snapEnv, 'out-1', 1000), true);
    let cur = useOutputFollowerStore.getState();
    assert.equal(cur.connectionState, 'synced');
    assert.equal(cur.skipTransition, true);
    assert.equal(cur.program?.slots[0].name, 'PGM-HOST');
    assert.equal(cur.preview?.slots[0].name, 'PVW-HOST');
    assert.equal(cur.runtime.showGuides, true);
    assert.equal(cur.runtime.selectedSlotId, 2);

    // PVW_UPDATE must update preview only without touching program
    const pvwUpdate = createSyncEnvelope({
      sessionId: 's1',
      sourceId: 'leader-1',
      channel: 'pvw',
      seq: 2,
      type: 'PVW_UPDATE',
      payload: { preview: makeSnapshot('PVW-EDITED') },
    });
    assert.equal(cur.applyEnvelope(pvwUpdate, 'out-1', 1200), true);
    cur = useOutputFollowerStore.getState();
    assert.equal(cur.preview?.slots[0].name, 'PVW-EDITED');
    assert.equal(cur.program?.slots[0].name, 'PGM-HOST');
    assert.equal(cur.skipTransition, false);

    // Out-of-order PVW update must be dropped
    const oldPvw = createSyncEnvelope({
      sessionId: 's1',
      sourceId: 'leader-1',
      channel: 'pvw',
      seq: 1,
      type: 'PVW_UPDATE',
      payload: { preview: makeSnapshot('OLD-STALE') },
    });
    assert.equal(cur.applyEnvelope(oldPvw, 'out-1', 1300), false);
    cur = useOutputFollowerStore.getState();
    assert.equal(cur.preview?.slots[0].name, 'PVW-EDITED');
    assert.equal(cur.droppedOutOfOrderCount, 1);

    // PGM_TRANSITION advances program and namesTriggerId
    const takeEnv = createSyncEnvelope({
      sessionId: 's1',
      sourceId: 'leader-1',
      channel: 'pgm',
      seq: 2,
      type: 'PGM_TRANSITION',
      payload: {
        program: makeSnapshot('PGM-LIVE-2'),
        transitionStyle: 'cut',
        namesTriggerId: 8,
        transitionStartedAt: 1500,
        transitionDurationMs: 0,
      },
    });
    assert.equal(cur.applyEnvelope(takeEnv, 'out-1', 1500), true);
    cur = useOutputFollowerStore.getState();
    assert.equal(cur.program?.slots[0].name, 'PGM-LIVE-2');
    assert.equal(cur.transitionStyle, 'cut');
    assert.equal(cur.namesTriggerId, 8);
  });

  it('keeps Last Known Good Frame across stale and standby transitions and syncs proxy frames independently', () => {
    const store = useOutputFollowerStore.getState();
    store.applyEnvelope(
      createSyncEnvelope({
        sessionId: 's1',
        sourceId: 'leader-1',
        channel: 'pgm',
        seq: 1,
        type: 'SYNC_SNAPSHOT',
        payload: {
          program: makeSnapshot('ON-AIR'),
          preview: makeSnapshot('NEXT'),
          transitionStyle: 'smooth',
          namesTriggerId: 1,
          runtime: DEFAULT_RUNTIME_SYNC,
        },
      }),
      'out-1',
      1000,
    );

    store.applyEnvelope(
      createSyncEnvelope({
        sessionId: 's1',
        sourceId: 'leader-1',
        channel: 'proxy',
        seq: 1,
        type: 'PROXY_FRAME',
        payload: { slotId: 1, dataUrl: 'data:image/jpeg;base64,ABC' },
      }),
      'out-1',
      1100,
    );
    assert.equal(useOutputFollowerStore.getState().proxyFrames[1], 'data:image/jpeg;base64,ABC');

    // Simulate heartbeat loss -> stale -> standby while retaining last good program frame
    useOutputFollowerStore.getState().evaluateHealth(1100 + STALE_AFTER_MS + 10);
    assert.equal(useOutputFollowerStore.getState().connectionState, 'stale');
    assert.equal(useOutputFollowerStore.getState().program?.slots[0].name, 'ON-AIR');

    useOutputFollowerStore.getState().evaluateHealth(1100 + STANDBY_AFTER_MS + 10);
    assert.equal(useOutputFollowerStore.getState().connectionState, 'standby');
    assert.equal(useOutputFollowerStore.getState().program?.slots[0].name, 'ON-AIR');

    // Clearing proxy frame removes only that slot
    useOutputFollowerStore.getState().applyEnvelope(
      createSyncEnvelope({
        sessionId: 's1',
        sourceId: 'leader-1',
        channel: 'proxy',
        seq: 2,
        type: 'PROXY_FRAME',
        payload: { slotId: 1, dataUrl: null },
      }),
      'out-1',
      1100 + STANDBY_AFTER_MS + 50,
    );
    assert.equal(useOutputFollowerStore.getState().proxyFrames[1], undefined);
    assert.equal(useOutputFollowerStore.getState().program?.slots[0].name, 'ON-AIR');
  });

  it('ignores follower presence heartbeats so peer followers never mask a missing leader', () => {
    const store = useOutputFollowerStore.getState();
    store.applyEnvelope(
      createSyncEnvelope({
        sessionId: 's1',
        sourceId: 'leader-1',
        channel: 'pgm',
        seq: 1,
        type: 'SYNC_SNAPSHOT',
        payload: {
          program: makeSnapshot('ON-AIR'),
          preview: makeSnapshot('NEXT'),
          transitionStyle: 'smooth',
          namesTriggerId: 1,
          runtime: DEFAULT_RUNTIME_SYNC,
        },
      }),
      'out-1',
      1000,
    );

    const applied = useOutputFollowerStore.getState().applyEnvelope(
      createSyncEnvelope({
        sessionId: 'out-2',
        sourceId: 'out-2',
        channel: 'control',
        seq: 1,
        type: 'HEARTBEAT',
        payload: { role: 'follower' },
      }),
      'out-1',
      1000 + STALE_AFTER_MS + 50,
    );
    assert.equal(applied, false);
    assert.equal(useOutputFollowerStore.getState().lastLeaderActivityAt, 1000);
  });

  it('preserves audioSourceLevels on RUNTIME_UPDATE for standalone output voice meters', () => {
    const store = useOutputFollowerStore.getState();
    store.applyEnvelope(
      createSyncEnvelope({
        sessionId: 's1',
        sourceId: 'leader-1',
        channel: 'runtime',
        seq: 1,
        type: 'RUNTIME_UPDATE',
        payload: {
          ...DEFAULT_RUNTIME_SYNC,
          audioSourceLevels: { 'PHONE-IN-01': 73 },
        },
      }),
      'out-1',
      1500,
    );
    assert.deepEqual(useOutputFollowerStore.getState().runtime.audioSourceLevels, {
      'PHONE-IN-01': 73,
    });
  });
});

describe('CompositeOutputTransport and WindowManager', () => {
  beforeEach(() => {
    useWindowManagerStore.getState().reset();
  });

  it('deduplicates identical envelopes delivered over both local and network transports', () => {
    const createMock = () => {
      let handler: SyncMessageHandler | null = null;
      const transport: OutputTransport = {
        send: () => {},
        subscribe: (h) => {
          handler = h;
          return () => {
            handler = null;
          };
        },
        close: () => {},
      };
      return {
        transport,
        emit: (env: ReturnType<typeof createSyncEnvelope>) => handler?.(env),
      };
    };

    const bc = createMock();
    const ws = createMock();
    const composite = new CompositeOutputTransport([bc.transport, ws.transport]);
    const received: number[] = [];
    composite.subscribe((env) => received.push(env.seq));

    const env = createSyncEnvelope({
      sessionId: 's1',
      sourceId: 'leader-1',
      channel: 'pgm',
      seq: 7,
      type: 'PGM_TRANSITION',
      payload: {},
    });
    bc.emit(env);
    ws.emit(env);
    assert.deepEqual(received, [7]);
    composite.close();
  });

  it('builds safe output URLs with transport and bridge relay parameters', () => {
    const localUrl = buildOutputUrl(
      { target: 'pgm', mode: 'clean' },
      { origin: 'http://localhost:3000', pathname: '/', transportMode: 'bc' },
    );
    assert.equal(localUrl, 'http://localhost:3000/?output=pgm&mode=clean&transport=bc');

    const wsUrl = buildOutputUrl(
      { target: 'pgm', mode: 'overlay' },
      {
        origin: 'http://localhost:3000',
        pathname: '/',
        transportMode: 'ws',
        bridgeUrl: 'ws://192.168.1.20:8080',
      },
    );
    assert.equal(
      wsUrl,
      'http://localhost:3000/?output=pgm&mode=overlay&transport=ws&bridge=ws%3A%2F%2F192.168.1.20%3A8080%2Fsync',
    );
  });

  it('tracks hello/bye/activity, prunes stale windows, and manages display profiles', () => {
    const wm = useWindowManagerStore.getState();
    wm.registerHello('out-1', 'pgm', 'clean', 'PGM Clean', 1000);
    wm.registerHello('out-2', 'pvw', 'monitor', 'PVW Monitor', 1000);
    assert.equal(useWindowManagerStore.getState().windows.length, 2);

    const afterStale = pruneStaleWindows(
      useWindowManagerStore.getState().windows,
      1000 + WINDOW_STALE_MS + 10,
    );
    assert.equal(afterStale[0].status, 'stale');

    useWindowManagerStore.getState().prune(1000 + WINDOW_PRUNE_MS + 10);
    assert.equal(useWindowManagerStore.getState().windows.length, 0);

    useWindowManagerStore.getState().registerHello('out-3', 'pgm', 'overlay', 'PGM Overlay', 2000);
    useWindowManagerStore.getState().registerBye('out-3');
    assert.equal(useWindowManagerStore.getState().windows.length, 0);

    useWindowManagerStore.getState().setPreferredTransport('ws');
    useWindowManagerStore.getState().setDraftAssignment('pgm-clean', 'screen-1');
    const saved = useWindowManagerStore.getState().saveDisplayProfile('استوديو A');
    assert.ok(saved);
    assert.equal(useWindowManagerStore.getState().displayProfiles.length, 1);
    assert.equal(useWindowManagerStore.getState().displayProfiles[0].assignments['pgm-clean'], 'screen-1');

    useWindowManagerStore.getState().deleteDisplayProfile(saved.id);
    assert.equal(useWindowManagerStore.getState().displayProfiles.length, 0);
  });
});
