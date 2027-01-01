import type React from 'react';
import { useMemo, useRef, useState } from 'react';
import {
  Activity,
  Check,
  CheckSquare,
  Code2,
  Copy,
  Download,
  Image as ImageIcon,
  Keyboard,
  Maximize2,
  Monitor,
  Plug,
  RefreshCw,
  Send,
  Trash2,
  Unplug,
  Upload,
} from 'lucide-react';
import { useStudioStore } from '../store/useStudioStore';
import { buildBridgePayload, generateAmcpCommands } from '../utils/amcpGenerator';
import { getStageDimensions } from '../utils/layoutEngine';
import { CompanionSection } from '../components/CompanionSection';
import { NdiBandwidthSection } from '../components/NdiBandwidthSection';
import { ProxyAndTallySection } from '../components/ProxyAndTallySection';
import { ProductionChecklistSection } from '../components/ProductionChecklistSection';
import { WindowManagerSection } from '../components/WindowManagerSection';
import { buildOutputUrl } from '../sync/windowManager';
import { SmartNumberInput } from '../components/SmartNumberInput';
import { useUiStore } from '../store/useUiStore';

type OutputSubTab = 'bridge' | 'windows' | 'deck' | 'lan' | 'proxy' | 'check' | 'amcp';

const SUB_TABS: { id: OutputSubTab; title: string; Icon: typeof Plug; optional?: boolean }[] = [
  { id: 'bridge', title: 'جسر NDI والروابط', Icon: Plug },
  { id: 'windows', title: 'مدير النوافذ والشاشات', Icon: Monitor },
  { id: 'deck', title: 'أجهزة التحكم (Companion)', Icon: Keyboard },
  { id: 'lan', title: 'سعة شبكة NDI', Icon: Activity },
  { id: 'proxy', title: 'إطارات المعاينة والـ Tally', Icon: ImageIcon },
  { id: 'check', title: 'قائمة فحص البث (اختياري)', Icon: CheckSquare, optional: true },
  { id: 'amcp', title: 'تصدير AMCP / JSON', Icon: Code2 },
];

export function OutputPanel() {
  const {
    program,
    preview,
    output,
    updateOutput,
    updateGeometry,
    importSnapshotJson,
    setCleanOutputModal,
    bridgeStatus,
    casparConnected,
    casparEndpoint,
    bridgeError,
    autoPushOnTake,
    autoPlaySources,
    bridgeLogs,
    connectBridge,
    disconnectBridge,
    pushProgramToBridge,
    scanBridgeSources,
    clearCasparChannel,
    setAutoPushOnTake,
    setAutoPlaySources,
    clearBridgeLogs,
  } = useStudioStore();

  const showOptionalExtras = useUiStore((s) => s.showOptionalExtras);
  const visibleSubTabs = useMemo(
    () => SUB_TABS.filter((t) => !t.optional || showOptionalExtras),
    [showOptionalExtras],
  );
  const [subTab, setSubTab] = useState<OutputSubTab>('bridge');
  const activeSubTab: OutputSubTab =
    !showOptionalExtras && subTab === 'check' ? 'bridge' : subTab;
  const [format, setFormat] = useState<'amcp' | 'json'>('amcp');
  const [copied, setCopied] = useState<'script' | 'url' | 'overlay' | null>(null);
  const [importMsg, setImportMsg] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const amcpScript = useMemo(
    () => generateAmcpCommands(program, output, autoPlaySources),
    [program, output, autoPlaySources],
  );

  const jsonScript = useMemo(
    () => JSON.stringify(buildBridgePayload(program, output), null, 2),
    [program, output],
  );

  const activeScript = format === 'amcp' ? amcpScript : jsonScript;

  const cleanOutputUrl = useMemo(
    () => buildOutputUrl({ target: 'pgm', mode: 'clean' }, { transportMode: 'auto' }),
    [],
  );

  const overlayOutputUrl = useMemo(
    () => buildOutputUrl({ target: 'pgm', mode: 'overlay' }, { transportMode: 'auto' }),
    [],
  );

  const copyText = async (text: string, type: 'script' | 'url' | 'overlay') => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(type);
      setTimeout(() => setCopied(null), 1500);
    } catch {
      // Clipboard API may be blocked in restricted frames
    }
  };

  const downloadFile = (content: string, filename: string, mime: string) => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const ok = importSnapshotJson(String(reader.result || ''));
      setImportMsg(ok ? 'Loaded' : 'Invalid JSON');
      setTimeout(() => setImportMsg(null), 2200);
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const isConnected = bridgeStatus === 'connected';
  const statusShort =
    bridgeStatus === 'connecting'
      ? 'WAIT'
      : bridgeStatus === 'connected'
        ? casparConnected
          ? casparEndpoint
          : 'NO AMCP'
        : bridgeStatus === 'error'
          ? 'ERR'
          : 'OFFLINE';

  const statusTone =
    bridgeStatus === 'connected' && casparConnected
      ? 'text-[#4ade80]'
      : bridgeStatus === 'connected' || bridgeStatus === 'connecting'
        ? 'text-[#fbbf24]'
        : bridgeStatus === 'error'
          ? 'text-[#f87171]'
          : 'text-[#8b95a7]';

  const { width: stageW, height: stageH } = getStageDimensions(preview.geometry);
  const alphaMode = output.ndiAlphaMode ?? 'off';
  const embedAudio = output.embedAudio !== false;

  return (
    <div className="space-y-4">
      {/* Primary Single NDI Output Spec Card */}
      <section dir="rtl" className="p-2.5 bg-[#0a0d12] border-r-[3px] border-[#2563eb] space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-[12px] font-bold text-[#f1f5f9]">
            مخرج NDI الواحد
          </h2>
          <span className={`text-[11px] font-mono font-bold tabular-nums ${statusTone}`}>
            {stageW}×{stageH}@{output.fps}
          </span>
        </div>

        <input
          type="text"
          dir="ltr"
          value={output.outputNdiName}
          onChange={(e) => updateOutput({ outputNdiName: e.target.value })}
          placeholder="NDI-BOX-OUT (MAIN)"
          className="w-full h-9 px-2.5 bg-[#07090d] border border-[#2a3140] text-[12px] font-mono text-[#eef1f5] focus:outline-none focus:border-[#2563eb]"
        />

        <div className="grid grid-cols-3 gap-1.5">
          <select
            value={output.fps}
            onChange={(e) => updateOutput({ fps: Number(e.target.value) as 25 | 30 | 50 | 60 })}
            className="h-8 px-1.5 bg-[#121722] text-[11px] font-mono font-bold text-white focus:outline-none"
          >
            <option value={25}>25 fps</option>
            <option value={30}>30 fps</option>
            <option value={50}>50 fps</option>
            <option value={60}>60 fps</option>
          </select>

          <button
            onClick={() => {
              const next = alphaMode === 'off' ? 'straight' : alphaMode === 'straight' ? 'fill-key' : 'off';
              updateOutput({ ndiAlphaMode: next });
              updateGeometry({ transparentBg: next !== 'off' });
            }}
            className={`h-8 px-1.5 text-[10px] font-mono font-bold cursor-pointer ${
              alphaMode !== 'off' ? 'tc-key-blue' : 'tc-key-off'
            }`}
          >
            {alphaMode === 'off' ? 'ALPHA OFF' : alphaMode === 'straight' ? 'ALPHA ON' : 'FILL+KEY'}
          </button>

          <button
            onClick={() => updateOutput({ embedAudio: !embedAudio })}
            className={`h-8 px-1.5 text-[10px] font-mono font-bold cursor-pointer ${
              embedAudio ? 'tc-key-green' : 'tc-key-off'
            }`}
          >
            {embedAudio ? 'AUDIO IN' : 'NO AUDIO'}
          </button>
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          <button
            onClick={() => setCleanOutputModal(true)}
            className="h-8 tc-key-off text-[11px] font-bold flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Maximize2 size={14} />
            <span>معاينة المخرج</span>
          </button>
          <button
            onClick={() => copyText(cleanOutputUrl, 'url')}
            className="h-8 tc-key-off text-[11px] font-bold flex items-center justify-center gap-1.5 cursor-pointer"
          >
            {copied === 'url' ? <Check size={14} className="text-[#4ade80]" /> : <Copy size={14} />}
            <span>{copied === 'url' ? 'تم النسخ' : 'نسخ رابط المخرج'}</span>
          </button>
        </div>
      </section>

      {/* Secondary Technical Sub-Tab Bar */}
      <div className={`grid gap-1 ${visibleSubTabs.length === 7 ? 'grid-cols-7' : 'grid-cols-6'}`}>
        {visibleSubTabs.map(({ id, title, Icon }) => {
          const active = activeSubTab === id;
          return (
            <button
              key={id}
              onClick={() => setSubTab(id)}
              title={title}
              aria-label={title}
              className={`h-9 flex items-center justify-center transition-colors cursor-pointer ${
                active ? 'tc-key-blue' : 'tc-key-off'
              }`}
            >
              <Icon size={18} strokeWidth={2.2} />
            </button>
          );
        })}
      </div>

      {/* Tab 2: Independent Output Window Manager */}
      {activeSubTab === 'windows' && <WindowManagerSection />}

      {/* Tab 1: Bridge + Links */}
      {activeSubTab === 'bridge' && (
        <div className="space-y-4">
          <section className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-[11px] font-mono font-bold uppercase tracking-widest text-[#9aa3b4]">
                Bridge
              </h2>
              <span className={`text-[11px] font-mono font-semibold tabular-nums ${statusTone}`}>{statusShort}</span>
            </div>

            <div className="flex gap-1.5">
              <input
                type="text"
                value={output.bridgeUrl}
                onChange={(e) => updateOutput({ bridgeUrl: e.target.value })}
                disabled={isConnected}
                placeholder="ws://localhost:8080"
                className="flex-1 min-w-0 h-9 px-3 bg-[#090b0f] border border-[#2a3140] text-[12px] font-mono text-[#eef1f5] disabled:opacity-60 focus:outline-none focus:border-[#2563eb]"
              />
              {isConnected ? (
                <button
                  onClick={disconnectBridge}
                  title="Disconnect bridge"
                  className="w-10 h-9 tc-key-off flex items-center justify-center shrink-0 cursor-pointer"
                >
                  <Unplug size={18} />
                </button>
              ) : (
                <button
                  onClick={connectBridge}
                  disabled={bridgeStatus === 'connecting'}
                  title="Connect bridge"
                  className="w-10 h-9 tc-key-blue flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-50"
                >
                  <Plug size={18} />
                </button>
              )}
            </div>

            <input
              type="password"
              value={output.bridgeToken ?? ''}
              onChange={(e) => updateOutput({ bridgeToken: e.target.value })}
              disabled={isConnected}
              placeholder="رمز مصادقة LAN اختياري (Auth Token)"
              aria-label="Bridge Auth Token"
              className="w-full h-8 px-3 bg-[#090b0f] border border-[#2a3140] text-[11px] font-mono text-[#eef1f5] disabled:opacity-60 focus:outline-none focus:border-[#2563eb]"
            />

            <div className="p-2 bg-[#0a0d12] space-y-2" dir="rtl">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-[#cbd5e1]">
                  تخفيف الخلفية عند التصريح الصوتي
                </span>
                <button
                  type="button"
                  data-testid="output-voice-duck-toggle"
                  aria-pressed={Boolean(output.voiceDuckEnabled)}
                  onClick={() => updateOutput({ voiceDuckEnabled: !output.voiceDuckEnabled })}
                  className={`h-7 px-2.5 text-[10px] font-bold cursor-pointer ${
                    output.voiceDuckEnabled ? 'tc-key-blue' : 'tc-key-off'
                  }`}
                >
                  {output.voiceDuckEnabled ? 'مفعّل' : 'مغلق'}
                </button>
              </div>
              {output.voiceDuckEnabled && (
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[10px] text-[#9aa3b4]">
                    <span>مستوى الخلفية أثناء التصريح</span>
                    <span dir="ltr" className="font-mono font-bold text-[#e2e8f0] tabular-nums">
                      {Math.round((output.voiceDuckLevel ?? 0.35) * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0.1}
                    max={0.9}
                    step={0.05}
                    value={output.voiceDuckLevel ?? 0.35}
                    onChange={(e) => updateOutput({ voiceDuckLevel: Number(e.target.value) })}
                    aria-label="Voice ducking background level"
                    className="console-slider w-full"
                  />
                </div>
              )}

              <div className="space-y-1 pt-1 border-t border-[#1c2330]">
                <label htmlFor="spliter-backup-caspar" className="text-[10px] text-[#9aa3b4] block">
                  خادم <span dir="ltr" className="inline-block font-mono">CasparCG</span> احتياطي اختياري (للمرجع والتشغيل المزدوج)
                </label>
                <input
                  id="spliter-backup-caspar"
                  type="text"
                  dir="ltr"
                  value={output.backupCasparHost ?? ''}
                  onChange={(e) => updateOutput({ backupCasparHost: e.target.value })}
                  placeholder="192.168.1.51:5250"
                  className="w-full h-8 px-2.5 bg-[#07090d] border border-[#2a3140] text-[11px] font-mono text-[#eef1f5] focus:outline-none focus:border-[#2563eb]"
                />
              </div>
            </div>

            {bridgeError && (
              <p className="text-[12px] text-[#f87171] leading-snug">{bridgeError}</p>
            )}

            <div className="grid grid-cols-2 gap-1.5">
              <button
                onClick={() => setAutoPushOnTake(!autoPushOnTake)}
                className={`h-9 px-3 text-[12px] font-mono font-bold flex items-center justify-between cursor-pointer ${
                  autoPushOnTake ? 'tc-key-blue' : 'tc-key-off'
                }`}
              >
                <span>AUTO</span>
                <span>{autoPushOnTake ? 'ON' : 'OFF'}</span>
              </button>
              <button
                onClick={() => setAutoPlaySources(!autoPlaySources)}
                className={`h-9 px-3 text-[12px] font-mono font-bold flex items-center justify-between cursor-pointer ${
                  autoPlaySources ? 'tc-key-green' : 'tc-key-off'
                }`}
              >
                <span>PLAY</span>
                <span>{autoPlaySources ? 'ON' : 'OFF'}</span>
              </button>
            </div>

            <div className="grid grid-cols-3 gap-1.5">
              <button
                onClick={() => pushProgramToBridge()}
                disabled={!isConnected || !casparConnected}
                title="Push PGM to CasparCG"
                className="h-9 tc-key-off text-[12px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
              >
                <Send size={15} />
                <span>Push</span>
              </button>
              <button
                onClick={() => scanBridgeSources()}
                disabled={!isConnected}
                title="Scan NDI sources"
                className="h-9 tc-key-off text-[12px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
              >
                <RefreshCw size={15} />
                <span>Scan</span>
              </button>
              <button
                onClick={() => clearCasparChannel()}
                disabled={!isConnected || !casparConnected}
                title="Clear CasparCG channel"
                className="h-9 tc-key-off hover:text-[#fca5a5] text-[12px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
              >
                <Trash2 size={15} />
                <span>Clear</span>
              </button>
            </div>
          </section>

          <div className="h-px bg-[#202633]" />

          {/* Clean & Overlay URLs */}
          <section className="space-y-2.5">
            <h3 className="text-[11px] font-mono font-bold uppercase tracking-widest text-[#9aa3b4]">
              Playout URLs
            </h3>

            {[
              { key: 'url' as const, label: 'PGM', value: cleanOutputUrl, title: 'Copy full Program URL' },
              { key: 'overlay' as const, label: `L${output.overlayLayer}`, value: overlayOutputUrl, title: 'Copy Alpha Overlay URL' },
            ].map((row) => (
              <div key={row.key} className="flex items-center gap-1.5">
                <span className="w-11 h-9 bg-[#151922] text-[11px] font-mono font-bold text-[#93c5fd] flex items-center justify-center shrink-0">
                  {row.label}
                </span>
                <input
                  type="text"
                  readOnly
                  value={row.value}
                  className="flex-1 min-w-0 h-9 px-2.5 bg-[#090b0f] border border-[#2a3140] text-[12px] font-mono text-[#cbd5e1]"
                />
                <button
                  onClick={() => copyText(row.value, row.key)}
                  title={row.title}
                  className="w-9 h-9 tc-key-off flex items-center justify-center shrink-0 cursor-pointer"
                >
                  {copied === row.key ? <Check size={17} className="text-[#4ade80]" /> : <Copy size={17} />}
                </button>
              </div>
            ))}

            <button
              onClick={() => setCleanOutputModal(true)}
              className="w-full h-9 tc-key-off text-[13px] font-semibold flex items-center justify-center gap-2 cursor-pointer"
            >
              <Maximize2 size={16} />
              <span>Fullscreen Output</span>
            </button>
          </section>

          <div className="h-px bg-[#202633]" />

          {/* AMCP Log */}
          <section className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-[11px] font-mono font-bold uppercase tracking-widest text-[#9aa3b4]">
                Log
              </h3>
              {bridgeLogs.length > 0 && (
                <button
                  onClick={clearBridgeLogs}
                  className="h-7 px-2.5 tc-key-off text-[11px] font-mono cursor-pointer"
                >
                  Clear
                </button>
              )}
            </div>
            <div className="p-2.5 bg-[#07090c] min-h-[80px] max-h-[160px] overflow-y-auto custom-scroll space-y-1.5 font-mono text-[11px]">
              {bridgeLogs.length === 0 ? (
                <span className="text-[#6b7485]">npm run bridge → Connect</span>
              ) : (
                bridgeLogs.map((log) => (
                  <div key={log.id} className="flex gap-2 leading-snug">
                    <span className="text-[#6b7485] shrink-0 tabular-nums">{log.timestamp}</span>
                    <span
                      className={
                        log.direction === 'out'
                          ? 'text-[#93c5fd] break-all'
                          : log.direction === 'in'
                            ? 'text-[#86efac] break-all'
                            : 'text-[#cbd5e1] break-all'
                      }
                    >
                      {log.message}
                    </span>
                  </div>
                ))
              )}
            </div>
          </section>
        </div>
      )}

      {/* Tab 2: Companion / Stream Deck */}
      {activeSubTab === 'deck' && <CompanionSection />}

      {/* Tab 3: NDI LAN Bandwidth */}
      {activeSubTab === 'lan' && <NdiBandwidthSection />}

      {/* Tab 4: Proxy & Tally */}
      {activeSubTab === 'proxy' && <ProxyAndTallySection />}

      {/* Tab 5: Rehearsal Checklist */}
      {showOptionalExtras && activeSubTab === 'check' && <ProductionChecklistSection />}

      {/* Tab 6: CasparCG Settings & AMCP/JSON Export */}
      {activeSubTab === 'amcp' && (
        <div className="space-y-4">
          <section className="space-y-2.5">
            <h2 className="text-[11px] font-mono font-bold uppercase tracking-widest text-[#9aa3b4]">
              CasparCG
            </h2>
            <input
              type="text"
              value={output.outputNdiName}
              onChange={(e) => updateOutput({ outputNdiName: e.target.value })}
              placeholder="Output NDI Name"
              title="Output NDI Name"
              className="w-full h-9 px-3 bg-[#090b0f] border border-[#2a3140] text-[12px] font-mono text-white focus:outline-none focus:border-[#3b82f6]"
            />

            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1">
                <span className="text-[11px] text-[#9aa3b4] block font-mono">CH</span>
                <SmartNumberInput
                  value={output.casparChannel}
                  onChange={(next) => updateOutput({ casparChannel: next })}
                  min={1}
                  max={16}
                  size="md"
                  fullWidth
                  ariaLabel="CasparCG Channel"
                />
              </div>
              <div className="space-y-1">
                <span className="text-[11px] text-[#9aa3b4] block font-mono">Layer</span>
                <SmartNumberInput
                  value={output.baseLayer}
                  onChange={(next) => updateOutput({ baseLayer: next })}
                  min={1}
                  max={90}
                  size="md"
                  fullWidth
                  ariaLabel="Base Layer"
                />
              </div>
            </div>

            <div className="space-y-1">
              <span className="text-[11px] text-[#9aa3b4] block font-mono">FPS</span>
              <select
                value={output.fps}
                onChange={(e) => updateOutput({ fps: Number(e.target.value) as 25 | 30 | 50 | 60 })}
                className="w-full h-9 px-2.5 bg-[#090b0f] text-[13px] font-mono font-bold tabular-nums text-white"
              >
                <option value={50}>50 fps</option>
                <option value={60}>60 fps</option>
                <option value={25}>25 fps</option>
                <option value={30}>30 fps</option>
              </select>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1">
                <span className="text-[11px] text-[#9aa3b4] block font-mono">Video Frames</span>
                <SmartNumberInput
                  value={output.transitionFrames}
                  onChange={(next) => updateOutput({ transitionFrames: next })}
                  min={0}
                  max={120}
                  size="md"
                  fullWidth
                  ariaLabel="Video Frames"
                />
              </div>
              <div className="space-y-1">
                <span className="text-[11px] text-[#9aa3b4] block font-mono">AFV Frames</span>
                <SmartNumberInput
                  value={output.audioFadeFrames}
                  onChange={(next) => updateOutput({ audioFadeFrames: next })}
                  min={0}
                  max={30}
                  size="md"
                  fullWidth
                  ariaLabel="AFV Frames"
                />
              </div>
            </div>
          </section>

          <div className="h-px bg-[#202633]" />

          <section className="space-y-2.5">
            <div className="flex items-center justify-between">
              <div className="flex gap-1">
                <button
                  onClick={() => setFormat('amcp')}
                  className={`h-8 px-3 text-[12px] font-mono font-bold cursor-pointer ${
                    format === 'amcp' ? 'tc-key-blue' : 'tc-key-off'
                  }`}
                >
                  AMCP
                </button>
                <button
                  onClick={() => setFormat('json')}
                  className={`h-8 px-3 text-[12px] font-mono font-bold cursor-pointer ${
                    format === 'json' ? 'tc-key-blue' : 'tc-key-off'
                  }`}
                >
                  JSON
                </button>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  onClick={() => copyText(activeScript, 'script')}
                  title="Copy payload"
                  className="w-9 h-8 tc-key-off flex items-center justify-center cursor-pointer"
                >
                  {copied === 'script' ? <Check size={16} className="text-[#4ade80]" /> : <Copy size={16} />}
                </button>
                <button
                  onClick={() =>
                    downloadFile(
                      activeScript,
                      format === 'amcp' ? 'ndibox-program.amcp' : 'ndibox-program.json',
                      format === 'amcp' ? 'text/plain' : 'application/json',
                    )
                  }
                  title="Download payload"
                  className="w-9 h-8 tc-key-off flex items-center justify-center cursor-pointer"
                >
                  <Download size={16} />
                </button>
              </div>
            </div>

            <pre className="p-3 bg-[#07090c] text-[11px] font-mono leading-relaxed text-[#93c5fd]/90 overflow-x-auto max-h-[220px] custom-scroll">
              {activeScript}
            </pre>

            <div className="grid grid-cols-2 gap-1.5">
              <button
                onClick={() =>
                  downloadFile(
                    JSON.stringify({ program }, null, 2),
                    'ndibox-scene.json',
                    'application/json',
                  )
                }
                className="h-9 tc-key-off text-[12px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Download size={16} />
                <span>Export</span>
              </button>
              <button
                onClick={() => fileRef.current?.click()}
                className="h-9 tc-key-off text-[12px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Upload size={16} />
                <span>Import</span>
              </button>
              <input ref={fileRef} type="file" accept="application/json" onChange={handleImportFile} className="hidden" />
            </div>

            {importMsg && (
              <p className="text-[12px] font-mono text-[#93c5fd] text-center">{importMsg}</p>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
