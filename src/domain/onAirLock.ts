export type StudioActionKind =
  | 'take'
  | 'toggleLowerThird'
  | 'pushNames'
  | 'nextCue'
  | 'audioMute'
  | 'audioMode'
  | 'autoHeroLock'
  | 'loadPreset'
  | 'setHeroSlot'
  | 'deleteSlot'
  | 'deletePreset'
  | 'deleteCustomLayout'
  | 'deleteNameplatePreset'
  | 'deleteVoicePreset'
  | 'updateGeometry'
  | 'updateOutput'
  | 'setMaxHosts'
  | 'clearChannel'
  | 'importProject'
  | 'importSnapshot';

const BLOCKED_WHILE_ON_AIR_LOCK = new Set<StudioActionKind>([
  'deleteSlot',
  'deletePreset',
  'deleteCustomLayout',
  'deleteNameplatePreset',
  'deleteVoicePreset',
  'updateGeometry',
  'updateOutput',
  'setMaxHosts',
  'clearChannel',
  'importProject',
  'importSnapshot',
]);

export function isActionAllowedUnderOnAirLock(
  onAirLocked: boolean,
  action: StudioActionKind,
): boolean {
  if (!onAirLocked) return true;
  return !BLOCKED_WHILE_ON_AIR_LOCK.has(action);
}

export function getOnAirLockBlockedReason(action: StudioActionKind): string {
  switch (action) {
    case 'deleteSlot':
      return 'تم حظر حذف المصدر لأن قفل وضع الهواء مفعّل';
    case 'deletePreset':
    case 'deleteCustomLayout':
    case 'deleteNameplatePreset':
    case 'deleteVoicePreset':
      return 'تم حظر الحذف لأن قفل وضع الهواء مفعّل';
    case 'updateGeometry':
    case 'updateOutput':
    case 'setMaxHosts':
      return 'تم حظر تعديل إعدادات الشاشة والقناة أثناء قفل الهواء';
    case 'clearChannel':
      return 'تم حظر مسح القناة أثناء قفل الهواء';
    case 'importProject':
    case 'importSnapshot':
      return 'تم حظر استبدال المشروع أثناء قفل الهواء';
    default:
      return 'الإجراء مقفول أثناء البث';
  }
}
