import { APP_VERSION } from './appVersion.ts';
import type {
  AutoHeroSettings,
  CustomLayoutTemplate,
  NameplatePreset,
  OutputSettings,
  RundownItem,
  ScenePreset,
  SceneSnapshot,
  TransitionStyle,
  VoiceStatementPreset,
} from '../types.ts';

export const PROJECT_FILE_SCHEMA_VERSION = 1;
export const PROJECT_FILE_EXTENSION = 'spliter';
export const MAX_RECENT_PROJECTS = 8;
export const RECENT_PROJECTS_KEY = 'spliter.projects.recent';

export interface SpliterProjectData {
  program: SceneSnapshot;
  preview: SceneSnapshot;
  presets: ScenePreset[];
  customLayouts: CustomLayoutTemplate[];
  nameplatePresets: NameplatePreset[];
  voicePresets: VoiceStatementPreset[];
  rundown: RundownItem[];
  output: OutputSettings;
  transitionStyle: TransitionStyle;
  directMode: boolean;
  autoHero: AutoHeroSettings;
}

export interface SpliterProjectFile {
  format: 'spliter-studio-project';
  schemaVersion: 1;
  appVersion: string;
  projectName: string;
  savedAt: string;
  data: SpliterProjectData;
}

export interface RecentProjectEntry {
  name: string;
  path?: string;
  savedAt: string;
}

export interface ParseProjectResult {
  ok: true;
  project: SpliterProjectFile;
}

export interface ParseProjectError {
  ok: false;
  error: string;
}

const VALID_TRANSITIONS = new Set<TransitionStyle>(['cut', 'snappy', 'smooth']);

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isValidSnapshot(value: unknown): value is SceneSnapshot {
  if (!isRecord(value)) return false;
  return (
    Array.isArray(value.slots) &&
    value.slots.length > 0 &&
    isRecord(value.geometry) &&
    isRecord(value.nameplate)
  );
}

export function sanitizeProjectName(raw: string): string {
  const cleaned = raw
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .trim()
    .slice(0, 80);
  return cleaned.length > 0 ? cleaned : 'Untitled Show';
}

export function suggestProjectFilename(projectName: string): string {
  const slug = sanitizeProjectName(projectName)
    .toLowerCase()
    .replace(/[<>:"/\\|?*]+/g, '-')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 50);
  return `${slug || 'spliter-show'}.${PROJECT_FILE_EXTENSION}`;
}

export function serializeProjectFile(
  projectName: string,
  data: SpliterProjectData,
  savedAt: string = new Date().toISOString(),
): string {
  const payload: SpliterProjectFile = {
    format: 'spliter-studio-project',
    schemaVersion: PROJECT_FILE_SCHEMA_VERSION,
    appVersion: APP_VERSION,
    projectName: sanitizeProjectName(projectName),
    savedAt,
    data,
  };
  return JSON.stringify(payload, null, 2);
}

export function parseProjectFile(rawJson: string): ParseProjectResult | ParseProjectError {
  if (typeof rawJson !== 'string' || rawJson.trim().length === 0) {
    return { ok: false, error: 'Project file is empty.' };
  }
  if (rawJson.length > 10 * 1024 * 1024) {
    return { ok: false, error: 'Project file exceeds maximum allowed size (10 MB).' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return { ok: false, error: 'Project file contains invalid JSON.' };
  }

  if (!isRecord(parsed)) {
    return { ok: false, error: 'Project file root must be an object.' };
  }

  if (parsed.format !== 'spliter-studio-project') {
    return { ok: false, error: 'Unrecognized file format (expected spliter-studio-project).' };
  }

  if (parsed.schemaVersion !== PROJECT_FILE_SCHEMA_VERSION) {
    return {
      ok: false,
      error: `Unsupported project schema version: ${String(parsed.schemaVersion)}`,
    };
  }

  const data = parsed.data;
  if (!isRecord(data)) {
    return { ok: false, error: 'Project file is missing data section.' };
  }

  if (!isValidSnapshot(data.program) || !isValidSnapshot(data.preview)) {
    return { ok: false, error: 'Project file has invalid program/preview snapshot.' };
  }

  if (!Array.isArray(data.presets) || !isRecord(data.output)) {
    return { ok: false, error: 'Project file is missing presets or output configuration.' };
  }

  const transitionStyle: TransitionStyle =
    typeof data.transitionStyle === 'string' &&
    VALID_TRANSITIONS.has(data.transitionStyle as TransitionStyle)
      ? (data.transitionStyle as TransitionStyle)
      : 'snappy';

  const project: SpliterProjectFile = {
    format: 'spliter-studio-project',
    schemaVersion: PROJECT_FILE_SCHEMA_VERSION,
    appVersion: typeof parsed.appVersion === 'string' ? parsed.appVersion : APP_VERSION,
    projectName: sanitizeProjectName(
      typeof parsed.projectName === 'string' ? parsed.projectName : 'Untitled Show',
    ),
    savedAt: typeof parsed.savedAt === 'string' ? parsed.savedAt : new Date().toISOString(),
    data: {
      program: data.program,
      preview: data.preview,
      presets: data.presets as ScenePreset[],
      customLayouts: Array.isArray(data.customLayouts)
        ? (data.customLayouts as CustomLayoutTemplate[])
        : [],
      nameplatePresets: Array.isArray(data.nameplatePresets)
        ? (data.nameplatePresets as NameplatePreset[])
        : [],
      voicePresets: Array.isArray(data.voicePresets)
        ? (data.voicePresets as VoiceStatementPreset[])
        : [],
      rundown: Array.isArray(data.rundown) ? (data.rundown as RundownItem[]) : [],
      output: data.output as unknown as OutputSettings,
      transitionStyle,
      directMode: Boolean(data.directMode),
      autoHero: isRecord(data.autoHero)
        ? (data.autoHero as unknown as AutoHeroSettings)
        : {
            enabled: false,
            locked: false,
            threshold: 45,
            holdSeconds: 2,
            cooldownSeconds: 3,
            autoTake: false,
          },
    },
  };

  return { ok: true, project };
}

export function readRecentProjects(): RecentProjectEntry[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(RECENT_PROJECTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is RecentProjectEntry =>
        isRecord(item) && typeof item.name === 'string' && typeof item.savedAt === 'string',
      )
      .slice(0, MAX_RECENT_PROJECTS);
  } catch {
    return [];
  }
}

export function recordRecentProject(entry: RecentProjectEntry): RecentProjectEntry[] {
  const existing = readRecentProjects();
  const deduped = existing.filter(
    (item) =>
      !(item.name === entry.name && (item.path ?? '') === (entry.path ?? '')),
  );
  const next = [entry, ...deduped].slice(0, MAX_RECENT_PROJECTS);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(RECENT_PROJECTS_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors
    }
  }
  return next;
}
