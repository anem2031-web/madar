import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {expect,test} from 'vitest';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {Personnel} from '../../client/src/modules/employees/Personnel.tsx';
import {initialRolePermissions,permissionCodes} from '../../shared/permissions/catalog.ts';
import {validEntry,kinds,labels,nextStages,overlaps,probationEnd,validProgress,type Entry,type Command} from '../../shared/personnel.ts';
import {authorize} from './personnel.ts';
const id=randomUUID();
const draft:Entry={employee:id,related:'',title:'Role',start:'2027-02-01',due:'2027-02-02',selection:[],
 details:{items:[],ready:false,note:'Test',owner:'hr',english:'',template:''}};
const allowed=(cmd:Command,list:string[])=>()=>authorize(cmd,p=>list.includes(p));
test('catalog matches migration and does not confer grants',()=>{
 const sql=readFileSync('database/migrations/0021_personnel.sql','utf8');
 const codes=permissionCodes.filter(p=>p.startsWith('personnel.'));
 expect(codes.length).toBe(36);
 for(const key of codes){
  expect(sql).toContain("('"+key+"')");
  for(const grants of Object.values(initialRolePermissions))expect(grants).not.toContain(key);
 }
 expect(sql).not.toMatch(/insert into role_permissions|drop |delete from |set global/i);
 expect(sql.match(/FOREIGN KEY/g)).toHaveLength(6);
 expect(sql.lastIndexOf('CREATE INDEX')).toBeLessThan(sql.indexOf('ALTER TABLE'));
});
for(const kind of kinds)test(kind+' checks employee read, scoped read, creation and decision on the server',()=>{
 const code='personnel.'+kind+'.',base=['employees.read',code+'read'];
 const list:Command={op:'list',kind};
 const create:Command={op:'create',kind,operationId:randomUUID(),entry:draft};
 const decide:Command={op:'decide',kind,operationId:randomUUID(),version:1,id,stage:'done',note:'Test'};
 expect(allowed(list,['employees.read'])).toThrow();
 expect(allowed(list,[code+'read'])).toThrow();
 expect(allowed(list,base)).not.toThrow();
 expect(allowed(create,base)).toThrow();
 expect(allowed(decide,[...base,code+'create'])).toThrow();
 expect(allowed(create,[...base,code+'create','employees.update','personnel.form.read'])).not.toThrow();
 if(kind==='bulk'||kind==='request')expect(allowed(create,[...base,code+'create'])).toThrow();
});
test('employment actions have no arbitrary stage, reapproval or self successor',()=>{
 expect(nextStages('suspend','open')).toEqual(['resumed']);
 for(const end of ['approved','done','closed','rejected','resumed'] as const)
  for(const kind of kinds)expect(nextStages(kind,end)).toEqual([]);
 expect(validEntry('successor',{...draft,related:id})).toBe(false);
 expect(validEntry('successor',{...draft,related:randomUUID()})).toBe(true);
 expect(validEntry('suspend',{...draft,start:'2027-02-29'})).toBe(false);
 expect(validEntry('suspend',{...draft,due:'2027-01-31'})).toBe(false);
 expect(overlaps(draft.due,'2027-02-03',draft)).toBe(true);
 expect(overlaps('2027-02-03','2027-02-04',draft)).toBe(false);
});
test('bulk changes require distinct current version references and two titles',()=>{
 const selection=[{id,version:1}];
 const e={...draft,employee:'',selection,details:{...draft.details,english:'Manager'}};
 expect(validEntry('bulk',e)).toBe(true);
 expect(validEntry('bulk',{...e,details:draft.details})).toBe(false);
 expect(validEntry('bulk',{...e,selection:[...selection,...selection]})).toBe(false);
 expect(validEntry('bulk',{...e,selection:[{id,version:0}]})).toBe(false);
 expect(validEntry('bulk',{...e,selection:Array.from({length:101},()=>({id:randomUUID(),version:1}))})).toBe(false);
});
test('only known decision roles and distinct field labels can define requests',()=>{
 const e={...draft,employee:'',details:{...draft.details,items:['A','B']}};
 expect(validEntry('form',e)).toBe(true);
 expect(validEntry('form',{...e,details:{...e.details,owner:'unknown'}})).toBe(false);
 expect(validEntry('form',{...e,details:{...e.details,items:['A','A ']}})).toBe(false);
 expect(validEntry('request',{...e,employee:id})).toBe(false);
});
test('progress cannot discard completed items, close early or inject indices',()=>{
 const d={...draft.details,items:['A','B'],completed:[0]};
 expect(validProgress(d,'done',[0,1])).toBe(true);
 for(const v of [[0],[1],[0,0],[0,2],[]])expect(validProgress(d,'done',v)).toBe(false);
 expect(validProgress(d,'progress',[1])).toBe(false);
 expect(validProgress(d,'progress',[0])).toBe(true);
});
test('confirmation date counts the first day, including leap days',()=>{
 expect(probationEnd({joined:'2028-02-28',probation:2})).toBe('2028-02-29');
 expect(probationEnd({joined:'2028-02-28',probation:null})).toBe('');
});
test('both languages show permitted services only',()=>{
 for(const language of ['ar','en'] as const){
  const render=(permissions:string[])=>renderToStaticMarkup(createElement(Personnel,{language,permissions,role:'hr',disabled:false,
    foregroundActions:{begin:()=>true,end:()=>{}},refresh:async()=>{},select:()=>{}}));
  const i=language==='ar'?0:1;
  expect(render(['employees.read'])).toBe('');
  expect(render(['employees.read','personnel.confirm.read'])).toContain(labels.confirm[i]);
  expect(render(['employees.read','personnel.confirm.read'])).not.toContain(labels.discipline[i]);
  for(const k of kinds)expect(render([...permissionCodes])).toContain(labels[k][i]);
 }
});
