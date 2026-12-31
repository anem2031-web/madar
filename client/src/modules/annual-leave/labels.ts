import ar from '../../../../shared/i18n/ar/permission-overrides.ts';
import en from '../../../../shared/i18n/en/permission-overrides.ts';
import type {Language} from '../../i18n/locale.ts';

export function approverLabel(language:Language,code:string|undefined,name:string){
  const labels=language==='ar'?ar:en;
  return code==='system_admin'?labels.adminRole:code==='hr'?labels.hrRole:name;
}
