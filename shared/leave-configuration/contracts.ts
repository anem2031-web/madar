export const countModes = ['calendar','working'] as const;
export const evidenceModes = ['optional','none','submission','approval'] as const;
export type AnnualRules = {
  count: typeof countModes[number]; divisor: 'actual' | 'fixed30';
  evidence: typeof evidenceModes[number];
};
export type Definition = { id:string; name:string; nameEn:string; version:number;
  annual:string | null; senior:string | null; eligible:boolean };
export type Annual = { id:string; definitionId:string; definition:Definition; rules:AnnualRules;
  effective:string|null; cancelled:boolean; version:number };
export type RoutingFields = {
  approverRole:string; reviewerRole:string; approverBackup:string|null; reviewerBackup:string|null;
  scope:'new'|'pending'; allowChange:boolean; allowCancellation:boolean;
  retro:'never'|'limited'|'unlimited'; retroDays:number|null; retroCount:AnnualRules['count'];
  completionDays:number; reminderDays:number;
};
export type Routing = Partial<RoutingFields>;
export const routingKeys = {
  approvals:['approverRole','reviewerRole','approverBackup','reviewerBackup','scope'],
  changes:['allowChange','allowCancellation'],
  retroactive:['retro','retroDays','retroCount'],
  followUp:['completionDays','reminderDays'],
} as const satisfies Record<string,readonly (keyof RoutingFields)[]>;
export type RoutingGroup = keyof typeof routingKeys;
export type RoutingCommand = {
  [G in RoutingGroup]: {kind:'routing';group:G;routing:Pick<RoutingFields,typeof routingKeys[G][number]>}
}[RoutingGroup];
export function routingPart(value:Routing|null,group:RoutingGroup):Routing|null {
  const keys=routingKeys[group];
  if(!value||!keys.every(k=>value[k]!==undefined))return null;
  return Object.fromEntries(keys.map(k=>[k,value[k]]));
}
export type HolidayFields = {name:string; nameEn:string; start:string; end:string; branchId:string|null};
export type Holiday = HolidayFields & {id:string; version:number};
export type ExceptionFields = {employeeId:string; holidayId:string; original:string; replacement:string;
  start:string; end:string|null; reason:string};
export type Exception = ExceptionFields & {id:string; version:number};
export type Command =
  | {kind:'link'; userId:string; employeeId:string|null; reason:string}
  | {kind:'prepare'; id:string|null; definitionId:string; rules:AnnualRules}
  | {kind:'activate'; id:string; effective:string; reason:string}
  | {kind:'cancel'; id:string; reason:string}
  | RoutingCommand
  | {kind:'holiday'; id:string|null; holiday:HolidayFields}
  | {kind:'exception'; id:string|null; exception:ExceptionFields};
export type Section = 'link'|'annual'|'routing'|'holidays';
export type Query = {section:Section; userId?:string; employeeId?:string; search?:string; before?:number};
export type Person = {id:string; number:string; name:string; nameEn:string|null; branch:string; branchEn?:string|null; branchId:string; joined:string};
export type Candidate = {id:string; username:string; roleId:string; employeeId:string|null; active:boolean};
export type AuditLine = {group?:RoutingGroup; revision:number; kind:Command['kind']; at:string; by:string; reason:string;
  before:string|null; after:string|null};
export type ConfigView = {
  section:Section; revision:number; clockRevision:number; today:string|null;
  people:Person[]; candidates:Candidate[]; roles:{id:string;code:string}[];
  routing:Routing|null; definitions:Definition[]; annual:Annual[];
  branches:{id:string;name:string;nameEn:string|null}[]; holidays:Holiday[]; exceptions:Exception[];
  links:{userId:string; username:string; employeeId:string|null; authVersion:number}[];
  history:AuditLine[]; more:boolean;
};
export type Problem = 'invalid'|'stale'|'self'|'linked'|'blocked'|'overlap'|'uncovered'|'requiredReason'
  | 'ineligible'|'invalidBackup'|'reservedReplacement'|'missingRest'|'notWorking'|'unsupported'|'busy';
export type Result<T> = {ok:true; value:T}|{ok:false; problem:Problem};
export type PreviewInput = {command:Command; revision:number};
export type SaveInput = PreviewInput & {token:string; operationId:string; currentPassword?:string};
export type Preview = {token:string; command:Command; current:Annual|null; previous:Annual|null;
  next:string|null; from:string|null; affected:number; conflicts:number; linkedAccounts:string[]; warnings:Problem[]};
export type Receipt = {id:string; revision:number};
export function activePolicy(rows:Annual[],day:string|null,exclude?:string) {
  return rows.filter(r=>r.id!==exclude && !r.cancelled && day && r.effective && r.effective<=day)
    .sort((a,b)=>b.effective!.localeCompare(a.effective!))[0] ?? null;
}
export function linkedCandidates(candidates:Candidate[],role:string,backup:string|null,employeeId?:string) {
  const linked = candidates.filter(c=>c.active && c.employeeId && c.employeeId!==employeeId);
  const primary = linked.filter(c=>c.roleId===role);
  return {primary, fallback:linked.find(c=>c.id===backup)??null};
}
