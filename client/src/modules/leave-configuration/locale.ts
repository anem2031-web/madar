import { arConfig } from '../../../../shared/i18n/ar/leave-configuration.ts';
import { enConfig } from '../../../../shared/i18n/en/leave-configuration.ts';
export type Labels = Record<keyof typeof arConfig,string>;
export const configLabels = {ar:arConfig,en:enConfig} satisfies Record<'ar'|'en',Labels>;
