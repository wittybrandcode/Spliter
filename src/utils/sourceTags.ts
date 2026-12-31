import { Film, Layers, User, UserCheck } from 'lucide-react';
import { SlotConfig, SourceTag } from '../types';

export interface SourceTagMeta {
  id: SourceTag;
  label: string;
  shortLabel: string;
  title: string;
  Icon: typeof UserCheck;
  badgeClass: string;
  activeKeyClass: string;
}

export const SOURCE_TAG_ORDER: SourceTag[] = ['host', 'guest', 'graphics', 'video'];

export const SOURCE_TAG_META: Record<SourceTag, SourceTagMeta> = {
  host: {
    id: 'host',
    label: 'مقدم',
    shortLabel: 'HOST',
    title: 'مقدم (Host)',
    Icon: UserCheck,
    badgeClass: 'bg-[#eab308] text-[#07090d]',
    activeKeyClass: 'bg-[#eab308] text-[#07090d]',
  },
  guest: {
    id: 'guest',
    label: 'ضيف',
    shortLabel: 'GUEST',
    title: 'ضيف (Guest)',
    Icon: User,
    badgeClass: 'bg-transparent text-[#9aa5b8]',
    activeKeyClass: 'bg-[#334155] text-white',
  },
  graphics: {
    id: 'graphics',
    label: 'جرافيكس',
    shortLabel: 'GFX',
    title: 'جرافيكس (Graphics)',
    Icon: Layers,
    badgeClass: 'bg-transparent text-[#cbd5e1]',
    activeKeyClass: 'bg-[#334155] text-white',
  },
  video: {
    id: 'video',
    label: 'فيديو',
    shortLabel: 'VID',
    title: 'فيديو (Video)',
    Icon: Film,
    badgeClass: 'bg-transparent text-[#cbd5e1]',
    activeKeyClass: 'bg-[#334155] text-white',
  },
};

export function resolveSlotTag(slot: SlotConfig, activeHostIds: number[]): SourceTag {
  if (activeHostIds.includes(slot.id)) return 'host';
  if (slot.sourceTag && slot.sourceTag !== 'host') return slot.sourceTag;
  if (slot.sourceType === 'screen') return 'graphics';
  return 'guest';
}
