import {randomUUID} from 'node:crypto';
import {expect,test} from 'vitest';
import {initialRolePermissions} from '../../../shared/permissions/catalog.ts';
import {activePolicy,linkedCandidates,type Command,type RoutingCommand} from '../../../shared/leave-configuration/contracts.ts';
import {emptyLeavePolicy} from '../../../shared/leave-center/contracts.ts';
import type {AuthUser} from '../auth/store.ts';
import {AuthFault} from '../auth/errors.ts';
import {authorize,queryFor,review,type Sources} from './policy.ts';
import {projectDefinition} from './snapshot.ts';
import {commandInput,queryInput,saveInput,InvalidConfiguration} from './validation.ts';

const id=randomUUID(),employeeId=randomUUID(),other=randomUUID(),roleId=randomUUID(),holidayId=randomUUID();
const user=(roleCode:keyof typeof initialRolePermissions):AuthUser=>({id:randomUUID(),username:'test',
  accountStatus:'active',passwordHash:'',authVersion:1,mustChangePassword:false,roleId,roleCode,
  rolePermissions:[...initialRolePermissions[roleCode]],overrides:[]});
const admin=user('system_admin'),hr=user('hr');
const definition={id,name:'سنوية',nameEn:'Annual',version:1,eligible:true,annual:'21',senior:'30'};
const rules={count:'working',evidence:'optional',divisor:'actual'} as const;
const draft={id,definitionId:id,definition,rules,cancelled:false,effective:null,version:1};
const prepare:Command={kind:'prepare',id:null,definitionId:id,rules};
const activate:Command={kind:'activate',id,effective:'2026-12-21',reason:''};
const holiday={name:'مناسبة',nameEn:'Holiday',id:holidayId,start:'2026-12-20',end:'2026-12-21',branchId:null,version:1};
const exception={employeeId,holidayId,original:holiday.start,replacement:'2026-12-22',start:holiday.start,end:null,reason:'test'};
const change:Command={kind:'exception',id:null,exception};
const person={id:employeeId,name:'test',nameEn:null,branchId:other,number:'01',branch:'A',joined:'2025-12-01'};
const routing={approverRole:roleId,reviewerRole:roleId,approverBackup:null,reviewerBackup:null,scope:'new'} as const;
function sources(section:Sources['view']['section']='annual'):Sources {
  return {covered:true,rest:[{start:'2026-12-01',end:null,days:[5],reason:'weekly'}],affected:1,dependent:0,
    view:{section,revision:1,clockRevision:1,today:'2026-12-18',people:[person],candidates:[],roles:[{id:roleId,code:'hr'}],
      routing:null,definitions:[definition],annual:[draft],branches:[],holidays:[holiday],exceptions:[],
      links:[{userId:other,username:'test',employeeId,authVersion:1}],history:[],more:false}};
}
test('the page grant alone does not grant writes, searches or identity management',()=>{
  expect(()=>authorize(hr,queryFor(activate),activate)).toThrow(AuthFault);
  expect(()=>authorize(admin,queryFor(prepare),prepare)).toThrow(AuthFault);
  expect(()=>authorize(admin,{section:'holidays',search:''})).toThrow(AuthFault);
  expect(()=>authorize({...hr,rolePermissions:admin.rolePermissions},{section:'link',userId:other})).toThrow(AuthFault);
  expect(()=>authorize({...admin,overrides:[{permissionCode:'users.link_employee',effect:'deny'}]},{section:'link',userId:other})).toThrow(AuthFault);
  expect(()=>authorize({...hr,overrides:[{permissionCode:'leave.annual.activate',effect:'grant'}]},queryFor(activate),activate)).not.toThrow();
});
test('self re-link and unlink of a decision holder are refused',()=>{
  const link={kind:'link',userId:admin.id,employeeId:null,reason:'test'} as const;
  expect(()=>review(link,sources('link'),admin,'x')).toThrow('self');
  const s=sources('link');s.hasDecision=true;
  expect(()=>review({...link,userId:other},s,admin,'x')).toThrow('linked');
  s.hasDecision=false;
  expect(review({...link,userId:other},s,admin,'x').warnings).toEqual([]);
});
test('exclude every account of a beneficiary, including a backup, and inactive or unlinked accounts',()=>{
  const a={id,roleId,active:true,employeeId,username:'one'};
  const accounts=[a,{...a,id:other},{...a,employeeId:null},{...a,employeeId:other,active:false}];
  expect(linkedCandidates(accounts,roleId,other,employeeId)).toEqual({primary:[],fallback:null});
  const backup={...a,id:randomUUID(),employeeId:other,roleId:randomUUID()};
  expect(linkedCandidates([...accounts,backup],roleId,backup.id,employeeId)).toEqual({primary:[],fallback:backup});
});
test('routing reports both missing assignments and refuses an unlinked backup',()=>{
  const s=sources('routing');
  expect(review({kind:'routing',group:'approvals',routing},s,admin,'x').conflicts).toBe(2);
  expect(()=>review({kind:'routing',group:'approvals',routing:{...routing,reviewerBackup:id}},s,admin,'x')).toThrow('invalidBackup');
});
test('only eligible paid annual definitions pass preparation',()=>{
  const policyJson={...emptyLeavePolicy(),balanceEffect:'annual' as const,annualEntitlementDays:'21',annualEntitlementAfterFiveYearsDays:'30'};
  const row={...definition,policyJson,state:'draft' as const,createdAt:'',createdBy:'',updatedAt:'',updatedBy:''};
  expect(projectDefinition(row).eligible).toBe(true);
  for(const rule of [{annualEntitlementDays:'20'},{annualEntitlementAfterFiveYearsDays:null},{requiresApproval:false},
    {payMode:'unpaid' as const},{includeWorkerCosts:true}]){
    expect(projectDefinition({...row,policyJson:{...policyJson,...rule}}).eligible).toBe(false);
  }
  const s=sources();s.view.definitions=[];
  expect(()=>review(prepare,s,hr,'x')).toThrow('ineligible');
});
test('previews bind actor, command, source revision, employee schedule and operational day',()=>{
  const s=sources('holidays');
  const token=review(change,s,hr,'x').token;
  expect(review(change,s,hr,'x').token).toBe(token);
  expect(review(change,s,user('hr'),'x').token).not.toBe(token);
  expect(review({...change,exception:{...exception,reason:'other'}},s,hr,'x').token).not.toBe(token);
  s.rest[0].days=[6];expect(review(change,s,hr,'x').token).not.toBe(token);
  s.rest[0].days=[5];s.view.clockRevision++;expect(review(change,s,hr,'x').token).not.toBe(token);
  s.view.clockRevision--;s.view.today='2026-12-19';expect(review(change,s,hr,'x').token).not.toBe(token);
});
test('scheduled change has an exclusive next boundary, no early activation or duplicate date',()=>{
  const s=sources();
  const prior={...draft,id:other,effective:'2026-12-18'},next={...draft,id:randomUUID(),effective:'2027-01-01'};
  s.view.annual.push(prior,next);
  expect(activePolicy(s.view.annual,'2026-12-31')).toBe(prior);
  expect(activePolicy(s.view.annual,next.effective)).toBe(next);
  expect(review(activate,s,admin,'x')).toMatchObject({previous:prior,next:next.effective,warnings:[]});
  expect(()=>review({...activate,effective:next.effective},s,admin,'x')).toThrow('overlap');
  expect(review({kind:'cancel',id:next.id,reason:'test'},s,admin,'x').previous).toBe(prior);
  expect(()=>review({kind:'cancel',id:prior.id,reason:'test'},s,admin,'x')).toThrow('stale');
});
test('retroactivity cannot bypass required reason, coverage or unavailable impacts',()=>{
  const s=sources(),past={...activate,effective:'2026-12-17'};
  expect(()=>review(past,s,admin,'x')).toThrow('requiredReason');
  s.covered=false;
  expect(review({...past,reason:'test'},s,admin,'x').warnings).toEqual(['uncovered','unsupported']);
  s.view.definitions=[{...definition,version:2}];
  expect(()=>review(activate,s,admin,'x')).toThrow('ineligible');
});
test('official holiday changes preserve existing exceptions',()=>{
  const s=sources('holidays');s.dependent=1;
  expect(()=>review({kind:'holiday',id:holidayId,holiday:{...holiday,end:holiday.start}},s,admin,'x')).toThrow('blocked');
  expect(()=>review({kind:'holiday',id:null,holiday},s,admin,'x')).toThrow('overlap');
});
test('replacement date checks rest, temporary changes, official holidays, branch and duplicates',()=>{
  const s=sources('holidays');
  expect(review(change,s,hr,'x').warnings).toEqual([]);
  s.rest=[];expect(review(change,s,hr,'x').warnings).toEqual(['missingRest']);
  s.rest=[{start:holiday.start,end:'2026-12-25',days:[2],reason:'temporary'}];
  expect(()=>review(change,s,hr,'x')).toThrow('notWorking');
  expect(()=>review({...change,exception:{...exception,replacement:holiday.end}},s,hr,'x')).toThrow('notWorking');
  s.view.exceptions=[{...exception,id,version:1}];expect(()=>review(change,s,hr,'x')).toThrow('overlap');
  s.view.holidays=[{...holiday,branchId:randomUUID()}];expect(()=>review(change,s,hr,'x')).toThrow('invalid');
});
test('strict parsing rejects malformed dates, settings, secrets and unsupported query scopes',()=>{
  for(const value of [{...activate,effective:'2026-02-29'},{...activate,roleId},{...prepare,rules:{...rules,evidence:'invalid'}},
    {kind:'routing',group:'followUp',routing:{completionDays:5,reminderDays:5}},{...change,exception:{...exception,start:'2026-12-23'}}]){
    expect(()=>commandInput(value)).toThrow(InvalidConfiguration);
  }
  expect(()=>queryInput({section:'annual',search:''})).toThrow(InvalidConfiguration);
  expect(()=>saveInput({command:activate,revision:0,operationId:id,token:'a'.repeat(64),currentPassword:'extra'})).toThrow(InvalidConfiguration);
  expect(commandInput({kind:'routing',group:'approvals',routing})).toEqual({kind:'routing',group:'approvals',routing});
});

test('groups are independent, strictly validated and included in the preview token',()=>{
  const inputs:RoutingCommand[]=[
    {kind:'routing',group:'changes',routing:{allowChange:false,allowCancellation:true}},
    {kind:'routing',group:'followUp',routing:{completionDays:7,reminderDays:2}},
    {kind:'routing',group:'retroactive',routing:{retro:'limited',retroDays:30,retroCount:'calendar'}},
  ];
  const state=sources('routing');
  state.view.roles=[];
  const tokens=inputs.map(c=>{
    expect(commandInput(c)).toEqual(c);
    const result=review(c,state,admin,'x');
    expect(result.conflicts).toBe(0);
    expect(()=>review(c,{...state}, {...admin,rolePermissions:[],overrides:[]},'x')).toThrow(AuthFault);
    return result.token;
  });
  expect(new Set(tokens).size).toBe(3);
  for(const wrong of [{...inputs[2].routing,retroDays:0},{...inputs[2].routing,retroCount:undefined},
    {...inputs[2].routing,allowCancellation:true},{...inputs[2].routing,approverRole:roleId},{}]){
    expect(()=>commandInput({...inputs[2],routing:wrong})).toThrow(InvalidConfiguration);
  }
  expect(()=>commandInput({kind:'routing',routing})).toThrow(InvalidConfiguration);
});
