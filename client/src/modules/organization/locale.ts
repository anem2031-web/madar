import ar from '../../../../shared/i18n/ar/organization.ts';
import en from '../../../../shared/i18n/en/organization.ts';
import type { Language } from '../../i18n/locale.ts';
import type { Branch } from '../../../../shared/organization/contracts.ts';

export type OrganizationLabels = Record<keyof typeof ar, string>;
export const organizationMessages: Record<Language, OrganizationLabels> = { ar, en };

export function organizationName(value: Pick<Branch, 'name' | 'nameEn'>, language: Language): string {
  return language === 'en' && value.nameEn?.trim() ? value.nameEn : value.name;
}
