import { createHmac } from 'node:crypto';
import { activePolicy, linkedCandidates } from '../../../shared/leave-configuration/contracts.ts';
import type { Command, ConfigView, Preview, Query, Section } from '../../../shared/leave-configuration/contracts.ts';
import { restOn, type RestSchedule } from '../../../shared/employees/leave-data.ts';
import { hasPermission } from '../../core/permissions/guard.ts';
import type { AuthUser } from '../auth/store.ts';
import { AuthFault } from '../auth/errors.ts';
import { fail } from './validation.ts';

export const basePermissions = {link:'users.manage',annual:'leave.annual.read',routing:'leave.routing.manage',holidays:'leave.annual.read'} as const;
const rights = {link:'users.link_employee',prepare:'leave.annual.prepare',activate:'leave.annual.activate',
  cancel:'leave.annual.activate',routing:'leave.routing.manage',holiday:'leave.holidays.manage',exception:'leave.holidays.exception'} as const;
export function sectionOf(c:Command):Section {
  if(c.kind==='link'||c.kind==='routing')return c.kind;
  return c.kind==='holiday'||c.kind==='exception'?'holidays':'annual';
}
export function queryFor(c:Command):Query {
  return {section:sectionOf(c),userId:c.kind==='link'?c.userId:undefined,
    employeeId:c.kind==='exception'?c.exception.employeeId:undefined};
}
export function canExcept(actor:AuthUser) {
  return hasPermission(actor,'leave.holidays.exception')&&hasPermission(actor,'employees.read');
}
export function authorize(actor:AuthUser,q:Query,c?:Command) {
  if(!hasPermission(actor,basePermissions[q.section]) || (c && !hasPermission(actor,rights[c.kind])))throw new AuthFault('AUTH_FORBIDDEN');
  if ((c?.kind==='prepare'||c?.kind==='activate'||c?.kind==='cancel') && !hasPermission(actor,'leave.types.read')) throw new AuthFault('AUTH_FORBIDDEN');
  if(q.section==='link'){
    if(actor.roleCode!=='system_admin'||!hasPermission(actor,'users.link_employee')||!hasPermission(actor,'employees.read'))throw new AuthFault('AUTH_FORBIDDEN');
    if(actor.id===q.userId && c)fail('self');
  }
  if(q.section==='holidays'&&(q.employeeId||q.search!==undefined)&&!canExcept(actor))throw new AuthFault('AUTH_FORBIDDEN');
}
export type Sources = {view:ConfigView; covered:boolean; targetVersion?:number; hasDecision?:boolean;
  rest:RestSchedule[]; dependent:number; affected:number};
export function review(c:Command,s:Sources,actor:AuthUser,secret:string):Preview {
  const v=s.view;
  if(v.section!==sectionOf(c))fail();
  authorize(actor,queryFor(c),c);
  const result:Preview={token:'',command:c,current:null,previous:null,next:null,from:null,affected:s.affected,conflicts:0,linkedAccounts:[],warnings:[]};
  const period=(date:string,exclude?:string)=>{
    result.from=date;
    result.previous=activePolicy(v.annual,date,exclude);
    result.next=v.annual.filter(r=>r.id!==exclude&&!r.cancelled&&r.effective&&r.effective>date)
      .map(r=>r.effective!).sort()[0]??null;
  };
  switch(c.kind){
    case 'link':{
      const target=v.links.find(r=>r.userId===c.userId);
      if(!target || (c.employeeId && !v.people.some(p=>p.id===c.employeeId)))fail('stale');
      if(actor.id===c.userId)fail('self');
      if(target.employeeId===c.employeeId)fail('invalid');
      if(!c.employeeId&&s.hasDecision)fail('linked');
      result.linkedAccounts=v.candidates.filter(r=>c.employeeId && r.employeeId===c.employeeId && r.id!==c.userId).map(r=>r.username);
      result.affected=result.linkedAccounts.length;
      break;
    }
    case 'routing':{
      if(c.group!=='approvals')break;
      const r=c.routing;
      for(const [role,backup] of [[r.approverRole,r.approverBackup],[r.reviewerRole,r.reviewerBackup]] as const){
        if(!v.roles.some(a=>a.id===role))fail('invalid');
        const eligible=linkedCandidates(v.candidates,role,backup);
        if(backup&&!eligible.fallback)fail('invalidBackup');
        if(!eligible.primary.length&&!eligible.fallback)result.conflicts++;
      }
      break;
    }
    case 'prepare': {
      if(!v.definitions.some(d=>d.id===c.definitionId&&d.eligible))fail('ineligible');
      if(c.id){
        const old=v.annual.find(r=>r.id===c.id);
        if(!old||old.effective||old.cancelled)fail('stale');
        result.current=old;
      }
      result.previous=activePolicy(v.annual,v.today);
      break;
    }
    case 'activate':
    case 'cancel': {
      const row=v.annual.find(r=>r.id===c.id);
      if(!row || row.cancelled || (row.effective && v.today && row.effective<=v.today))fail('stale');
      result.current=row;
      if(!v.today || !s.covered)result.warnings.push('uncovered');
      if(c.kind==='cancel'){
        if(!row.effective)fail('stale');
        period(row.effective,row.id);
      }else{
        const d=v.definitions.find(d=>d.id===row.definitionId);
        if(!d?.eligible || d.version!==row.definition.version)fail('ineligible');
        if(v.annual.some(r=>r.id!==row.id&&!r.cancelled&&r.effective===c.effective))fail('overlap');
        if(c.effective===row.effective)fail('invalid');
        period(c.effective,row.id);
        if(v.today&&c.effective<v.today){
          if(!c.reason)fail('requiredReason');
          // The entitlement ledger and settlement impact calculator are not available yet.
          result.warnings.push('unsupported');
        }
      }
      break;
    }
    case 'holiday':{
      const h=c.holiday;
      if(h.branchId&&!v.branches.some(b=>b.id===h.branchId))fail('invalid');
      const prior=v.holidays.find(a=>a.id===c.id);
      if(c.id&&!prior)fail('stale');
      if(prior&&s.dependent&&(prior.start!==h.start||prior.end!==h.end||prior.branchId!==h.branchId))fail('blocked');
      if(v.holidays.some(a=>a.id!==c.id && a.branchId===h.branchId && a.start===h.start && a.end===h.end &&
        (a.name===h.name||a.nameEn.toLowerCase()===h.nameEn.toLowerCase())))fail('overlap');
      result.conflicts=v.holidays.filter(a=>a.id!==c.id&&(!h.branchId||!a.branchId||a.branchId===h.branchId)&&a.start<=h.end&&a.end>=h.start).length;
      if(!s.covered)result.warnings.push('uncovered');
      break;
    }
    case 'exception':{
      const x=c.exception,person=v.people.find(p=>p.id===x.employeeId);
      if(!person||x.original<person.joined||x.replacement<person.joined)fail('invalid');
      const applies=(b:string|null)=>!b||b===person.branchId;
      const h=v.holidays.find(h=>h.id===x.holidayId);
      if(!h||!applies(h.branchId)||x.original<h.start||x.original>h.end)fail('invalid');
      if(c.id&&!v.exceptions.some(r=>r.id===c.id&&r.employeeId===x.employeeId&&r.holidayId===x.holidayId&&r.original===x.original))fail('stale');
      if(v.exceptions.some(r=>r.id!==c.id&&r.employeeId===x.employeeId&&(r.original===x.original||r.replacement===x.replacement)))fail('overlap');
      if(v.holidays.some(a=>applies(a.branchId)&&a.start<=x.replacement&&x.replacement<=a.end))fail('notWorking');
      const rest=restOn(s.rest,x.replacement);
      if(!rest)result.warnings.push('missingRest');
      else if(rest.days.includes(new Date(x.replacement).getUTCDay()))fail('notWorking');
      if(!s.covered)result.warnings.push('uncovered');
      break;
    }
  }
  const {history,more,...sources}=v;
  result.token=createHmac('sha256',secret).update(JSON.stringify([actor.id,actor.authVersion,result,sources,
    s.rest,s.targetVersion,s.hasDecision,s.dependent])).digest('hex');
  return result;
}
