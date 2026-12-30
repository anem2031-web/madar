import { registeredPages, type PageId } from '../permissions/pages.ts';

export const controls = [
  'file_upload','file_view','file_download','annual_requests','annual_submit','annual_approve','annual_reject','annual_return','annual_resubmit','annual_withdraw',
  'language','menu','submenu','close','logout','tab','link','retry','back','next','previous','save','cancel',
  'apply','resetFilters','refresh','details','edit','confirmDelete','discard','add','select','search','preview',
  'drafts','saveDraft','resumeDraft','deleteDraft','remove','activate','changeRole','disable','resetPassword',
  'linkEmployee','addBranch','renameBranch','addDepartment','renameDepartment','lastWeek','more','signIn','changePassword',
  'timeline','session','filter','expand','collapse','changeStatus','rest','opening','service','annualBalance','annualPreview','agreement','consent','annualPolicy','leaveRouting',
] as const;
export type Control = typeof controls[number];
export const activityKinds = ['open','blocked','click','search','filter','ready','error','slow'] as const;
export type ActivityKind = typeof activityKinds[number];
export const activityActions = activityKinds.map(k => 'activity.' + k);
export type ClientSignal = { page: PageId; kind: ActivityKind; ageMs: number; control?: Control; durationMs?: number; reference?: string };
export type Trace = {
  page?: PageId; session?: string; ip?: string;
  browser?: 'Edge' | 'Chrome' | 'Firefox' | 'Safari' | 'Other';
  device?: 'Android' | 'iOS' | 'Desktop' | 'Other';
  durationMs?: number; control?: Control; reference?: string;
};
export const isPageId = (value: unknown): value is PageId => registeredPages.some(p => p.id === value);
export const isControl = (value: unknown): value is Control => typeof value === 'string' && (controls as readonly string[]).includes(value);
export const sessionPattern = /^[0-9a-f]{32}$/;
export const durationLimit = 600_000;
export const batchLimit = 16;
export const maxAge = 30_000;
export const slowMs = 1000;
