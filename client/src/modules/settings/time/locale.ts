import ar from '../../../../../shared/i18n/ar/time-settings.ts';
import en from '../../../../../shared/i18n/en/time-settings.ts';
import type { Language } from '../../../i18n/locale.ts';

export type TimeLabels = typeof ar;
export const timeSettingsMessages: Record<Language, TimeLabels> = { ar, en };

export function timeFailure(code: string, labels: TimeLabels) {
  if (code === 'AUTH_CSRF') return labels.AUTH_REQUIRED;
  return Object.hasOwn(labels, code) ? labels[code as keyof TimeLabels] : labels.TIME_SETTINGS_UNAVAILABLE;
}
