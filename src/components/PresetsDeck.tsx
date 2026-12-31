import { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  BookmarkPlus,
  Check,
  Copy,
  LayoutGrid,
  List,
  ListOrdered,
  Lock,
  Pencil,
  RefreshCw,
  Trash2,
  Unlock,
  X,
} from 'lucide-react';
import {
  applyPresetToSnapshot,
  getActiveHostIds,
  presetMatchesSnapshot,
  useStudioStore,
} from '../store/useStudioStore';
import { computeStageLayout } from '../utils/layoutEngine';
import { ScenePreset, SceneSnapshot } from '../types';
import { RundownDeck } from './RundownDeck';

type PresetViewMode = 'grid' | 'list';

const VIEW_STORAGE_KEY = 'ndibox-presets-view-v2';

function loadPresetViewMode(): PresetViewMode {
  if (typeof window === 'undefined') return 'grid';
  try {
    const saved = localStorage.getItem(VIEW_STORAGE_KEY);
    return saved === 'list' ? 'list' : 'grid';
  } catch {
    return 'grid';
  }
}

/**
 * Pure miniature 16:9 stage wireframe — rectangles only, zero text/badges inside.
 * Reflects the real Host-aware layout when Host Mode is active.
 */
function PresetMiniStage({
  snapshot,
  active,
  hostSlotIds,
  compact = false,
}: {
  snapshot: SceneSnapshot;
  active: boolean;
  hostSlotIds: number[];
  compact?: boolean;
}) {
  const rects = useMemo(() => {
    const computed = computeStageLayout(snapshot);
    const scaleX = 160 / computed.stageWidth;
    const scaleY = 90 / computed.stageHeight;
    return Object.values(computed.slots)
      .filter((sl) => sl.visible)
      .sort((a, b) => a.zIndex - b.zIndex)
      .map((sl) => ({
        id: sl.slotId,
        isHero: sl.isHero,
        isPip: sl.isPip,
        isHost: hostSlotIds.includes(sl.slotId),
        x: sl.px.x * scaleX,
        y: sl.px.y * scaleY,
        w: Math.max(2, sl.px.width * scaleX),
        h: Math.max(2, sl.px.height * scaleY),
      }));
  }, [snapshot, hostSlotIds]);

  const boxFill = (isHero: boolean, isPip: boolean, isHost: boolean) => {
    if (active) {
      return isHero || isHost ? 'rgba(34,197,94,0.50)' : 'rgba(34,197,94,0.24)';
    }
    if (isHost) return 'rgba(2,132,199,0.42)';
    if (isPip) return 'rgba(59,130,246,0.34)';
    return isHero ? 'rgba(148,163,184,0.34)' : 'rgba(100,116,139,0.20)';
  };

  const boxStroke = (isHero: boolean, isHost: boolean) => {
    if (active) return isHero || isHost ? '#4ade80' : '#22c55e';
    if (isHost) return '#38bdf8';
    return isHero ? '#93c5fd' : '#4b5568';
  };

  return (
    <svg
      viewBox="0 0 160 90"
      className={compact ? 'w-[68px] h-[38px] shrink-0 block' : 'w-full aspect-video block'}
      aria-hidden="true"
    >
      <rect x="0" y="0" width="160" height="90" fill="#07090d" />
      {rects.map((r) => (
        <rect
          key={r.id}
          x={r.x}
          y={r.y}
          width={r.w}
          height={r.h}
          fill={boxFill(r.isHero, r.isPip, r.isHost)}
          stroke={boxStroke(r.isHero, r.isHost)}
          strokeWidth={r.isHero || r.isHost ? 2 : 1.2}
        />
      ))}
    </svg>
  );
}

export function PresetsDeck() {
  const {
    preview,
    presets,
    savePreset,
    updatePreset,
    renamePreset,
    duplicatePreset,
    movePreset,
    togglePresetLock,
    loadPreset,
    deletePreset,
    rundown,
  } = useStudioStore();

  const [deckTab, setDeckTab] = useState<'scenes' | 'rundown'>('scenes');
  const [viewMode, setViewMode] = useState<PresetViewMode>(loadPresetViewMode);
  const [manageMode, setManageMode] = useState(false);
  const [showSaveBar, setShowSaveBar] = useState(false);
  const [newPresetName, setNewPresetName] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');

  const activeHostIds = getActiveHostIds(preview);
  const hostModeEnabled = activeHostIds.length > 0;

  const setAndPersistViewMode = (next: PresetViewMode) => {
    setViewMode(next);
    try {
      localStorage.setItem(VIEW_STORAGE_KEY, next);
    } catch {
      // Ignore quota errors
    }
  };

  const handleSaveNew = () => {
    const trimmed = newPresetName.trim();
    if (!trimmed) return;
    savePreset(trimmed);
    setNewPresetName('');
    setShowSaveBar(false);
  };

  const startRename = (preset: ScenePreset) => {
    setEditingId(preset.id);
    setEditingName(preset.name);
  };

  const commitRename = () => {
    if (editingId && editingName.trim()) {
      renamePreset(editingId, editingName);
    }
    setEditingId(null);
    setEditingName('');
  };

  const renderManageBar = (preset: ScenePreset, index: number) => {
    const isLocked = Boolean(preset.locked);
    return (
      <div className="grid grid-cols-6 gap-[2px] bg-[#090b0f] p-[2px]">
        <button
          onClick={() => updatePreset(preset.id)}
          disabled={isLocked}
          title={isLocked ? 'Unlock preset to update' : 'Overwrite preset from PVW'}
          aria-label={`Update ${preset.name}`}
          className="h-8 tc-key-off hover:bg-[#1d4ed8] hover:text-white flex items-center justify-center cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
        >
          <RefreshCw size={13} strokeWidth={2.2} />
        </button>

        <button
          onClick={() => duplicatePreset(preset.id)}
          title="Duplicate preset"
          aria-label={`Duplicate ${preset.name}`}
          className="h-8 tc-key-off hover:bg-[#2563eb] hover:text-white flex items-center justify-center cursor-pointer transition-colors"
        >
          <Copy size={13} strokeWidth={2.2} />
        </button>

        <button
          onClick={() => startRename(preset)}
          title="Rename preset"
          aria-label={`Rename ${preset.name}`}
          className="h-8 tc-key-off hover:bg-[#2563eb] hover:text-white flex items-center justify-center cursor-pointer transition-colors"
        >
          <Pencil size={13} strokeWidth={2.2} />
        </button>

        <button
          onClick={() => togglePresetLock(preset.id)}
          title={isLocked ? 'Unlock preset' : 'Lock preset'}
          aria-label={isLocked ? `Unlock ${preset.name}` : `Lock ${preset.name}`}
          className={`h-8 flex items-center justify-center cursor-pointer transition-colors ${
            isLocked ? 'tc-key-yellow' : 'tc-key-off'
          }`}
        >
          {isLocked ? (
            <Lock size={13} strokeWidth={2.4} />
          ) : (
            <Unlock size={13} strokeWidth={2.2} />
          )}
        </button>

        <button
          onClick={() => movePreset(preset.id, 'up')}
          disabled={index === 0}
          title="Move up"
          aria-label={`Move ${preset.name} up`}
          className="h-8 tc-key-off flex items-center justify-center cursor-pointer disabled:opacity-25 disabled:cursor-not-allowed"
        >
          <ArrowUp size={13} strokeWidth={2.2} />
        </button>

        <button
          onClick={() => movePreset(preset.id, 'down')}
          disabled={index === presets.length - 1}
          title="Move down"
          aria-label={`Move ${preset.name} down`}
          className="h-8 tc-key-off flex items-center justify-center cursor-pointer disabled:opacity-25 disabled:cursor-not-allowed"
        >
          <ArrowDown size={13} strokeWidth={2.2} />
        </button>
      </div>
    );
  };

  const renderDeleteButton = (preset: ScenePreset) => {
    const isLocked = Boolean(preset.locked);
    const canDelete = !isLocked && presets.length > 1;
    return (
      <button
        onClick={() => deletePreset(preset.id)}
        disabled={!canDelete}
        title={
          isLocked
            ? 'Preset locked — unlock to delete'
            : presets.length <= 1
              ? 'Cannot delete last preset'
              : 'Delete preset'
        }
        aria-label={`Delete ${preset.name}`}
        className="w-8 h-8 flex items-center justify-center shrink-0 text-[#7c8799] hover:text-[#f87171] hover:bg-[#2a1417] cursor-pointer disabled:opacity-25 disabled:cursor-not-allowed transition-colors"
      >
        <Trash2 size={15} strokeWidth={2.1} />
      </button>
    );
  };

  const activeGuestCount = hostModeEnabled
    ? Math.max(0, preview.slots.filter((sl) => sl.enabled && !activeHostIds.includes(sl.id)).length)
    : preview.slots.filter((sl) => sl.enabled).length;
  const savePlaceholder = hostModeEnabled
    ? activeGuestCount === 0
      ? 'مقدم منفرد...'
      : `مقدم + ${activeGuestCount} ضيوف...`
    : 'Scene name...';

  return (
    <section className="space-y-2">
      {/* Compact Deck Mode Switcher: Scenes | Rundown */}
      <div className="grid grid-cols-2 gap-0.5 bg-[#070a0f] p-0.5">
        <button
          type="button"
          onClick={() => setDeckTab('scenes')}
          data-testid="deck-tab-scenes"
          className={`h-7 text-[10px] font-bold flex items-center justify-center gap-1 cursor-pointer transition-colors ${
            deckTab === 'scenes' ? 'tc-key-blue' : 'text-[#8b95a7] hover:bg-[#141a24] hover:text-white'
          }`}
        >
          <LayoutGrid size={12} />
          <span>القوالب ({presets.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setDeckTab('rundown')}
          data-testid="deck-tab-rundown"
          className={`h-7 text-[10px] font-bold flex items-center justify-center gap-1 cursor-pointer transition-colors ${
            deckTab === 'rundown' ? 'tc-key-blue' : 'text-[#8b95a7] hover:bg-[#141a24] hover:text-white'
          }`}
        >
          <ListOrdered size={12} />
          <span>الفقرات ({rundown.length})</span>
        </button>
      </div>

      {deckTab === 'rundown' ? (
        <RundownDeck />
      ) : (
        <>
      {/* Header Toolbar */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <h2 className="text-[11px] font-mono font-bold uppercase tracking-widest text-[#9aa3b4]">
            Scenes
          </h2>
          <span className="text-[11px] font-mono font-semibold tabular-nums text-[#6d7789]">
            {presets.length}
          </span>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            onClick={() => setAndPersistViewMode(viewMode === 'grid' ? 'list' : 'grid')}
            title={viewMode === 'grid' ? 'List view' : 'Grid view'}
            aria-label={viewMode === 'grid' ? 'List view' : 'Grid view'}
            className="w-8 h-8 tc-key-off flex items-center justify-center cursor-pointer"
          >
            {viewMode === 'grid' ? (
              <List size={16} strokeWidth={2.2} />
            ) : (
              <LayoutGrid size={16} strokeWidth={2.2} />
            )}
          </button>

          <button
            onClick={() => {
              setManageMode((v) => !v);
              setEditingId(null);
            }}
            title={manageMode ? 'Done editing' : 'Manage presets (update, duplicate, rename, lock, reorder)'}
            aria-label={manageMode ? 'Done editing' : 'Manage presets'}
            aria-pressed={manageMode}
            className={`w-8 h-8 flex items-center justify-center cursor-pointer transition-colors ${
              manageMode ? 'tc-key-blue' : 'tc-key-off'
            }`}
          >
            {manageMode ? (
              <Check size={16} strokeWidth={2.5} />
            ) : (
              <Pencil size={15} strokeWidth={2.2} />
            )}
          </button>

          <button
            onClick={() => setShowSaveBar((v) => !v)}
            title="Save current PVW as a new preset"
            aria-pressed={showSaveBar}
            className={`h-8 px-2.5 text-[11px] font-mono font-bold flex items-center gap-1.5 cursor-pointer transition-colors ${
              showSaveBar ? 'tc-key-blue' : 'tc-key-off'
            }`}
          >
            <BookmarkPlus size={15} strokeWidth={2.2} />
            <span>SAVE</span>
          </button>
        </div>
      </div>

      {/* Inline Save New Preset Bar */}
      {showSaveBar && (
        <div className="flex gap-1">
          <input
            type="text"
            autoFocus
            value={newPresetName}
            onChange={(e) => setNewPresetName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleSaveNew();
              if (e.key === 'Escape') {
                setShowSaveBar(false);
                setNewPresetName('');
              }
            }}
            placeholder={savePlaceholder}
            dir="auto"
            className="flex-1 min-w-0 h-9 px-3 bg-[#090b0f] border border-[#2a3140] text-[13px] text-white placeholder-[#5c6577] focus:outline-none focus:border-[#2563eb]"
          />
          <button
            onClick={handleSaveNew}
            disabled={!newPresetName.trim()}
            className="h-9 px-3.5 tc-key-blue text-[12px] font-mono font-bold cursor-pointer disabled:opacity-40"
          >
            OK
          </button>
          <button
            onClick={() => {
              setShowSaveBar(false);
              setNewPresetName('');
            }}
            aria-label="Cancel"
            className="w-9 h-9 tc-key-off flex items-center justify-center cursor-pointer shrink-0"
          >
            <X size={16} strokeWidth={2.2} />
          </button>
        </div>
      )}

      {/* 2-Column Clean Shot Grid */}
      {viewMode === 'grid' ? (
        <div className="grid grid-cols-2 gap-1.5">
          {presets.map((preset, index) => {
            const isActive = presetMatchesSnapshot(preset, preview);
            const displaySnapshot = hostModeEnabled
              ? applyPresetToSnapshot(preview, preset)
              : preset.snapshot;
            const isEditing = editingId === preset.id;
            const indexLabel = String(index + 1).padStart(2, '0');

            return (
              <div
                key={preset.id}
                className={`flex flex-col border-2 transition-colors overflow-hidden ${
                  isActive
                    ? 'border-[#22c55e] bg-[#0e2017]'
                    : 'border-transparent bg-[#12161f] hover:bg-[#181f2c]'
                }`}
              >
                {/* Pure wireframe rectangles only (zero overlays/text inside) */}
                <button
                  onClick={() => loadPreset(preset.id)}
                  title={`Apply "${preset.name}" (Alt+${index + 1})`}
                  className="w-full block cursor-pointer p-1 pb-0"
                >
                  <PresetMiniStage
                    snapshot={displaySnapshot}
                    active={isActive}
                    hostSlotIds={activeHostIds}
                  />
                </button>

                {/* Bottom row: Number + Name + Delete Icon */}
                <div className="flex items-center gap-1 px-1.5 py-1 min-w-0">
                  {isEditing ? (
                    <div className="flex flex-1 min-w-0 gap-1">
                      <input
                        type="text"
                        autoFocus
                        value={editingName}
                        onChange={(e) => setEditingName(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') commitRename();
                          if (e.key === 'Escape') setEditingId(null);
                        }}
                        dir="auto"
                        className="flex-1 min-w-0 h-8 px-2 bg-[#090b0f] border border-[#2563eb] text-[12px] text-white focus:outline-none"
                      />
                      <button
                        onClick={commitRename}
                        aria-label="Save name"
                        className="w-8 h-8 tc-key-blue flex items-center justify-center shrink-0 cursor-pointer"
                      >
                        <Check size={15} strokeWidth={2.5} />
                      </button>
                    </div>
                  ) : (
                    <>
                      <button
                        onClick={() => loadPreset(preset.id)}
                        title={`Apply "${preset.name}" (Alt+${index + 1})`}
                        className="flex-1 min-w-0 h-8 flex items-center gap-2 cursor-pointer text-start"
                      >
                        <span
                          className={`font-mono text-[12px] font-bold tabular-nums shrink-0 ${
                            isActive ? 'text-[#4ade80]' : 'text-[#7c8799]'
                          }`}
                        >
                          {indexLabel}
                        </span>
                        <span
                          className="text-[13px] font-semibold text-[#f1f5f9] truncate flex-1 min-w-0 leading-tight"
                          dir="auto"
                        >
                          {preset.name}
                        </span>
                      </button>
                      {renderDeleteButton(preset)}
                    </>
                  )}
                </div>

                {manageMode && !isEditing && renderManageBar(preset, index)}
              </div>
            );
          })}
        </div>
      ) : (
        /* Clean Horizontal List View */
        <div className="space-y-1">
          {presets.map((preset, index) => {
            const isActive = presetMatchesSnapshot(preset, preview);
            const displaySnapshot = hostModeEnabled
              ? applyPresetToSnapshot(preview, preset)
              : preset.snapshot;
            const isEditing = editingId === preset.id;
            const indexLabel = String(index + 1).padStart(2, '0');

            return (
              <div
                key={preset.id}
                className={`flex flex-col border-2 transition-colors overflow-hidden ${
                  isActive
                    ? 'border-[#22c55e] bg-[#0e2017]'
                    : 'border-transparent bg-[#12161f] hover:bg-[#181f2c]'
                }`}
              >
                <div className="flex items-center gap-2 px-1.5 py-1">
                  {isEditing ? (
                    <div className="flex flex-1 min-w-0 items-center gap-1">
                      <span className="w-6 text-center font-mono text-[12px] font-bold text-[#7c8799] shrink-0">
                        {indexLabel}
                      </span>
                      <input
                        type="text"
                        autoFocus
                        value={editingName}
                        onChange={(e) => setEditingName(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') commitRename();
                          if (e.key === 'Escape') setEditingId(null);
                        }}
                        dir="auto"
                        className="flex-1 min-w-0 h-8 px-2 bg-[#090b0f] border border-[#2563eb] text-[13px] text-white focus:outline-none"
                      />
                      <button
                        onClick={commitRename}
                        aria-label="Save name"
                        className="w-8 h-8 tc-key-blue flex items-center justify-center shrink-0 cursor-pointer"
                      >
                        <Check size={15} strokeWidth={2.5} />
                      </button>
                    </div>
                  ) : (
                    <>
                      <button
                        onClick={() => loadPreset(preset.id)}
                        title={`Apply "${preset.name}" (Alt+${index + 1})`}
                        className="flex-1 min-w-0 flex items-center gap-2.5 cursor-pointer text-start"
                      >
                        <PresetMiniStage
                          snapshot={displaySnapshot}
                          active={isActive}
                          hostSlotIds={activeHostIds}
                          compact
                        />
                        <span
                          className={`font-mono text-[12px] font-bold tabular-nums shrink-0 ${
                            isActive ? 'text-[#4ade80]' : 'text-[#7c8799]'
                          }`}
                        >
                          {indexLabel}
                        </span>
                        <span
                          className="text-[14px] font-semibold text-[#f1f5f9] truncate flex-1 min-w-0 leading-tight"
                          dir="auto"
                        >
                          {preset.name}
                        </span>
                      </button>
                      {renderDeleteButton(preset)}
                    </>
                  )}
                </div>

                {manageMode && !isEditing && renderManageBar(preset, index)}
              </div>
            );
          })}
        </div>
      )}
        </>
      )}
    </section>
  );
}
