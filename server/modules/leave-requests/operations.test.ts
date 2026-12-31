import {describe,expect,test} from 'vitest';
import {readFileSync} from 'node:fs';
import {initialRolePermissions,permissionCodes} from '../../../shared/permissions/catalog.ts';
import {gross,permits,type Options,type Command} from '../../../shared/annual-leave/operations.ts';
import {validateWage,overage} from './operation-rules.ts';
import {allowed,interval} from './cases.ts';
import type {AuthUser} from '../auth/store.ts';
import {estimate,validateResolution} from './finance.ts';
import {needs} from './operations.ts';
import {dayWindow} from '../../core/operational-day/index.ts';
import ar from '../../../shared/i18n/ar/operations.ts';
import en from '../../../shared/i18n/en/operations.ts';
const base={basic:'2000',housing:'550',transport:'600',extras:[]};
describe('monthly amounts',()=>{
 test.each([[3015,0.41,'41.21'],[3015,0.4099,'41.19'],[3015,0.4101,'41.22']])('rounds %i at %f to the nearest halala',(basic,factor,result)=>{
   const wage={basic:String(basic),transport:'0',housing:'0',extras:[]};
   expect(estimate([{month:'2026-12',wage}],['2026-12-31'],factor)).toBe(result);
 });
 test('halalas and allowance history',()=>{
  const w={...base,extras:[{name:'extra',amount:'150.01'}]};
  expect(gross(validateWage(w,'2026-12'))).toBe(330001);
  expect(estimate([{month:'2027-01',wage:w},{month:'2026-12',wage:base}],['2026-12-31','2027-01-01'],0.5)).toBe('107.50');
  expect(estimate([],['2026-12-31'],1)).toBeNull();
 });
 test.each(['0','-1','NaN','100.000','1e3','1.',''])('rejects %s',basic=>{
  expect(()=>validateWage({...base,basic},'2026-12')).toThrow();
 });
 test('invalid month or duplicate allowance',()=>{
  expect(()=>validateWage(base,'2026-13')).toThrow();
  expect(()=>validateWage({...base,extras:['abc',' ABC '].map(name=>({name,amount:'1'}))},'2026-01')).toThrow();
 });
 test('no unsupported financial decision',()=>{
   const p={month:'2026-12',amount:'58.50',reason:'review',reference:'ref',treatment:'deduct' as const};
   expect(validateResolution(p,false)).toEqual(p);
   expect(()=>validateResolution(p,true)).toThrow();
   expect(()=>validateResolution({...p,reference:''},false)).toThrow();
   expect(()=>validateResolution({...p,treatment:'waive'},false)).toThrow();
 });
});
describe('hourly permissions',()=>{
 test('accepts an exact next-day end without accepting a zero duration or a gap',()=>{
   const date='2026-12-01';
   for(const w of [dayWindow(date,null,270),dayWindow(date,null,270,270)]){
     const {a,b}=interval(date,'03:30','04:30',w);
     expect(b-a).toBe(3600000);
     expect(b).toBe(Date.parse(w.end));
     expect(()=>interval(date,'04:30','04:30',w)).toThrow();
     expect(()=>interval(date,'03:30','04:31',w)).toThrow();
   }
   expect(()=>interval(date,'01:30','04:30',dayWindow(date,null,270,120))).toThrow();
 });
 const config:Options={roleId:'id',kind:'permit',definitionId:null,enabled:true,perRequest:null,times:4,perMonth:480,mode:'refer'};
 test.each([[60,300,4,60],[60,300,3,0],[120,420,1,60],[60,500,2,60]])('duration %i used %i count %i', (d,u,c,e)=>{
  expect(overage(config,d,u,c)).toBe(e);
 });
 test('does not add overlapping excess twice',()=>{
  expect(overage({...config,perRequest:30},90,460,1)).toBe(70);
 });
 test('overnight and gap',()=>{
   const date='2026-12-01',w=dayWindow(date,null,270,120);
   const {a,b}=interval(date,'23:40','00:15',w);
   expect(b-a).toBe(35*60000);
   expect(()=>interval(date,'01:30','03:00',w)).toThrow();
   expect(()=>interval(date,'02:00','02:00',w)).toThrow();
 });
});
test.each(['permit','unexcused','excused','unpaid','partial'] as const)('checks routing for %s including extensions',kind=>{
 const user={id:'a',roleId:'assigned',overrides:[],rolePermissions:[permits.extend,permits.approvePermit,
   permits.approveAbsence,permits.approveOther,permits.refuse,permits.returnCase]} as unknown as AuthUser;
 const row={state:'returned',data:{kind,setting:{roleId:'assigned'}}} as Parameters<typeof allowed>[1];
 const today='2026-12-31';
 expect(allowed(user,row,'extend',today)).toBe(true);
 expect(allowed({...user,roleId:'other'},row,'extend',today)).toBe(false);
 for(const decision of ['approve','reject','return'] as const){
   expect(allowed(user,row,decision,today)).toBe(false);
   expect(allowed(user,{...row,state:'pending'},decision,today)).toBe(true);
   expect(allowed({...user,roleId:'other'},{...row,state:'pending'},decision,today)).toBe(false);
   expect(allowed(user,{...row,state:'approved'},decision,today)).toBe(false);
 }
});
test('catalogue, localization, and migration match without automatic grants',()=>{
 const sql=readFileSync('database/migrations/0017_leave_operations.sql','utf8');
 expect(Object.keys(ar)).toEqual(Object.keys(en));
 for(const code of Object.values(permits)){
  expect(permissionCodes.filter(c=>c===code)).toHaveLength(1);
  expect(JSON.stringify(initialRolePermissions)).not.toContain(code);
  expect(sql).toContain("('"+code+"')");
 }
 expect(sql).not.toMatch(/INSERT INTO .?(?:role_permissions|user_permission_overrides)|DROP |SET GLOBAL/i);
 expect(sql.indexOf('ADD CONSTRAINT')).toBeGreaterThan(sql.lastIndexOf('CREATE INDEX'));
 for(const m of sql.matchAll(/`([^`]+)`/g))expect(m[1].length).toBeLessThanOrEqual(64);
 expect(needs({op:'salary'} as Command)).toEqual([permits.wages,permits.salary]);
 expect(needs({op:'approveMoney'} as Command)).toContain(permits.approveMoney);
 expect(()=>needs({op:'__proto__'} as unknown as Command)).toThrow();
});
