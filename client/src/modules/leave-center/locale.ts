import ar from '../../../../shared/i18n/ar/leave-center.ts';
import en from '../../../../shared/i18n/en/leave-center.ts';
import type { Language } from '../../i18n/locale.ts';
export type LeaveCenterLabels = Record<keyof typeof ar, string>;
export const leaveCenterMessages: Record<Language, LeaveCenterLabels> = { ar, en };

export function leaveTypeName(value: { name: string; nameEn: string }, language: Language) {
  return language === 'en' ? value.nameEn : value.name;
}
