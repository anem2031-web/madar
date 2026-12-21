import type { Command, ConfigView, Person, Query } from '../../../../shared/leave-configuration/contracts.ts';
import type { Language } from '../../i18n/locale.ts';
import type { Labels } from './locale.ts';

export type Editor = {
  v: ConfigView;
  l: Labels;
  lang: Language;
  permissions: readonly string[];
  preview: (command: Command) => void;
  find: (filter: Pick<Query, 'search'|'employeeId'>) => void;
};
export const display = (r: {name:string; nameEn:string|null}, lang:Language) => lang==='en' && r.nameEn || r.name;
export const person = (p:Person,lang:Language) => [p.number,display(p,lang),lang==='en' && p.branchEn || p.branch].join(' · ');
export const fields = (form:HTMLFormElement) => {
  const data = new FormData(form);
  return (key:string) => String(data.get(key) ?? '').trim();
};
export const role = (v:ConfigView,l:Labels,id:string) => {
  const code = v.roles.find(r=>r.id===id)?.code;
  return code==='hr'||code==='system_admin'?l[code]:code??'—';
};
