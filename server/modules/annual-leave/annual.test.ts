import {test,expect,vi} from 'vitest';
import {advanceEntries,resolve,validateResolution} from '../leave-requests/finance.ts';
import {allocate} from '../leave-requests/policy.ts';
import * as repository from './repository.ts';
import {annualEntries,resolutions,settlements,employeeLinks,annualReferrals} from '../../../database/schema/index.ts';
import {nextServiceYear} from './engine.ts';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {calendarDates,shiftDate} from '../../core/operational-day/index.ts';
import {initialRolePermissions} from '../../../shared/permissions/catalog.ts';
import type {AuthUser} from '../auth/store.ts';
import {accruals,entitlement,opening,preview,anniversary,type Inputs} from './engine.ts';
import {due,openingEntries,statement,sum} from './ledger.ts';
import {Days,zero} from './math.ts';
import {agreement,authorize,readBalance,validate} from './service.ts';
import type {Snapshot} from './repository.ts';
function sample(joined='2026-01-01'):Inputs{
  return {joined,today:'2026-12-01',branchId:'A',clocks:[{calendarKind:'gregorian',effectiveDate:joined,revision:1}],
    status:[{status:'active',start:joined,reference:''}],service:[],rest:[{days:[5],start:joined,end:null,reason:''}],
    opening:{mode:'new',through:null,amount:null,matched:true,bookings:[],reference:'',sources:[]},
    agreements:[],holidays:[],exceptions:[],holidayIds:[],routing:null,
    policies:[{id:'p',definitionId:'d',definition:{id:'d',version:1,name:'Annual',nameEn:'Annual',eligible:true,annual:'21',senior:'30'},
      rules:{count:'calendar',divisor:'actual',evidence:'none'},effective:joined,cancelled:false,version:1}]};
}
const employeeId=randomUUID(),revision='a'.repeat(64);
const snapshot=(s:Inputs):Snapshot=>({s,entries:[],revision,clock:{asOf:s.today,day:s.today,revision:1,next:null},
  setting:{required:true,revision:0},changes:[]});
const cmd={kind:'agreement',revision,operationId:randomUUID(),employeeId,effective:'2026-12-01',days:24} as const;
test('advance uses the employee anniversary and only consumes credits earned in that year',()=>{
  const s=sample('2026-12-01'),x=snapshot(s);
  const start='2027-01-03',end='2027-01-09',year='2027-12-01';
  expect(nextServiceYear(s.joined,end,s.clocks)).toBe(year);
  expect(nextServiceYear(s.joined,year,s.clocks)).toBe('2028-12-01');
  expect(nextServiceYear('2024-02-29','2025-02-10',[{calendarKind:'gregorian',effectiveDate:'2024-02-29'}])).toBe('2025-02-28');
  expect(nextServiceYear(s.joined,end,[{calendarKind:'hijri',effectiveDate:s.joined}])).toBe(anniversary(s.joined,1,'hijri'));
  const rows=advanceEntries(x,'set',start,end,new Days(2n),year);
  const credits=due(s,rows,'2028-02-01');
  const posted=[...rows,...credits];
  expect(statement(s,posted,'2027-12-01').text()).toBe('21.00');
  expect(statement(s,posted,'2028-01-01').text()).toBe('21.00');
  expect(statement(s,posted,'2028-02-01').text()).toBe('22.50');
  expect(statement(s,rows,'2028-02-01',credits).text()).toBe('22.50');
  expect(allocate({...s,today:'2028-01-01'},posted,[],new Days(21n))).toHaveLength(1);
  expect(()=>advanceEntries(x,'set',start,end,new Days(22n),year)).toThrow('advanceLimit');
  expect(()=>advanceEntries(x,'set',start,end,new Days(1n),'2028-01-01')).toThrow('advanceInvalid');
  expect(()=>advanceEntries({...x,s:{...s,today:year}},'set',start,end,new Days(1n),year)).toThrow('advanceInvalid');
});
test('review does not post, approval posts once and stale approval is rejected',async()=>{
  const s=sample('2026-12-01'),x={...snapshot(s),requests:[],heldDays:zero,routing:{
    id:randomUUID(),scope:'annual',approverRole:null,reviewerRole:null,approverBackup:null,reviewerBackup:null,options:{},version:1
  }};
  const read=vi.spyOn(repository,'snapshot').mockResolvedValue(x);
  try{
    const row={id:randomUUID(),employeeId,state:'pending',revision:1,unit:'days',numerator:'2',denominator:'1',start:'2027-01-03',end:'2027-01-09'};
    const history:unknown[]=[],ledger:unknown[]=[];
    const tx={
      select:()=>({from:(table:unknown)=>{
        const query={where:()=>query,innerJoin:()=>query,limit:()=>query,for:()=>table===settlements?[row]:table===employeeLinks?[]:
          table===annualReferrals?[{id:'source'}]:[history.at(-1)]};
        return query;
      }}),
      insert:(table:unknown)=>({values:(value:unknown)=>{
        if(table===resolutions)history.push(value);
        else if(table===annualEntries)ledger.push(...value as unknown[]);
        else throw Error('unexpected insert');
      }}),
      update:()=>({set:(fields:object)=>({where:()=>Object.assign(row,fields)})})
    } as unknown as Parameters<typeof resolve>[0];
    const proposal={treatment:'nextYear',targetYear:'2027-12-01',reason:'test',reference:'ref',amount:'0',month:''} as const;
    expect(()=>validateResolution(proposal,true)).toThrow();
    expect(()=>validateResolution({...proposal,amount:'1'},false)).toThrow();
    const actor=randomUUID(),execute=(c:Parameters<typeof resolve>[1])=>resolve(tx,c,actor,'2026-12-30',new Date(),'secret');
    await execute({op:'reviewMoney',id:row.id,revision:1,operationId:randomUUID(),proposal});
    expect(ledger).toHaveLength(0);
    expect(row.state).toBe('pending');
    const approve={op:'approveMoney',id:row.id,revision:2,operationId:randomUUID()} as const;
    await execute(approve);
    expect(row.state).toBe('resolved');
    expect(ledger).toEqual([expect.objectContaining({kind:'opening'}),expect.objectContaining({kind:'advance',source:row.id,numerator:'-2',effective:proposal.targetYear})]);
    await expect(execute(approve)).rejects.toThrow('stale');
    expect(history).toHaveLength(2);
  }finally{read.mockRestore()}
});
test('effective minimum, preserved benefits and actual weighted full month',()=>{
  const s=sample('2021-11-16');
  expect(entitlement(s,'2026-11-15').days).toBe(21);
  expect(entitlement(s,'2026-11-16').days).toBe(30);
  expect(sum(accruals(s,'2026-11-01','2026-11-30')).text()).toBe('2.13');
  s.agreements=[{effective:s.joined,days:25,revision:1}];
  expect(entitlement(s,s.today).days).toBe(30);
  s.agreements[0].days=35;
  expect(entitlement(s,s.today).days).toBe(35);
  s.policies[0].definition.senior='36';
  expect(entitlement(s,s.today).monthly).toBe('3.00');
});
test('only closed periods, partial months, annual total, no rounding drift',()=>{
  const s=sample();
  expect(sum(accruals(s,'2026-04-16','2026-04-30')).text()).toBe('0.88');
  expect(sum(due(s,[],'2027-01-01')).text()).toBe('21.00');
  expect(sum(due(s,[],'2026-01-31')).text()).toBe('0.00');
  s.policies[0].rules.divisor='fixed30';
  expect(sum(accruals(s,s.joined,'2026-01-31')).text()).toBe('1.75');
  expect(sum(accruals(s,'2026-01-15','2026-01-31')).text()).toBe('0.99');
  s.policies[0].definition.annual='30';
  expect(sum(due(s,[],'2027-01-01')).text()).toBe('30.00');
});
test('fixed 30 partial hire does not short the first complete year',()=>{
  const s=sample('2026-02-15');
  s.policies[0].rules.divisor='fixed30';
  expect(sum(due(s,[],'2027-03-01').filter(e=>e.year===s.joined)).text()).toBe('21.00');
});
test('anniversary returns to original leap day and Hijri calendar closes exactly twelve months',()=>{
  expect(anniversary('2024-02-29',1,'gregorian')).toBe('2025-02-28');
  expect(anniversary('2024-02-29',4,'gregorian')).toBe('2028-02-29');
  const s=sample(calendarDates('hijri','1447-01-01').gregorian);
  s.clocks[0].calendarKind='hijri';
  expect(sum(due(s,[],calendarDates('hijri','1448-01-01').gregorian)).text()).toBe('21.00');
});
test.each(['gregorian','hijri'] as const)('calendar transition from %s has contiguous credits',calendarKind=>{
  const s=sample();
  s.clocks[0].calendarKind=calendarKind;
  s.clocks.unshift({effectiveDate:'2026-02-14',calendarKind:calendarKind==='gregorian'?'hijri':'gregorian',revision:2});
  const rows=due(s,[],s.today);
  expect(rows.some(r=>r.through==='2026-02-13')).toBe(true);
  rows.slice(1).forEach((r,i)=>expect(r.from).toBe(shiftDate(rows[i].through,1)));
});
test('signed opening, prior bookings and exact source reconciliation',()=>{
  const s=sample();
  s.opening={...s.opening,mode:'verified',through:'2026-11-30',amount:'10',bookings:[{reference:'private',days:'2',start:'2027-01-01',end:'2027-01-02',included:false}]};
  expect(opening(s).net.text()).toBe('8.00');
  s.opening.amount='8';s.opening.bookings[0].included=true;
  expect(statement(s,openingEntries(s),s.today).text()).toBe('8.00');
  expect(()=>preview(s,'2027-01-01','2027-01-03',zero,zero)).toThrow('booking');
  s.opening.amount='-1.25';
  expect(statement(s,[],s.today).text()).toBe('-1.25');
  s.opening.sources=[{year:'2025',amount:'1'}];
  expect(()=>openingEntries(s)).toThrow('opening');
});
test('D-225 projected balance never increases current coverage or writes',()=>{
  const s=sample();
  s.opening={...s.opening,mode:'verified',through:'2026-11-30',amount:'5'};
  const x=snapshot(s),input={kind:'preview',start:'2027-02-01',end:'2027-02-07',revision,employeeId} as const;
  expect(readBalance(x,input)).toMatchObject({value:{expected:'8.50',possible:'5.00',shortfall:'2.00'}});
  expect(x.entries).toHaveLength(0);
  expect(()=>readBalance(x,{...input,revision:'other'})).toThrow('stale');
});
test('temporary rest, holiday extension and working day exclusion',()=>{
  const s=sample();
  expect(preview(s,'2026-12-03','2026-12-05',zero,zero)).toMatchObject({days:3,back:'2026-12-06'});
  s.policies[0].rules.count='working';
  expect(preview(s,'2026-12-03','2026-12-05',zero,zero).days).toBe(2);
  expect(()=>preview(s,'2026-12-04','2026-12-04',zero,zero)).toThrow('empty');
  s.policies[0].rules.count='calendar';
  s.holidays=[{start:'2026-12-03',end:'2026-12-03'} as Inputs['holidays'][number]];
  s.rest.push({days:[1],start:'2026-12-07',end:'2026-12-07',reason:''});
  expect(preview(s,'2026-12-02','2026-12-05',zero,zero)).toMatchObject({days:4,extension:1,back:'2026-12-08'});
});
test('missing sources stop only affected actions',()=>{
  const s=sample(),x=snapshot(s);
  s.opening.mode='pending';
  expect(readBalance(x,{kind:'balance',employeeId})).toMatchObject({value:{issue:'opening',available:null,rate:{days:21}}});
  s.opening.mode='new';s.rest=[];
  expect(()=>preview(s,s.today,s.today,zero,zero)).toThrow('rest');
  s.policies[0].cancelled=true;
  expect(()=>entitlement(s,s.today)).toThrow('policy');
  s.status=[];
  expect(()=>entitlement(s,s.today)).toThrow('service');
});
test('effective date, consent, minimum, stale changes and gap',()=>{
  const s=sample('2020-01-01'),x=snapshot(s);
  s.agreements=[{days:35,revision:1,effective:s.joined}];
  expect(()=>agreement(x,cmd)).toThrow('minimum');
  const reduction={...cmd,days:30};
  expect(()=>agreement(x,reduction)).toThrow('consent');
  expect(agreement(x,{...reduction,consentDate:s.today,reference:'signed'}).previous).toBe(35);
  x.setting.required=false;
  expect(agreement(x,reduction).days).toBe(30);
  expect(()=>agreement(x,{...reduction,revision:'old'})).toThrow('stale');
  x.clock.day=null;
  expect(()=>agreement(x,reduction)).toThrow('gap');
});
test('server rejects extra fields, blanks, impossible dates and below minimum',()=>{
  const x=snapshot(sample());
  expect(agreement(x,cmd).days).toBe(24);
  expect(()=>agreement(x,{...cmd,days:20})).toThrow('minimum');
  for(const bad of [{days:''},{effective:'2026-02-29'},{amount:99},{days:NaN}])expect(()=>validate(Object.assign({},cmd,bad))).toThrow();
  expect(Days.decimal('-0.875').text()).toBe('-0.88');
});
test('role grants and revocation on direct actions',()=>{
  const actor={rolePermissions:initialRolePermissions.hr,overrides:[]} as unknown as AuthUser;
  authorize(actor,cmd);
  expect(()=>authorize(actor,{kind:'settings'})).toThrow();
  actor.overrides=[{permissionCode:'leave.balance.read',effect:'deny'}];
  expect(()=>authorize(actor,cmd)).toThrow();
  expect(()=>authorize(actor,{kind:'balance',employeeId})).toThrow();
});
test('0012 defines supporting indexes before references without modifying existing tables',()=>{
  const sql=readFileSync('database/migrations/0012_annual_balance.sql','utf8');
  expect(sql.match(/CREATE TABLE/g)).toHaveLength(3);
  expect(sql.match(/FOREIGN KEY/g)).toHaveLength(6);
  expect(sql.lastIndexOf('CREATE INDEX')).toBeLessThan(sql.indexOf('ALTER TABLE'));
  expect(sql).not.toMatch(/DROP |SET GLOBAL|TRUNCATE|DELETE FROM/);
});

test('first Umm al-Qura close distinguishes a gap after the opening balance from missing leave dates',()=>{
  const s=sample('2026-12-01');
  s.today='2026-12-31';
  s.clocks[0].calendarKind='hijri';
  s.opening={...s.opening,mode:'verified',through:'2026-12-17',amount:'5'};
  s.policies[0].effective='2026-12-23';
  expect(due(s,[],'2027-01-03')).toEqual([]);
  expect(entitlement(s,'2027-01-12').days).toBe(21);
  expect(()=>due(s,[],'2027-01-12')).toThrow('accrualPolicy');
  const basis={from:'2026-12-18',through:'2026-12-22',policyId:'p',version:1};
  const covered={...s,openingCoverage:basis};
  const rows=due(covered,[],'2027-01-12');
  expect(rows.map(r=>r.from)).toEqual(['2026-12-18','2026-12-23']);
  expect(rows[0].through).toBe(basis.through);
  expect(due(covered,rows,'2027-01-12')).toEqual([]);
  expect(()=>entitlement(covered,basis.from)).toThrow('policy');
  for(const invalid of [{version:2},{policyId:'other'},{through:'2026-12-21'},{from:'2026-12-19'}]){
    expect(()=>due({...s,openingCoverage:{...basis,...invalid}},[],'2027-01-12')).toThrow('accrualPolicy');
  }
  s.policies[0].effective='2026-12-18';
  expect(sum(due(s,[],'2027-01-12'))).toEqual(sum(rows));
});
test('only configured retroactive rules permit historical previews, with a 30 day inclusive window',()=>{
  const s=sample();
  s.routing={allowChange:true,allowCancellation:false};
  expect(()=>preview(s,'2026-11-01','2026-11-01',zero,zero)).toThrow('routing');
  s.routing={retro:'limited',retroDays:30,retroCount:'calendar'};
  expect(preview(s,'2026-11-01','2026-11-01',zero,zero).days).toBe(1);
  expect(preview(s,'2026-10-25','2026-11-01',zero,zero).days).toBe(8);
  expect(preview(s,'2026-10-25','2026-12-02',zero,zero).days).toBe(39);
  expect(()=>preview(s,'2026-10-31','2026-10-31',zero,zero)).toThrow('retro');
  s.today='2026-12-23';
  s.policies[0].effective=s.today;
  expect(()=>preview(s,'2026-12-18','2026-12-22',zero,zero)).toThrow('policy');
});
