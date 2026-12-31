import { create } from 'zustand';
import { NavTab, ViewMode } from '../types';

const UI_EXTRAS_KEY = 'ndibox-show-extras-v1';

function loadShowExtras(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return localStorage.getItem(UI_EXTRAS_KEY) === '1';
  } catch {
    return false;
  }
}

export interface UiStore {
  activeTab: NavTab;
  viewMode: ViewMode;
  showGuides: boolean;
  selectedSlotId: number | null;
  cleanOutputModal: boolean;
  /** Optional general broadcast extras (ticker, clock, live bug, rehearsal checklist). Default OFF for clean NDI Multi-Box output. */
  showOptionalExtras: boolean;

  setActiveTab: (tab: NavTab) => void;
  setViewMode: (mode: ViewMode) => void;
  setShowGuides: (show: boolean) => void;
  setSelectedSlotId: (id: number | null) => void;
  setCleanOutputModal: (open: boolean) => void;
  setShowOptionalExtras: (show: boolean) => void;
}

export const useUiStore = create<UiStore>((set) => ({
  activeTab: 'studio',
  viewMode: 'dual',
  showGuides: true,
  selectedSlotId: 1,
  cleanOutputModal: false,
  showOptionalExtras: loadShowExtras(),

  setActiveTab: (activeTab) => set({ activeTab }),
  setViewMode: (viewMode) => set({ viewMode }),
  setShowGuides: (showGuides) => set({ showGuides }),
  setSelectedSlotId: (selectedSlotId) => set({ selectedSlotId }),
  setCleanOutputModal: (cleanOutputModal) => set({ cleanOutputModal }),
  setShowOptionalExtras: (showOptionalExtras) => {
    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem(UI_EXTRAS_KEY, showOptionalExtras ? '1' : '0');
      } catch {
        // Ignore quota errors
      }
    }
    set({ showOptionalExtras });
  },
}));
