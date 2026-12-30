import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {test,expect,vi} from 'vitest';
import {rights,type Change,type Operation} from '../../../shared/annual-leave/workflow.ts';
import {initialRolePermissions,permissionCodes} from '../../../shared/permissions/catalog.ts';
import {annualEntries,leaveRequests,requestSteps,cases,leaveFiles} from '../../../database/schema/index.ts';
import type {DatabaseTransaction} from '../../core/database/connection.ts';
import type {AuthUser} from '../auth/store.ts';
import type {Inputs} from '../annual-leave/engine.ts';
import {Days} from '../annual-leave/math.ts';
import {issue,readBalance} from '../annual-leave/service.ts';
import {eligible,canAct} from './routing.ts';
import {allocate,validate,total} from './policy.ts';
import {held,type RecordRow} from './records.ts';
import {commit,prepare} from './decision.ts';
import {referAnnualShortfall} from '../settlements/annual.ts';

vi.mock('../annual-leave/repository.ts',()=>({snapshot:(tx:{view:unknown})=>tx.view}));
vi.mock('./routing.ts',async original=>({...await original<typeof import('./routing.ts')>(),candidates:(tx:{people:unknown})=>tx.people}));
vi.mock('../../core/numbering/issue.ts',()=>({issueNumber:async()=>({id:randomUUID(),formattedNumber:'Lev-2026-0001'})}));
vi.mock('../settlements/annual.ts',()=>({referAnnualShortfall:vi.fn()}));

test('preserves unexpected transaction errors and classifies nested conflicts',()=>{
  const error=new Error('transaction failed',{cause:new Error('driver failure')});
  expect(()=>issue(error)).toThrow(error);
  expect(issue({cause:{errno:1213}})).toBe('stale');
});

function fixture(amount='7'){
  const employeeId=randomUUID(),roleId=randomUUID(),id=randomUUID(),policyId=randomUUID();
  const user={id,roleId,roleCode:'hr',rolePermissions:[...permissionCodes],overrides:[]} as unknown as AuthUser;
  const today='2026-12-01',now=new Date(today),secret='test';
  const s:Inputs={joined:today,today,branchId:'branch',clocks:[{effectiveDate:today,calendarKind:'gregorian',revision:1}],
    status:[{status:'active',start:today,reference:''}],rest:[{days:[5],start:today,end:null,reason:''}],service:[],
    opening:{mode:'verified',through:'2026-11-30',amount,matched:true,bookings:[],reference:'',sources:[]},
    agreements:[],holidays:[],holidayIds:[],exceptions:[],routing:{completionDays:5,reminderDays:1},
    policies:[{id:policyId,definitionId:'d',definition:{id:'d',version:1,name:'Annual',nameEn:'Annual',eligible:true,annual:'21',senior:'30'},
      rules:{count:'calendar',divisor:'actual',evidence:'none'},effective:today,cancelled:false,version:1}]};
  const view={s,requests:[] as RecordRow[],routing:{approverRole:roleId,options:s.routing},clock:{day:today,asOf:today,next:null,revision:1},
    entries:[],changes:[],revision:'a'.repeat(64),setting:{revision:0,required:true}};
  const people=[{id,roleId,employeeId:randomUUID(),canApprove:true}];
  let request:RecordRow['request'];
  const ledger:unknown[]=[];
  const attached:{id:string}[]=[];
  const latest:{id:string}[]=[];
  const tx={view,people,select:()=>({from:(table:unknown)=>({where:()=>table===cases?Object.assign([],{for:()=>[]}):table===leaveFiles?
    {orderBy:()=>Object.assign([...attached],{for:()=>[...attached,...latest]})}:[{name:'HR'}]})}),
    update:()=>({set:(value:object)=>({where:()=>{request={...request,...value};return [{affectedRows:1}]}})}),
    insert:(table:unknown)=>({values:(value:unknown)=>{
      if(table===leaveRequests)request=value as typeof request;
      else if(table===requestSteps)view.requests=[{request,step:value as RecordRow['step'],number:'Lev-2026-0001'}];
      else if(table===annualEntries)ledger.push(...value as unknown[]);
      else throw Error('unexpected table');
    }})} as unknown as DatabaseTransaction;
  const command=(action:Operation):Extract<Change,{kind:'review'}>=>({kind:'review',action,employeeId,note:'test',
    ...(action==='submit'?{start:today,end:'2026-12-10'}:{id:request.id})});
  const review=(action:Operation)=>prepare(tx,user,command(action),now,secret);
  async function save(action:Operation,token?:string){
    const cmd=command(action);validate(cmd);
    return commit(tx,user,{...cmd,kind:'commit',operationId:randomUUID(),token:token??(await review(action)).review.token},now,secret);
  }
  return {attached,latest,view,user,employeeId,people,ledger,save,review,command};
}

test('holds the covered seven, keeps them through completion and consumes once on approval',async()=>{
  const f=fixture();vi.mocked(referAnnualShortfall).mockClear();
  const a=await f.save('submit');
  expect(total(held(f.view.requests)).text()).toBe('7.00');
  expect(readBalance({...f.view,routing:undefined,heldDays:total(held(f.view.requests))},{kind:'balance',employeeId:f.employeeId}))
    .toMatchObject({value:{available:'0.00',reserved:'7.00'}});
  expect(referAnnualShortfall).not.toHaveBeenCalled();
  await f.save('return');
  expect(f.view.requests[0].step.deadline).toBe('2026-12-06');
  expect((await f.save('resubmit')).number).toBe(a.number);
  expect((await f.review('approve')).review.preview?.shortfall).toBe('3.00');
  await f.save('approve');
  expect(f.ledger).toMatchObject([{kind:'opening',numerator:'700',denominator:'100'},{kind:'used',numerator:'-7',source:a.id}]);
  expect(held(f.view.requests)).toEqual([]);
  expect(referAnnualShortfall).toHaveBeenCalledOnce();
  await expect(f.save('approve')).rejects.toThrow();
});
test.each(['withdraw','reject'] as const)('%s releases without consumption',async action=>{
  const f=fixture();await f.save('submit');await f.save(action);
  expect(held(f.view.requests)).toEqual([]);expect(f.ledger).toEqual([]);
});
test('zero coverage leaves ledger intact and refers at approval',async()=>{
  const f=fixture('0');await f.save('submit');expect(held(f.view.requests)).toEqual([]);
  expect((await f.review('approve')).review.preview?.shortfall).toBe('10.00');
  await f.save('approve');expect(f.ledger).toEqual([]);
});
test('no eligible route, required proof, and overlapping dates stop submission',async()=>{
  const f=fixture();f.people[0].canApprove=false;await expect(f.save('submit')).rejects.toThrow('noApprover');
  f.people[0].canApprove=true;f.view.s.policies[0].rules.evidence='submission';
  await expect(f.save('submit')).rejects.toThrow('evidence');
  f.view.s.policies[0].rules.evidence='none';await f.save('submit');
  await expect(f.save('submit')).rejects.toThrow('overlap');
});
test('changed review, personal decisions and individual denies are blocked',async()=>{
  const f=fixture();await f.save('submit');
  const old=(await f.review('approve')).review.token;f.view.revision='b'.repeat(64);
  await expect(f.save('approve',old)).rejects.toThrow('stale');
  const row=f.view.requests[0],route=row.step;
  const denied={...f.user,overrides:[{permissionCode:rights.approve,effect:'deny'}]};
  expect(canAct(denied,row,'approve',f.people,route)).toBe(false);
  f.people[0].employeeId=f.employeeId;await expect(f.save('approve')).rejects.toThrow('self');
  expect(eligible(f.people,route,f.employeeId)).toEqual([]);
});
test('does not accept injected totals or decisions without required notes',()=>{
  const f=fixture(),c=f.command('submit');
  expect(()=>validate({...c,days:1} as Change)).toThrow('invalid');
  expect(()=>validate({...c,action:'reject',note:''})).toThrow('noteRequired');
});
test('allocates exact oldest remaining portions after competing holds',()=>{
  const s=fixture().view.s;s.opening.sources=[{year:'2025',amount:'4'},{year:'2024',amount:'3'}];
  expect(allocate(s,[],[{year:'2024',n:'3',d:'2'}],Days.decimal('2'))).toEqual([
    {year:'2024',n:'3',d:'2'},{year:'2025',n:'1',d:'2'}]);
});
test('workflow migration indexes precede relations and grants match only approved HR rights',()=>{
  const sql=readFileSync('database/migrations/0015_request_workflow.sql','utf8');
  expect(sql.lastIndexOf('CREATE INDEX')).toBeLessThan(sql.indexOf('ALTER TABLE'));
  const [codes,grants]=sql.split('INSERT INTO ').slice(1).map(x=>[...x.matchAll(/'([^']+)'/g)].map(m=>m[1]));
  expect(codes.sort()).toEqual([...new Set(Object.values(rights))].sort());
  expect(grants.shift()).toBe('hr');
  expect(grants.sort()).toEqual(initialRolePermissions.hr.filter(x=>codes.includes(x)).sort());
  expect(grants).not.toContain(rights.approve);
});

test('approval-only evidence allows filing, blocks approval until attached and preserves initial requirements',async()=>{
  const f=fixture();
  f.view.s.policies[0].rules.evidence='approval';
  await f.save('submit');
  f.view.s.policies[0].rules.evidence='none';
  await expect(f.save('approve')).rejects.toThrow('evidence');
  expect(f.ledger).toHaveLength(0);
  f.attached.push({id:randomUUID()});
  const old=(await f.review('approve')).review.token;
  // A concurrent upload committed while approval was waiting for the request lock.
  f.latest.push({id:randomUUID()});
  await expect(f.save('approve',old)).rejects.toThrow('stale');
  f.attached.push(...f.latest.splice(0));
  await f.save('approve');
  expect(f.view.requests[0].request.state).toBe('approved');
});
test('optional files remain optional after return when configuration changes',async()=>{
  const f=fixture();
  f.view.s.policies[0].rules.evidence='optional';
  await f.save('submit');await f.save('return');
  f.view.s.policies[0].rules.evidence='submission';
  await f.save('resubmit');await f.save('approve');
  expect(f.view.requests[0].request.state).toBe('approved');
});
