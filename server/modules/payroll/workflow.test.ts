import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {DatabaseSync,type SQLInputValue} from 'node:sqlite';
import {drizzle} from 'drizzle-orm/mysql-proxy';
import {test,expect,vi} from 'vitest';
import type {DatabaseTransaction} from '../../core/database/connection.ts';
import {emptyEntry,workflowRights,type Workflow,type Bank} from '../../../shared/payroll/contracts.ts';
import {movement,totals,transition} from './rules.ts';
import {readFlow,writeFlow,editable} from './workflow.ts';
import {assemble,current,persist,sources} from './repository.ts';
import {required} from './service.ts';
import {normalizeAuditEvent} from '../../core/audit/event.ts';
import {memoryAuditEvent} from '../../core/audit/tests/memory-store.ts';

const employeeId=randomUUID(),actor=randomUUID(),reviewer=randomUUID(),month='2026-12';
const wage={basic:'4000',housing:'0',transport:'0',extras:[]};
const data={people:[{id:employeeId,name:'تجربة',nameEn:'Test',number:'001',joinedOn:'2026-01-01',status:'active'}],
 rates:[{month,employeeId,revision:1,wage}],periods:[],breaks:[],closures:[],annual:[],other:[],approved:[]};
vi.mock('./repository.ts',async original=>({...await original<typeof import('./repository.ts')>(),sources:async()=>data}));
vi.mock('../../core/numbering/issue.ts',()=>({issueNumber:async(tx:DatabaseTransaction,c:{prefix:string})=>{
 const id=randomUUID(),formattedNumber=c.prefix+'-2026-0001';
 const {sql}=await import('drizzle-orm');
 await tx.execute(sql`insert into numbering_issuances (id,formatted_number) values (${id},${formattedNumber})`);
 return {id,formattedNumber};
}}));
const base:Workflow={op:'workflow',action:'submit',revision:1,version:0,month};
const bank:Bank={source:'bank',reference:'0001',batch:'',lineKey:'',amount:400000,date:'2026-12-27',state:'success'};
test('review permissions, audit and no self approval',()=>{
 for(const action of Object.keys(workflowRights) as Workflow['action'][]){
  expect(required({...base,action})).toContain('payroll.'+workflowRights[action].at(-1));
  expect(()=>normalizeAuditEvent({...memoryAuditEvent(),module:'payroll',action:'payroll.'+action})).not.toThrow();
 }
 expect(()=>transition('pendingReview','approve',true)).toThrow('maker');
 expect(()=>transition('matching','withdraw',false)).toThrow('locked');
 expect(()=>required({...base,action:'constructor' as never})).toThrow();
});
test('unknown, partial, duplicate and excessive reversals are not treated as full payment',()=>{
 const c:Workflow={...base,action:'record',bank:{...bank,amount:300000,state:'pending'},reason:'bank'};
 const add=(cmd:Workflow,rows:ReturnType<typeof movement>[])=>movement(cmd,rows,400000,'2026-12-28');
 const unknown=add(c,[]);
 expect(()=>add(c,[unknown])).toThrow('unknownBank');
 const paid=add({...c,action:'confirm',entryId:unknown.id,bank},[unknown]);
 expect(totals(400000,[paid]).remaining).toBe(100000);
 expect(()=>add(c,[paid])).toThrow('duplicate');
 expect(()=>add({...c,action:'recordReturn',entryId:paid.id,bank},[paid])).toThrow('excess');
});

// Exercise Drizzle statements locally. SQLite does not model TiDB locking or foreign keys.
test.each([true,false])('stored draft to bilingual slip and post-close settlement, batch=%s',async batch=>{
 const db=new DatabaseSync(':memory:');
 try{
 db.exec('create table permissions(code text primary key);create table numbering_issuances(id text,formatted_number text);create table settlements(id text,employee_id text,issuance_id text,starts_on text,ends_on text,unit text,state text,amount_numerator text,amount_denominator text,revision integer,created_at text)');
 for(const file of ['0018_payroll_drafts','0019_payroll_reviews']){
  for(const part of readFileSync('database/migrations/'+file+'.sql','utf8').split('--> statement-breakpoint')){
   if(!part.trim().startsWith('ALTER'))db.exec(part.replace(/character set \w+ collate \w+/gi,''));
  }
 }
 db.exec("insert into payroll_policies values(1,27,'actor','2026-12-01')");
 const tx=drizzle(async(sql,args)=>{
  const query=db.prepare(sql.replace(/ for update/ig,'').replace(/\bdefault\b/ig,'1'));
  if(/^select/i.test(sql)){
   query.setReturnArrays(true);
   const rows=query.all(...args as SQLInputValue[]) as unknown as unknown[][];
   return {rows:rows.map(row=>row.map(value=>typeof value==='string'&&value.startsWith('{')?JSON.parse(value):value))};
  }
  return {rows:[{affectedRows:query.run(...args as SQLInputValue[]).changes}]};
 }) as unknown as DatabaseTransaction;
 const policy={day:27,revision:1},secret='local';
 const preview=assemble(await sources(tx,month),policy,month,0,{},secret);
 const draft=assemble(data,policy,month,0,{[employeeId]:{...emptyEntry,basis:preview.lines[0].input.basis,confirmed:true,insurance:'0',reference:'doc'}},secret);
 await persist(tx,draft,undefined,actor,'2026-12-26');
 const write=(action:Workflow['action'],version:number,fields:Partial<Workflow>={},user=reviewer)=>
  writeFlow(tx,{...base,action,version,checked:true,operationId:randomUUID(),...fields},user,new Date('2026-12-28'),secret);
 await write('submit',0,{},actor);
 await expect(editable(tx,await current(tx,month))).rejects.toThrow('locked');
 await expect(write('approve',1,{},actor)).rejects.toThrow('maker');
 wage.basic='4100';
 try{await expect(write('approve',1)).rejects.toThrow('stale')}finally{wage.basic='4000'}
 await write('approve',1);
 await write('beginMatching',2);
 await expect(write('close',3)).rejects.toThrow('mismatch');
 if(batch){
  const group={bank:{...bank,batch:'FILE'},batchRows:[{employeeId,matchVersion:1,amount:400000,lineKey:'01'}]};
  await expect(write('record',3,{...group,checked:false})).rejects.toThrow();
  await write('record',3,group);
 }else await write('record',3,{bank,employeeId,matchVersion:1});
 await expect(write('record',3,{bank,employeeId,matchVersion:1})).rejects.toThrow('stale');
 await write('reconcile',3,{employeeId,matchVersion:2});
 await write('close',3);
 for(const language of ['ar','en'] as const){
  const result=await readFlow(tx,{...base,action:'slip',employeeId,matchVersion:3,language},actor,true);
  expect(result).toMatchObject({op:'document',number:'Slp-2026-0001',pdf:expect.stringMatching(/^JVBER/)});
 }
 const entry=db.prepare('select id from payroll_bank_entries').get()!;
 await write('recordReturn',4,{entryId:String(entry.id),employeeId,matchVersion:3,reason:'returned',bank:{...bank,reference:'0002',amount:50000}});
 expect(db.prepare('select state,amount_numerator from settlements').get()).toMatchObject({state:'pending',amount_numerator:'-50000'});
 expect(db.prepare('select count(*) n from payroll_slips').get()?.n).toBe(1);
 }finally{db.close()}
});
test('0019 only adds payroll tables, guard and permissions, with indexes before relations',()=>{
 const sql=readFileSync('database/migrations/0019_payroll_reviews.sql','utf8');
 expect(sql.match(/CREATE TABLE/g)).toHaveLength(7);
 expect(sql.match(/FOREIGN KEY/g)).toHaveLength(16);
 expect(sql.lastIndexOf('CREATE INDEX')).toBeLessThan(sql.indexOf('ALTER TABLE'));
 expect(sql).not.toMatch(/DROP |SET GLOBAL|CHECK\s*\(|role_permissions|user_permission_overrides/i);
 for(const code of new Set(Object.values(workflowRights).flat().filter(x=>x!=='prepare')))expect(sql).toContain("'payroll."+code+"'");
});
