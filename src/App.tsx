import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Captions,
  LayoutGrid,
  Radio,
  Settings,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { StageMonitor } from './components/StageMonitor';
import { DirectorBar } from './components/DirectorBar';
import { SourcesColumn } from './components/SourcesColumn';
import { ResizeHandle } from './components/ResizeHandle';
import { LayoutBuilderModal } from './components/LayoutBuilderModal';
import { LowerThirdStudioModal } from './components/LowerThirdStudioModal';
import { PreShowCheckModal } from './components/PreShowCheckModal';
import { FirstRunSetupModal } from './components/FirstRunSetupModal';
import { readFirstRunDismissed, shouldAutoOpenFirstRunSetup } from './domain/firstRunSetup';
import { LayoutBuilderIcon, LowerThirdStudioIcon } from './components/StudioIcons';
import { formatStudioClock } from './utils/studioClock';
import { StudioPanel } from './panels/StudioPanel';
import { LayoutsPanel } from './panels/LayoutsPanel';
import { NamesPanel } from './panels/NamesPanel';
import { OutputPanel } from './panels/OutputPanel';
import { SettingsPanel } from './panels/SettingsPanel';
import { useStudioStore } from './store/useStudioStore';
import { useAutoHero } from './hooks/useAutoHero';
import { layoutSupportsHero } from './utils/layoutEngine';
import { LEGACY_STORAGE_KEYS, readStorageWithMigration, STORAGE_KEYS } from './utils/appBrand';
import {
  createSyncEnvelope,
  createSyncId,
  HeartbeatPayload,
  OutputMode,
  OutputTarget,
  parseOutputParams,
  SyncRequestPayload,
  TransportMode,
  WindowLifecyclePayload,
} from './sync/protocol';
import { createOutputTransport } from './sync/transport';
import { useOutputFollowerStore } from './sync/followerStore';
import { MonitorPopoutBar } from './components/MonitorPopoutBar';
import { WelcomeScreen } from './components/WelcomeScreen';
import { DesktopUpdateModal } from './components/DesktopUpdateModal';
import { useDesktopUpdater } from './hooks/useDesktopUpdater';
import { useSafeDesktopClose } from './hooks/useSafeDesktopClose';
import {
  readPreferredLocale,
  readShowWelcomeOnStartup,
  shouldAutoBypassWelcome,
} from './domain/welcomeScreenModel';
import {
  type RecentProjectEntry,
  readRecentProjects,
  suggestProjectFilename,
} from './domain/projectFile';
import {
  type BridgeRuntimeStatus,
  getStudioPlatformBridge,
  isTauriDesktopRuntime,
} from './services/platformBridge';
import { getStageDimensions } from './utils/layoutEngine';
import { NameplateDisplayMode, NavTab } from './types';

const SIDE_TABS: { id: NavTab; title: string; Icon: typeof SlidersHorizontal }[] = [
  { id: 'studio', title: 'المصادر وتصحيح الضيف', Icon: SlidersHorizontal },
  { id: 'layouts', title: 'التخطيطات والـ Auto-Hero', Icon: LayoutGrid },
  { id: 'names', title: 'بطاقات الأسماء (Lower-Third)', Icon: Captions },
  { id: 'output', title: 'مخرج NDI والجسر', Icon: Radio },
  { id: 'settings', title: 'مقاس الشاشة وإعدادات النظام', Icon: Settings },
];

const PANEL_WIDTHS_KEY = STORAGE_KEYS.panelWidths;
const MIN_SOURCES_W = 300;
const MIN_SETTINGS_W = 332;
const MIN_MONITORS_W = 684;
// Two ResizeHandles sit between the 3 columns with w-[5px] -mx-[2px] => 1px net layout width each (2px total).
const SPLITTERS_NET_W = 2;

interface PanelLayoutState {
  layoutLocked: boolean;
  sources: number;
  settings: number;
}

/**
 * Exact 1/2 (Monitors) | 1/4 (Sources) | 1/4 (Settings) layout calculator.
 * Preserves the exact 50% / 25% / 25% ratio whenever the viewport accommodates all minimum icon-row widths,
 * and gracefully distributes remaining width down to MIN_SOURCES_W / MIN_SETTINGS_W on narrow viewports.
 */
function computeHalfQuarterWidths(viewportWidth?: number): {
  sources: number;
  settings: number;
} {
  const vw =
    typeof viewportWidth === 'number'
      ? viewportWidth
      : typeof window !== 'undefined'
        ? window.innerWidth
        : 1440;
  const usable = Math.max(MIN_MONITORS_W + MIN_SOURCES_W + MIN_SETTINGS_W, vw - SPLITTERS_NET_W);
  const idealSide = Math.floor(usable * 0.25);
  const maxSideTotal = Math.max(MIN_SOURCES_W + MIN_SETTINGS_W, usable - MIN_MONITORS_W);

  if (idealSide * 2 <= maxSideTotal) {
    return { sources: idealSide, settings: idealSide };
  }

  const half = Math.floor(maxSideTotal / 2);
  const sources = Math.max(MIN_SOURCES_W, half);
  const settings = Math.max(MIN_SETTINGS_W, maxSideTotal - sources);
  return { sources, settings };
}

function clampFreeWidths(
  sources: number,
  settings: number,
  viewportWidth: number,
): { sources: number; settings: number } {
  const availableForSides = Math.max(
    MIN_SOURCES_W + MIN_SETTINGS_W,
    viewportWidth - SPLITTERS_NET_W - MIN_MONITORS_W,
  );
  const clampedSettings = Math.max(
    MIN_SETTINGS_W,
    Math.min(Math.round(settings), availableForSides - MIN_SOURCES_W),
  );
  const clampedSources = Math.max(
    MIN_SOURCES_W,
    Math.min(Math.round(sources), availableForSides - clampedSettings),
  );
  return { sources: clampedSources, settings: clampedSettings };
}

function loadPanelLayout(): PanelLayoutState {
  const defaultWidths = computeHalfQuarterWidths();
  if (typeof window === 'undefined') {
    return { layoutLocked: true, ...defaultWidths };
  }
  try {
    const raw = readStorageWithMigration(PANEL_WIDTHS_KEY, LEGACY_STORAGE_KEYS.panelWidths);
    if (!raw) return { layoutLocked: true, ...defaultWidths };
    const parsed = JSON.parse(raw);
    const layoutLocked = typeof parsed?.layoutLocked === 'boolean' ? parsed.layoutLocked : true;
    if (layoutLocked) {
      return { layoutLocked: true, ...computeHalfQuarterWidths(window.innerWidth) };
    }
    const clamped = clampFreeWidths(
      typeof parsed?.sources === 'number' ? parsed.sources : defaultWidths.sources,
      typeof parsed?.settings === 'number' ? parsed.settings : defaultWidths.settings,
      window.innerWidth,
    );
    return { layoutLocked: false, ...clamped };
  } catch {
    return { layoutLocked: true, ...defaultWidths };
  }
}

function getOutputWindowTitle(target: OutputTarget, mode: OutputMode): string {
  if (target === 'pgm') {
    if (mode === 'overlay') return 'PGM Overlay — Broadcast Studio';
    if (mode === 'monitor') return 'PGM Monitor — Broadcast Studio';
    return 'PGM Clean — Broadcast Studio';
  }
  return mode === 'clean' ? 'PVW Clean — Broadcast Studio' : 'PVW Monitor — Broadcast Studio';
}

function CleanOutputScreen({
  target,
  mode,
  transportMode,
  bridgeSyncUrl,
}: {
  target: OutputTarget;
  mode: OutputMode;
  transportMode: TransportMode;
  bridgeSyncUrl: string | null;
}) {
  const program = useOutputFollowerStore((s) => s.program);
  const preview = useOutputFollowerStore((s) => s.preview);
  const transitionStyle = useOutputFollowerStore((s) => s.transitionStyle);
  const namesTriggerId = useOutputFollowerStore((s) => s.namesTriggerId);
  const skipTransition = useOutputFollowerStore((s) => s.skipTransition);
  const runtime = useOutputFollowerStore((s) => s.runtime);
  const proxyFrames = useOutputFollowerStore((s) => s.proxyFrames);
  const connectionState = useOutputFollowerStore((s) => s.connectionState);
  const sourceIdRef = useRef<string>(createSyncId(`out-${target}`));
  const seqRef = useRef<number>(0);

  useEffect(() => {
    const sourceId = sourceIdRef.current;
    const title = getOutputWindowTitle(target, mode);
    const prevTitle = document.title;
    document.title = title;
    document.body.classList.add('clean-output-body');
    useOutputFollowerStore.getState().reset();

    const nextSeq = () => {
      seqRef.current += 1;
      return seqRef.current;
    };

    let transportRef: ReturnType<typeof createOutputTransport> | null = null;

    const sendSyncRequest = (reason: SyncRequestPayload['reason']) => {
      transportRef?.send(
        createSyncEnvelope<SyncRequestPayload>({
          sessionId: sourceId,
          sourceId,
          channel: 'control',
          seq: nextSeq(),
          type: 'SYNC_REQUEST',
          payload: { target, mode, reason },
        }),
      );
    };

    const sendLifecycle = (type: 'WINDOW_HELLO' | 'WINDOW_BYE') => {
      transportRef?.send(
        createSyncEnvelope<WindowLifecyclePayload>({
          sessionId: sourceId,
          sourceId,
          channel: 'control',
          seq: nextSeq(),
          type,
          payload: { target, mode, title },
        }),
      );
    };

    const transport = createOutputTransport({
      mode: transportMode,
      bridgeUrl: bridgeSyncUrl,
      onWsStatus: (status) => {
        if (status === 'connected') {
          sendLifecycle('WINDOW_HELLO');
          sendSyncRequest('reconnect');
        }
      },
    });
    transportRef = transport;

    const unsubscribe = transport.subscribe((envelope) => {
      const store = useOutputFollowerStore.getState();
      const prevHealth = store.connectionState;
      const applied = store.applyEnvelope(envelope, sourceId);
      // If we recovered from stale/standby via heartbeat, request a full snapshot immediately
      if (
        applied &&
        envelope.type === 'HEARTBEAT' &&
        (prevHealth === 'stale' || prevHealth === 'standby' || prevHealth === 'connecting')
      ) {
        sendSyncRequest('reconnect');
      }
    });

    sendLifecycle('WINDOW_HELLO');
    sendSyncRequest('boot');

    // Retry handshake while waiting for Leader, send follower presence heartbeat, and evaluate health
    let tickCount = 0;
    const healthTimer = window.setInterval(() => {
      tickCount += 1;
      const store = useOutputFollowerStore.getState();
      store.evaluateHealth(Date.now());
      if (store.connectionState === 'connecting') {
        sendSyncRequest('boot');
      }
      if (tickCount % 2 === 0) {
        transport.send(
          createSyncEnvelope<HeartbeatPayload>({
            sessionId: sourceId,
            sourceId,
            channel: 'control',
            seq: nextSeq(),
            type: 'HEARTBEAT',
            payload: { role: 'follower', target, mode, title },
          }),
        );
      }
    }, 1000);

    const onBeforeUnload = () => sendLifecycle('WINDOW_BYE');
    window.addEventListener('beforeunload', onBeforeUnload);

    const sanitizeCgText = (value: unknown, maxLen = 80): string | undefined => {
      if (typeof value !== 'string') return undefined;
      // Strip ASCII control characters and clamp length strictly
      const cleaned = value.replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, maxLen);
      return cleaned.length > 0 ? cleaned : undefined;
    };

    // Native CasparCG HTML Producer lifecycle hooks (in-memory only — zero localStorage writes)
    const w = window as unknown as Record<string, unknown>;
    w.update = (raw: string) => {
      try {
        const data = typeof raw === 'string' ? JSON.parse(raw) : raw;
        if (data && typeof data === 'object' && !Array.isArray(data)) {
          const store = useOutputFollowerStore.getState();
          if (typeof data.showAllNames === 'boolean') {
            store.setShowAllNamesLocal(data.showAllNames);
          }
          if (Array.isArray(data.visibleNames)) {
            const isValidDisplayMode = (val: unknown): val is NameplateDisplayMode =>
              val === 'both' ||
              val === 'badge-only' ||
              val === 'identity-only' ||
              val === 'voice-statement';
            const visibleMap = new Map<
              number,
              {
                name?: string;
                role?: string;
                displayMode?: NameplateDisplayMode;
                showLowerThird?: boolean;
                showLive?: boolean;
                liveText?: string;
                showLocation?: boolean;
                locationText?: string;
                audioOnlySource?: string;
              }
            >();
            data.visibleNames.slice(0, 32).forEach((item: unknown) => {
              if (!item || typeof item !== 'object') return;
              const rec = item as {
                id?: unknown;
                name?: unknown;
                role?: unknown;
                displayMode?: unknown;
                showLowerThird?: unknown;
                showLive?: unknown;
                liveText?: unknown;
                showLocation?: unknown;
                locationText?: unknown;
                audioOnlySource?: unknown;
              };
              if (
                typeof rec.id === 'number' &&
                Number.isInteger(rec.id) &&
                rec.id > 0 &&
                rec.id <= 1000
              ) {
                visibleMap.set(rec.id, {
                  name: sanitizeCgText(rec.name, 64),
                  role: sanitizeCgText(rec.role, 64),
                  displayMode: isValidDisplayMode(rec.displayMode) ? rec.displayMode : undefined,
                  showLowerThird: typeof rec.showLowerThird === 'boolean' ? rec.showLowerThird : true,
                  showLive: typeof rec.showLive === 'boolean' ? rec.showLive : undefined,
                  liveText: sanitizeCgText(rec.liveText, 32),
                  showLocation: typeof rec.showLocation === 'boolean' ? rec.showLocation : undefined,
                  locationText: sanitizeCgText(rec.locationText, 48),
                  audioOnlySource: sanitizeCgText(rec.audioOnlySource, 64),
                });
              }
            });
            store.patchSnapshotLocal('pgm', (prevSnap) => ({
              ...prevSnap,
              slots: prevSnap.slots.map((slot) => {
                const incoming = visibleMap.get(slot.id);
                if (!incoming) {
                  return { ...slot, showLowerThird: false, showLive: false, showLocation: false };
                }
                return {
                  ...slot,
                  showLowerThird: incoming.showLowerThird ?? true,
                  ...(incoming.displayMode ? { displayMode: incoming.displayMode } : {}),
                  ...(incoming.name ? { name: incoming.name } : {}),
                  ...(incoming.role ? { role: incoming.role } : {}),
                  ...(typeof incoming.showLive === 'boolean' ? { showLive: incoming.showLive } : {}),
                  ...(incoming.liveText ? { liveText: incoming.liveText } : {}),
                  ...(typeof incoming.showLocation === 'boolean'
                    ? { showLocation: incoming.showLocation }
                    : {}),
                  ...(incoming.locationText !== undefined
                    ? { locationText: incoming.locationText }
                    : {}),
                  ...(incoming.audioOnlySource !== undefined
                    ? { audioOnlySource: incoming.audioOnlySource }
                    : {}),
                };
              }),
            }));
          }
          store.bumpNamesTriggerLocal();
        }
      } catch {
        // Ignore malformed CG payloads safely
      }
    };
    w.play = () => {
      const store = useOutputFollowerStore.getState();
      store.setShowAllNamesLocal(true);
      store.bumpNamesTriggerLocal();
    };
    w.stop = () => {
      useOutputFollowerStore.getState().setShowAllNamesLocal(false);
    };
    w.next = () => {
      useOutputFollowerStore.getState().bumpNamesTriggerLocal();
    };

    return () => {
      window.clearInterval(healthTimer);
      window.removeEventListener('beforeunload', onBeforeUnload);
      sendLifecycle('WINDOW_BYE');
      unsubscribe();
      transport.close();
      document.title = prevTitle;
      document.body.classList.remove('clean-output-body');
    };
  }, [bridgeSyncUrl, mode, target, transportMode]);

  const snapshot = target === 'pvw' ? preview : program;
  const isOverlay = mode === 'overlay';
  const isMonitor = mode === 'monitor';

  const runtimeState = useMemo(
    () => ({
      useProxyFeeds: runtime.useProxyFeeds,
      proxyFrames,
      frozenSlots: runtime.frozenSlots,
      staleSlots: runtime.staleSlots,
      audioLevels: runtime.audioLevels,
      audioSourceLevels: runtime.audioSourceLevels,
    }),
    [proxyFrames, runtime],
  );

  if (!snapshot) {
    if (isOverlay) {
      return <div className="fixed inset-0 bg-transparent pointer-events-none" />;
    }
    return (
      <div
        dir="rtl"
        className="fixed inset-0 w-screen h-screen bg-[#07090d] flex flex-col items-center justify-center gap-3 text-slate-300 select-none"
      >
        <Radio className="w-10 h-10 text-slate-500 animate-pulse" strokeWidth={1.6} />
        <div className="text-base font-bold">
          {target === 'pvw' ? 'معاينة مستقلة (PVW)' : 'مخرج البث المستقل (PGM)'}
        </div>
        <div className="text-xs text-slate-500">
          بانتظار إشارة نافذة التحكم الرئيسية...
        </div>
      </div>
    );
  }

  return (
    <div
      className={`fixed inset-0 w-screen h-screen overflow-hidden flex items-center justify-center ${
        isOverlay ? 'bg-transparent' : 'bg-[#07090d]'
      }`}
    >
      <StageMonitor
        snapshot={snapshot}
        transitionStyle={transitionStyle}
        showGuides={isMonitor ? runtime.showGuides : false}
        cleanOutput={!isMonitor}
        overlayOnly={isOverlay}
        monitorMode={isMonitor}
        skipTransition={skipTransition}
        runtimeState={runtimeState}
        tallyType={isMonitor ? target : undefined}
        selectedSlotId={isMonitor ? runtime.selectedSlotId : null}
        namesTriggerId={namesTriggerId}
      />
      {isMonitor && (connectionState === 'stale' || connectionState === 'standby') && (
        <div
          dir="rtl"
          role="status"
          className="fixed top-3 left-3 z-50 px-3 py-1.5 bg-[#0b0f17]/90 border border-[#f59e0b]/60 text-[#fbbf24] text-xs font-bold shadow-xl pointer-events-none"
        >
          {connectionState === 'standby'
            ? 'وضع الاستعداد — تم الاحتفاظ بآخر إطار سليم'
            : 'تأخر المزامنة مع نافذة التحكم...'}
        </div>
      )}
    </div>
  );
}

export default function App() {
  const { outputParam, outputMode, transportMode, bridgeSyncUrl } = useMemo(() => {
    if (typeof window === 'undefined') {
      return {
        outputParam: null,
        outputMode: 'clean' as OutputMode,
        transportMode: 'auto' as TransportMode,
        bridgeSyncUrl: null as string | null,
      };
    }
    return parseOutputParams(window.location.search);
  }, []);

  if (outputParam) {
    return (
      <CleanOutputScreen
        target={outputParam}
        mode={outputMode}
        transportMode={transportMode}
        bridgeSyncUrl={bridgeSyncUrl}
      />
    );
  }

  return <StudioWorkspace />;
}

function StudioWorkspace() {
  const [builderOpen, setBuilderOpen] = useState(false);
  const [ltStudioOpen, setLtStudioOpen] = useState(false);
  const [preShowOpen, setPreShowOpen] = useState(false);
  const [firstRunOpen, setFirstRunOpen] = useState(false);
  const firstRunCheckedRef = useRef(false);
  const [showStudioClock, setShowStudioClock] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    try {
      return localStorage.getItem('spliter-show-studio-clock') === '1';
    } catch {
      return false;
    }
  });
  const [clockText, setClockText] = useState<string>(() => formatStudioClock(new Date(), '24h', false));
  const [welcomeOpen, setWelcomeOpen] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    if (shouldAutoBypassWelcome(window.location.search)) return false;
    return readShowWelcomeOnStartup();
  });
  const [welcomeSkipBoot, setWelcomeSkipBoot] = useState(false);
  const updater = useDesktopUpdater({ enableStartupCheck: true });

  const {
    program,
    preview,
    transitionStyle,
    namesTriggerId,
    viewMode,
    showGuides,
    setShowGuides,
    activeTab,
    setActiveTab,
    selectedSlotId,
    setSelectedSlotId,
    setHeroSlot,
    take,
    resetPreview,
    undo,
    redo,
    presets,
    loadPreset,
    cleanOutputModal,
    setCleanOutputModal,
    autoHero,
    toggleAutoHeroLock,
    rundown,
    output,
    projectName,
    exportProjectJson,
    importProjectJson,
    updateOutput,
    connectBridge,
    onAirLocked,
    bridgeStatus,
    casparConnected,
  } = useStudioStore();
  const [recentProjects, setRecentProjects] = useState<RecentProjectEntry[]>(() =>
    readRecentProjects(),
  );
  const [currentProjectPath, setCurrentProjectPath] = useState<string | null>(null);
  const [projectActionNotice, setProjectActionNotice] = useState<string | null>(null);
  const [managedBridgeStatus, setManagedBridgeStatus] = useState<BridgeRuntimeStatus | null>(null);
  const [modalOverlayOnly, setModalOverlayOnly] = useState(false);
  const [panelLayout, setPanelLayout] = useState<PanelLayoutState>(loadPanelLayout);
  const safeCloseConfig = useMemo(
    () => ({
      hasPendingSaves: () => false,
      flushPendingSaves: async () => {
        try {
          localStorage.setItem(PANEL_WIDTHS_KEY, JSON.stringify(panelLayout));
        } catch {
          // Ignore storage error during close
        }
      },
    }),
    [panelLayout],
  );
  useSafeDesktopClose(safeCloseConfig);

  const stageDims = getStageDimensions(preview.geometry);
  const welcomeSession = useMemo(
    () => ({
      layoutName:
        preview.layout === 'custom' && preview.activeCustomLayout
          ? preview.activeCustomLayout.name
          : preview.layout.toUpperCase(),
      activeSources: preview.slots.filter((s) => s.enabled).length,
      totalSources: preview.slots.length,
      rundownCues: rundown.length,
      outputResolution: `${stageDims.width}×${stageDims.height}`,
      fps: output.fps,
      casparChannel: output.casparChannel,
      ndiBridgeConfigured: Boolean(output.bridgeUrl),
    }),
    [output.bridgeUrl, output.casparChannel, output.fps, preview.activeCustomLayout, preview.layout, preview.slots, rundown.length, stageDims.height, stageDims.width],
  );

  const handleOpenUpdates = () => {
    void updater.checkForUpdates({ silent: false, openModalIfFound: true });
  };

  const handleOpenWelcome = () => {
    setWelcomeSkipBoot(true);
    setWelcomeOpen(true);
  };

  const showProjectNotice = (msg: string) => {
    setProjectActionNotice(msg);
  };

  const handleSaveProject = async () => {
    try {
      const bridge = getStudioPlatformBridge();
      const contents = exportProjectJson(projectName);
      const res = await bridge.saveProjectFile({
        suggestedName: suggestProjectFilename(projectName),
        contents,
        path: currentProjectPath,
      });
      if (res.cancelled) return;
      if (res.path) setCurrentProjectPath(res.path);
      setRecentProjects(readRecentProjects());
      showProjectNotice(`تم حفظ المشروع بنجاح: ${res.path ?? projectName}`);
    } catch (err) {
      showProjectNotice(
        `تعذّر حفظ المشروع: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  };

  const handleOpenProject = async (path?: string) => {
    try {
      const bridge = getStudioPlatformBridge();
      const res = await bridge.openProjectFile(path);
      if (res.cancelled || !res.contents) return;
      const imported = importProjectJson(res.contents, res.path ?? undefined);
      if (!imported.ok) {
        showProjectNotice(imported.error ?? 'تعذّر قراءة ملف المشروع.');
        return;
      }
      setCurrentProjectPath(res.path ?? null);
      setRecentProjects(readRecentProjects());
      setWelcomeOpen(false);
      showProjectNotice(`تم فتح المشروع: ${imported.projectName ?? projectName}`);
    } catch (err) {
      showProjectNotice(
        `تعذّر فتح المشروع: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  };

  const saveProjectRef = useRef(handleSaveProject);
  const openProjectRef = useRef(handleOpenProject);
  saveProjectRef.current = handleSaveProject;
  openProjectRef.current = handleOpenProject;

  const handleExportDiagnostics = async () => {
    try {
      const bridge = getStudioPlatformBridge();
      const extraJson = JSON.stringify({
        projectName,
        onAirLocked,
        bridgeStatus,
        activeSources: preview.slots.filter((s) => s.enabled).length,
        totalSources: preview.slots.length,
        outputResolution: `${stageDims.width}x${stageDims.height}`,
        fps: output.fps,
        casparChannel: output.casparChannel,
      });
      const res = await bridge.exportDiagnosticsBundle(extraJson);
      if (res.cancelled) return;
      showProjectNotice(`تم تصدير حزمة التشخيص: ${res.path ?? 'diagnostics.json'}`);
    } catch (err) {
      showProjectNotice(
        `تعذّر تصدير التشخيص: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  };

  const handleRestartManagedBridge = async () => {
    try {
      const status = await getStudioPlatformBridge().restartBridge();
      if (status) {
        setManagedBridgeStatus(status);
        if (status.running && status.bridgeUrl) {
          updateOutput({
            bridgeUrl: status.bridgeUrl,
            bridgeToken: status.bridgeToken,
            casparChannel: status.casparChannel,
          });
          connectBridge();
        }
        showProjectNotice(
          status.running ? 'تمت إعادة تشغيل الجسر المدمج بنجاح.' : 'توقف الجسر المدمج.',
        );
      }
    } catch (err) {
      showProjectNotice(
        `تعذّر إعادة تشغيل الجسر: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  };

  // Auto-discover and connect the managed Tauri v2 bridge when running as Windows desktop .exe
  useEffect(() => {
    if (!isTauriDesktopRuntime()) return;
    let cancelled = false;
    const syncManagedBridge = async () => {
      try {
        const status = await getStudioPlatformBridge().getBridgeStatus();
        if (cancelled || !status) return;
        setManagedBridgeStatus(status);
        if (status.running && status.bridgeUrl) {
          const store = useStudioStore.getState();
          if (
            store.output.bridgeUrl !== status.bridgeUrl ||
            store.output.bridgeToken !== status.bridgeToken
          ) {
            store.updateOutput({
              bridgeUrl: status.bridgeUrl,
              bridgeToken: status.bridgeToken,
              casparChannel: status.casparChannel,
            });
          }
          if (store.bridgeStatus === 'disconnected') {
            window.setTimeout(() => {
              if (!cancelled) useStudioStore.getState().connectBridge();
            }, 350);
          }
        }
      } catch {
        // Ignore bridge discovery failures outside desktop runtime
      }
    };
    void syncManagedBridge();
    const timer = window.setInterval(() => void syncManagedBridge(), 8000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  // Auto-open First-Run CasparCG Setup once on unconfigured Windows desktop launches
  useEffect(() => {
    if (firstRunCheckedRef.current) return;
    if (
      shouldAutoOpenFirstRunSetup({
        isDesktop: isTauriDesktopRuntime(),
        dismissed: readFirstRunDismissed(),
        welcomeOpen,
        casparConnected,
      })
    ) {
      firstRunCheckedRef.current = true;
      setFirstRunOpen(true);
    }
  }, [casparConnected, welcomeOpen]);

  const handleInstallUpdate = () => {
    void updater.installAvailableUpdate({
      beforeInstall: async () => {
        // Persist active studio layout & panel widths before silent upgrade restart
        try {
          localStorage.setItem(PANEL_WIDTHS_KEY, JSON.stringify(panelLayout));
        } catch (err) {
          throw new Error(
            `snapshot backup failed: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      },
    });
  };

  useEffect(() => {
    try {
      localStorage.setItem(PANEL_WIDTHS_KEY, JSON.stringify(panelLayout));
    } catch {
      // Ignore quota errors
    }
  }, [panelLayout]);

  useEffect(() => {
    if (!showStudioClock) return;
    setClockText(formatStudioClock(new Date(), '24h', false));
    const timer = window.setInterval(() => {
      setClockText(formatStudioClock(new Date(), '24h', false));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [showStudioClock]);

  const toggleStudioClock = () => {
    setShowStudioClock((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('spliter-show-studio-clock', next ? '1' : '0');
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  };

  // Keep exact 1/2 · 1/4 · 1/4 locked on window resize, or clamp free widths to protect icon rows
  useEffect(() => {
    const syncToViewport = () => {
      const vw = window.innerWidth;
      setPanelLayout((prev) => {
        if (prev.layoutLocked) {
          const exact = computeHalfQuarterWidths(vw);
          if (exact.sources === prev.sources && exact.settings === prev.settings) return prev;
          return { ...prev, ...exact };
        }
        const clamped = clampFreeWidths(prev.sources, prev.settings, vw);
        if (clamped.sources === prev.sources && clamped.settings === prev.settings) return prev;
        return { ...prev, ...clamped };
      });
    };
    syncToViewport();
    window.addEventListener('resize', syncToViewport);
    return () => window.removeEventListener('resize', syncToViewport);
  }, []);

  const toggleHalfQuarterLock = () => {
    setPanelLayout((prev) => {
      if (prev.layoutLocked) {
        // Unlock free splitter dragging from exact current widths with zero jump
        return { ...prev, layoutLocked: false };
      }
      // Lock back onto exact 1/2 · 1/4 · 1/4 proportions
      return { layoutLocked: true, ...computeHalfQuarterWidths(window.innerWidth) };
    });
  };

  const handleResizeSources = (deltaX: number) => {
    // Only active when free resize is unlocked; keeps Settings width fixed and protects MIN_MONITORS_W
    setPanelLayout((prev) => {
      if (prev.layoutLocked) return prev;
      const vw = window.innerWidth;
      const maxAllowed = Math.max(
        MIN_SOURCES_W,
        vw - SPLITTERS_NET_W - MIN_MONITORS_W - prev.settings,
      );
      const next = Math.max(MIN_SOURCES_W, Math.min(maxAllowed, prev.sources - deltaX));
      return next === prev.sources ? prev : { ...prev, sources: next };
    });
  };

  const handleResizeSettings = (deltaX: number) => {
    // Only active when free resize is unlocked; trades width strictly between Sources and Settings so Monitors stays anchored
    setPanelLayout((prev) => {
      if (prev.layoutLocked) return prev;
      const minDelta = MIN_SOURCES_W - prev.sources;
      const maxDelta = prev.settings - MIN_SETTINGS_W;
      const applied = Math.max(minDelta, Math.min(maxDelta, deltaX));
      if (applied === 0) return prev;
      return {
        ...prev,
        sources: prev.sources + applied,
        settings: prev.settings - applied,
      };
    });
  };

  const resetLeftSplitter = () => {
    setPanelLayout((prev) => {
      if (prev.layoutLocked) return prev;
      const exact = computeHalfQuarterWidths(window.innerWidth);
      const clamped = clampFreeWidths(exact.sources, prev.settings, window.innerWidth);
      return { ...prev, ...clamped };
    });
  };

  const resetRightSplitter = () => {
    setPanelLayout((prev) => {
      if (prev.layoutLocked) return prev;
      const sideTotal = prev.sources + prev.settings;
      const half = Math.floor(sideTotal / 2);
      const sources = Math.max(MIN_SOURCES_W, half);
      const settings = Math.max(MIN_SETTINGS_W, sideTotal - sources);
      return { ...prev, sources, settings };
    });
  };

  useAutoHero();

  // Keyboard shortcuts for live studio operation
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isEditing =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if (e.key === 'Escape' && cleanOutputModal) {
        setCleanOutputModal(false);
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void saveProjectRef.current();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'o') {
        e.preventDefault();
        void openProjectRef.current();
        return;
      }

      if (isEditing) return;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        redo();
        return;
      }

      if (e.code === 'Space') {
        e.preventDefault();
        take();
      } else if (e.key.toLowerCase() === 'g') {
        setShowGuides(!showGuides);
      } else if (e.key.toLowerCase() === 'r') {
        resetPreview();
      } else if (e.key.toLowerCase() === 'l' && autoHero.enabled) {
        toggleAutoHeroLock();
      } else if (/^[1-9]$/.test(e.key)) {
        const idx = Number(e.key) - 1;
        if (e.altKey) {
          e.preventDefault();
          const preset = presets[idx];
          if (preset) loadPreset(preset.id);
          return;
        }
        if (!layoutSupportsHero(preview.layout)) return;
        const slot = preview.slots[idx];
        if (slot && slot.enabled) {
          setHeroSlot(slot.id);
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    autoHero.enabled,
    cleanOutputModal,
    loadPreset,
    presets,
    preview.layout,
    preview.slots,
    redo,
    resetPreview,
    setCleanOutputModal,
    setHeroSlot,
    setShowGuides,
    showGuides,
    take,
    toggleAutoHeroLock,
    undo,
  ]);

  return (
    <div className="flex flex-col h-screen w-screen overflow-hidden bg-[#0b0d10] text-[#eef1f5]">
      <div className="flex flex-1 min-h-0 overflow-x-auto overflow-y-hidden bg-[#090b0f]">
        {/* Column 1: Stacked Monitors (PGM top -> Quick Actions middle -> PREVIEW bottom) */}
        <main
          style={{ minWidth: MIN_MONITORS_W }}
          className="flex-1 min-h-0 flex flex-col gap-[5px] p-[5px] overflow-hidden"
        >
          {viewMode === 'dual' && (
            <>
              <div className="flex-1 min-h-0 w-full flex flex-col">
                <MonitorPopoutBar target="pgm" />
                <div className="flex-1 min-h-0 w-full flex">
                  <StageMonitor
                    snapshot={program}
                    transitionStyle={transitionStyle}
                    showGuides={false}
                    namesTriggerId={namesTriggerId}
                    tallyType="pgm"
                  />
                </div>
              </div>

              <DirectorBar />

              <div className="flex-1 min-h-0 w-full flex flex-col">
                <MonitorPopoutBar target="pvw" />
                <div className="flex-1 min-h-0 w-full flex">
                  <StageMonitor
                    snapshot={preview}
                    transitionStyle={transitionStyle}
                    showGuides={showGuides}
                    tallyType="pvw"
                    interactive
                    selectedSlotId={selectedSlotId}
                    onSelectSlot={(id) => setSelectedSlotId(id)}
                    onDoubleClickSlot={(id) => setHeroSlot(id)}
                  />
                </div>
              </div>
            </>
          )}

          {viewMode === 'preview' && (
            <>
              <div className="flex-1 min-h-0 w-full flex flex-col">
                <MonitorPopoutBar target="pvw" />
                <div className="flex-1 min-h-0 w-full flex">
                  <StageMonitor
                    snapshot={preview}
                    transitionStyle={transitionStyle}
                    showGuides={showGuides}
                    tallyType="pvw"
                    interactive
                    selectedSlotId={selectedSlotId}
                    onSelectSlot={(id) => setSelectedSlotId(id)}
                    onDoubleClickSlot={(id) => setHeroSlot(id)}
                  />
                </div>
              </div>
              <DirectorBar />
            </>
          )}

          {viewMode === 'program' && (
            <>
              <div className="flex-1 min-h-0 w-full flex flex-col">
                <MonitorPopoutBar target="pgm" />
                <div className="flex-1 min-h-0 w-full flex">
                  <StageMonitor
                    snapshot={program}
                    transitionStyle={transitionStyle}
                    showGuides={showGuides}
                    namesTriggerId={namesTriggerId}
                    tallyType="pgm"
                  />
                </div>
              </div>
              <DirectorBar />
            </>
          )}
        </main>

        {/* Splitter: Monitors | Sources */}
        <ResizeHandle
          label="Resize Monitors / Sources split"
          disabled={panelLayout.layoutLocked}
          onResize={handleResizeSources}
          onReset={resetLeftSplitter}
        />

        {/* Column 2: Vertical Sources Dock */}
        <SourcesColumn
          width={panelLayout.sources}
          isHalfQuarterLocked={panelLayout.layoutLocked}
          onToggleHalfQuarterLock={toggleHalfQuarterLock}
        />

        {/* Splitter: Sources | Settings */}
        <ResizeHandle
          label="Resize Sources / Settings split"
          disabled={panelLayout.layoutLocked}
          onResize={handleResizeSettings}
          onReset={resetRightSplitter}
        />

        {/* Column 3: Settings / Inspector Console with fixed right-aligned square Mode Icons */}
        <aside
          style={{ width: panelLayout.settings }}
          className="shrink-0 bg-[#0e1116] flex flex-col min-h-0 min-w-0 overflow-hidden"
        >
          <div className="p-1.5 border-b border-[#1c212c] flex items-center justify-end gap-1.5 shrink-0">
            {SIDE_TABS.map(({ id, title, Icon }) => {
              const isActive = activeTab === id;
              return (
                <div key={id} className="contents">
                  <button
                    onClick={() => setActiveTab(id)}
                    title={title}
                    aria-label={title}
                    className={`w-10 h-10 shrink-0 flex items-center justify-center transition-colors cursor-pointer ${
                      isActive ? 'tc-key-blue' : 'tc-key-off'
                    }`}
                  >
                    <Icon size={21} strokeWidth={2.2} />
                  </button>
                  {id === 'layouts' && (
                    <button
                      onClick={() => setBuilderOpen(true)}
                      title="مولّد التخطيطات المخصّصة (Custom Layout Builder)"
                      aria-label="مولّد التخطيطات المخصّصة"
                      className={`w-10 h-10 shrink-0 flex items-center justify-center transition-colors cursor-pointer ${
                        builderOpen ? 'tc-key-blue' : 'tc-key-off'
                      }`}
                    >
                      <LayoutBuilderIcon size={22} />
                    </button>
                  )}
                  {id === 'names' && (
                    <button
                      onClick={() => setLtStudioOpen(true)}
                      title="استوديو إدارة Lower-Third والرسوميات (Lower-Third Studio)"
                      aria-label="استوديو إدارة Lower-Third"
                      className={`w-10 h-10 shrink-0 flex items-center justify-center transition-colors cursor-pointer ${
                        ltStudioOpen ? 'tc-key-blue' : 'tc-key-off'
                      }`}
                    >
                      <LowerThirdStudioIcon size={22} />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
          <div className="flex-1 overflow-y-auto p-2.5 custom-scroll">
            {activeTab === 'studio' && <StudioPanel />}
            {activeTab === 'layouts' && <LayoutsPanel />}
            {activeTab === 'names' && <NamesPanel />}
            {activeTab === 'output' && <OutputPanel />}
            {activeTab === 'settings' && (
              <SettingsPanel
                onOpenUpdates={handleOpenUpdates}
                onOpenWelcome={handleOpenWelcome}
                onSaveProject={() => void handleSaveProject()}
                onOpenProject={() => void handleOpenProject()}
                onExportDiagnostics={() => void handleExportDiagnostics()}
                onOpenPreShowCheck={() => setPreShowOpen(true)}
                onOpenFirstRunSetup={() => setFirstRunOpen(true)}
                showStudioClock={showStudioClock}
                onToggleStudioClock={toggleStudioClock}
                projectActionNotice={projectActionNotice}
                managedBridgeStatus={managedBridgeStatus}
                onRestartManagedBridge={() => void handleRestartManagedBridge()}
              />
            )}
          </div>
        </aside>
      </div>

      {showStudioClock && (
        <div
          dir="ltr"
          data-testid="studio-clock-overlay"
          className="fixed bottom-2 left-2 z-30 px-2 py-0.5 bg-[#090b0f]/90 border border-[#263042] text-[12px] font-mono font-bold tabular-nums text-[#e2e8f0] pointer-events-none select-none"
        >
          {clockText}
        </div>
      )}

      <LayoutBuilderModal
        open={builderOpen}
        initialTemplate={null}
        onClose={() => setBuilderOpen(false)}
      />

      <LowerThirdStudioModal
        open={ltStudioOpen}
        onClose={() => setLtStudioOpen(false)}
      />

      <PreShowCheckModal
        open={preShowOpen}
        onClose={() => setPreShowOpen(false)}
      />

      <FirstRunSetupModal
        open={firstRunOpen}
        onClose={() => setFirstRunOpen(false)}
        managedBridgeStatus={managedBridgeStatus}
        onBridgeStatusUpdated={(status) => setManagedBridgeStatus(status)}
      />

      {welcomeOpen && (
        <WelcomeScreen
          session={welcomeSession}
          skipBoot={welcomeSkipBoot}
          updateAvailableVersion={updater.availableUpdate?.version ?? null}
          recentProjects={recentProjects}
          onOpenProject={(path) => void handleOpenProject(path)}
          onEnterStudio={(tab) => {
            if (tab) setActiveTab(tab);
            setWelcomeOpen(false);
          }}
          onOpenUpdates={handleOpenUpdates}
        />
      )}

      <DesktopUpdateModal
        snapshot={updater}
        locale={readPreferredLocale()}
        onClose={() => updater.setModalOpen(false)}
        onCheckNow={handleOpenUpdates}
        onInstall={handleInstallUpdate}
        onCancelDownload={() => void updater.cancelDownload()}
        onSkipVersion={updater.skipAvailableVersion}
        onToggleAutoCheck={updater.setAutoCheckEnabled}
        onRelaunch={() => void updater.relaunchNow()}
      />

      {/* In-app Frameless Clean Output Preview Overlay (no window.open) */}
      {cleanOutputModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center"
          style={{
            background: modalOverlayOnly
              ? 'repeating-conic-gradient(#1a1e26 0% 25%, #12151b 0% 50%) 50% / 36px 36px'
              : '#000000',
          }}
        >
          <StageMonitor
            snapshot={program}
            transitionStyle={transitionStyle}
            showGuides={false}
            cleanOutput
            overlayOnly={modalOverlayOnly}
            namesTriggerId={namesTriggerId}
          />
          <div className="fixed top-4 right-4 flex items-center gap-2">
            <button
              onClick={() => setModalOverlayOnly(!modalOverlayOnly)}
              className={`h-10 px-4 text-[13px] font-semibold backdrop-blur-md cursor-pointer transition-colors ${
                modalOverlayOnly ? 'tc-key-blue' : 'tc-key-off'
              }`}
            >
              {modalOverlayOnly ? 'Overlay Only (Alpha)' : 'Full Program'}
            </button>
            <button
              onClick={() => setCleanOutputModal(false)}
              className="h-10 px-4 tc-key-off text-[13px] font-semibold flex items-center gap-2 backdrop-blur-md cursor-pointer"
            >
              <X size={16} />
              <span>Exit (Esc)</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
