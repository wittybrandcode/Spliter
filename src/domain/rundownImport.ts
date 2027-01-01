/**
 * Pure CSV & JSON Rundown / Cue List importer & exporter for newsroom workflows (NRCS/MOS prep).
 * Zero DOM/I/O dependencies. Enforces bounded item counts, control-char stripping,
 * displayMode allowlists, and CSV formula-injection neutralization on export.
 */

export type AllowedRundownDisplayMode =
  | 'both'
  | 'badge-only'
  | 'identity-only'
  | 'voice-statement';

export interface ParsedRundownCue {
  title: string;
  note?: string;
  name?: string;
  role?: string;
  location?: string;
  displayMode?: AllowedRundownDisplayMode;
  presetId?: string | null;
  autoOutSeconds?: number;
}

export interface RundownImportResult {
  ok: true;
  format: 'csv' | 'json';
  items: ParsedRundownCue[];
  warnings: string[];
}

export interface RundownImportError {
  ok: false;
  error: string;
}

const MAX_IMPORT_ITEMS = 200;
const MAX_FIELD_LEN = 120;
const ALLOWED_DISPLAY_MODES = new Set<AllowedRundownDisplayMode>([
  'both',
  'badge-only',
  'identity-only',
  'voice-statement',
]);

function stripControls(value: unknown, maxLen = MAX_FIELD_LEN): string {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function normalizeDisplayMode(raw: unknown): AllowedRundownDisplayMode | undefined {
  const clean = stripControls(raw, 32).toLowerCase() as AllowedRundownDisplayMode;
  return ALLOWED_DISPLAY_MODES.has(clean) ? clean : undefined;
}

function normalizeAutoOut(raw: unknown): number | undefined {
  if (raw === '' || raw === null || raw === undefined) return undefined;
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 0) return undefined;
  return Math.min(120, Math.round(num));
}

/**
 * Neutralizes spreadsheet formula injection (CWE-1236) on exported CSV cells.
 */
export function neutralizeCsvCell(raw: unknown): string {
  const text = String(raw ?? '').replace(/\r?\n/g, ' ');
  const neutralized = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  if (/[",]/.test(neutralized)) {
    return `"${neutralized.replace(/"/g, '""')}"`;
  }
  return neutralized;
}

/**
 * RFC-4180-compatible CSV parser handling quoted fields, escaped quotes (""),
 * UTF-8 BOM stripping, and CRLF/LF newlines.
 */
function parseCsvRows(input: string): string[][] {
  const text = input.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else if (ch === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }

  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }

  return rows.filter((r) => r.some((c) => c.trim().length > 0));
}

function mapCueRecord(rec: Record<string, unknown>, fallbackIndex: number): ParsedRundownCue | null {
  const title =
    stripControls(rec.title ?? rec.cue ?? rec.heading ?? rec.slug ?? rec.name, MAX_FIELD_LEN) ||
    `فقرة ${fallbackIndex + 1}`;
  const note = stripControls(rec.note ?? rec.notes ?? rec.description, 240);
  const name = stripControls(rec.name ?? rec.guest ?? rec.speaker, 80);
  const role = stripControls(rec.role ?? rec.subtitle ?? rec.job, 80);
  const location = stripControls(rec.location ?? rec.city ?? rec.place, 64);
  const presetRaw = stripControls(rec.presetId ?? rec.preset, 64);
  const displayMode = normalizeDisplayMode(rec.displayMode ?? rec.mode);
  const autoOutSeconds = normalizeAutoOut(rec.autoOutSeconds ?? rec.autoOut);

  return {
    title,
    ...(note ? { note } : {}),
    ...(name ? { name } : {}),
    ...(role ? { role } : {}),
    ...(location ? { location } : {}),
    ...(displayMode ? { displayMode } : {}),
    ...(presetRaw ? { presetId: presetRaw } : { presetId: null }),
    ...(autoOutSeconds !== undefined ? { autoOutSeconds } : {}),
  };
}

export function parseRundownCsv(rawText: string): RundownImportResult | RundownImportError {
  if (!rawText || !rawText.trim()) {
    return { ok: false, error: 'ملف CSV فارغ.' };
  }
  const rows = parseCsvRows(rawText);
  if (rows.length < 2) {
    return { ok: false, error: 'يجب أن يحتوي ملف CSV على صف عناوين وصف واحد على الأقل للفقرات.' };
  }

  const headers = rows[0].map((h) => stripControls(h, 48).toLowerCase());
  const warnings: string[] = [];
  const dataRows = rows.slice(1);
  if (dataRows.length > MAX_IMPORT_ITEMS) {
    warnings.push(`تم استيراد أول ${MAX_IMPORT_ITEMS} فقرة فقط من أصل ${dataRows.length}.`);
  }

  const items: ParsedRundownCue[] = [];
  for (let i = 0; i < Math.min(dataRows.length, MAX_IMPORT_ITEMS); i += 1) {
    const cells = dataRows[i];
    const record: Record<string, unknown> = {};
    headers.forEach((h, colIdx) => {
      if (h) record[h] = cells[colIdx] ?? '';
    });
    const normalizedRecord: Record<string, unknown> = {
      ...record,
      presetId: record.presetid ?? record.presetId ?? record.preset,
      displayMode: record.displaymode ?? record.displayMode ?? record.mode,
      autoOutSeconds: record.autooutseconds ?? record.autoOutSeconds ?? record.autoout ?? record.autoOut,
    };
    const cue = mapCueRecord(normalizedRecord, i);
    if (cue) items.push(cue);
  }

  if (items.length === 0) {
    return { ok: false, error: 'لم يتم العثور على فقرات صالحة في ملف CSV.' };
  }

  return { ok: true, format: 'csv', items, warnings };
}

export function parseRundownJson(rawText: string): RundownImportResult | RundownImportError {
  if (!rawText || !rawText.trim()) {
    return { ok: false, error: 'ملف JSON فارغ.' };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText.replace(/^\uFEFF/, ''));
  } catch {
    return { ok: false, error: 'صيغة ملف JSON غير صالحة.' };
  }

  const list = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object' && Array.isArray((parsed as { items?: unknown }).items)
      ? (parsed as { items: unknown[] }).items
      : parsed && typeof parsed === 'object' && Array.isArray((parsed as { rundown?: unknown }).rundown)
        ? (parsed as { rundown: unknown[] }).rundown
        : null;

  if (!list) {
    return { ok: false, error: 'يجب أن يحتوي ملف JSON على مصفوفة فقرات أو حقل items.' };
  }

  const warnings: string[] = [];
  if (list.length > MAX_IMPORT_ITEMS) {
    warnings.push(`تم استيراد أول ${MAX_IMPORT_ITEMS} فقرة فقط من أصل ${list.length}.`);
  }

  const items: ParsedRundownCue[] = [];
  for (let i = 0; i < Math.min(list.length, MAX_IMPORT_ITEMS); i += 1) {
    const entry = list[i];
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      warnings.push(`تم تجاهل العنصر رقم ${i + 1} لأنه ليس كائناً صالحاً.`);
      continue;
    }
    const cue = mapCueRecord(entry as Record<string, unknown>, i);
    if (cue) items.push(cue);
  }

  if (items.length === 0) {
    return { ok: false, error: 'لم يتم العثور على فقرات صالحة في ملف JSON.' };
  }

  return { ok: true, format: 'json', items, warnings };
}

export function parseRundownImport(
  rawText: string,
  filenameHint = '',
): RundownImportResult | RundownImportError {
  const trimmed = rawText.replace(/^\uFEFF/, '').trim();
  const hint = filenameHint.toLowerCase();
  if (hint.endsWith('.json') || trimmed.startsWith('[') || trimmed.startsWith('{')) {
    return parseRundownJson(rawText);
  }
  return parseRundownCsv(rawText);
}

export interface ExportableRundownItem {
  title: string;
  presetId?: string | null;
  note?: string;
  snapshot?: {
    slots?: Array<{
      name?: string;
      role?: string;
      locationText?: string;
      displayMode?: string;
      autoOutSeconds?: number;
      enabled?: boolean;
    }>;
  };
}

export function exportRundownCsv(items: ExportableRundownItem[]): string {
  const header = ['title', 'name', 'role', 'location', 'displayMode', 'presetId', 'autoOutSeconds', 'note'];
  const lines = [header.join(',')];

  for (const item of items) {
    const leadSlot =
      item.snapshot?.slots?.find((s) => s.enabled) ?? item.snapshot?.slots?.[0];
    const row = [
      item.title,
      leadSlot?.name ?? '',
      leadSlot?.role ?? '',
      leadSlot?.locationText ?? '',
      leadSlot?.displayMode ?? '',
      item.presetId ?? '',
      typeof leadSlot?.autoOutSeconds === 'number' ? String(leadSlot.autoOutSeconds) : '',
      item.note ?? '',
    ].map(neutralizeCsvCell);
    lines.push(row.join(','));
  }

  return lines.join('\r\n');
}
