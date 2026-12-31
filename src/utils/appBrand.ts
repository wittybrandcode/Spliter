export const APP_BRAND_NAME = 'NDI Box Engine';
export const APP_SCHEMA_VERSION = 3;

export const STORAGE_KEYS = {
  studio: 'ndibox-studio-v3',
  customLayouts: 'ndibox-custom-layouts-v2',
  nameplatePresets: 'ndibox-nameplate-presets-v2',
  inputsSeedFlag: 'ndibox-inputs-seed-v3',
  panelWidths: 'ndibox-panel-widths-v2',
  presetsView: 'ndibox-presets-view-v2',
  rehearsalChecklist: 'ndibox-rehearsal-checklist-v2',
  voicePresets: 'ndibox-voice-presets-v1',
  rundown: 'ndibox-rundown-v1',
} as const;

export const LEGACY_STORAGE_KEYS = {
  studio: 'scenaflow-studio-v2',
  customLayouts: 'scenaflow-custom-layouts-v1',
  nameplatePresets: 'scenaflow-nameplate-presets-v1',
  inputsSeedFlag: 'scenaflow-inputs-seed-v3',
  panelWidths: 'scenaflow-panel-widths-v4',
  presetsView: 'scenaflow-presets-view-v1',
  rehearsalChecklist: 'scenaflow-rehearsal-checklist-v1',
} as const;

export const OUTPUT_BROADCAST_CHANNEL = 'ndibox-output-v1';
export const SLOT_DRAG_MIME = 'application/x-ndibox-slot';

/**
 * Reads a key from localStorage, transparently migrating from the legacy key once if present.
 */
export function readStorageWithMigration(newKey: string, legacyKey?: string): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const current = localStorage.getItem(newKey);
    if (current !== null) return current;
    if (legacyKey) {
      const legacy = localStorage.getItem(legacyKey);
      if (legacy !== null) {
        try {
          localStorage.setItem(newKey, legacy);
        } catch {
          // Ignore quota issues during migration write
        }
        return legacy;
      }
    }
  } catch {
    // Ignore storage access errors
  }
  return null;
}

export function sanitizeExportSlug(input: string): string {
  return (
    input
      .toLowerCase()
      .replace(/[^a-z0-9-_]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'layout'
  );
}
