import {randomUUID} from 'node:crypto';
import {expect,test,vi} from 'vitest';
import {annualEntries} from '../../../database/schema/index.ts';
import {normalizeAuditEvent} from '../../core/audit/event.ts';
import type {DatabaseConnection} from '../../core/database/connection.ts';
import type {WriteOperationReceipt,WriteOperationsTransaction} from '../../core/write-operations/store.ts';
import type {AuthAudit} from '../auth/store.ts';
import {Days} from './math.ts';
import {createAnnualService} from './service.ts';
import {initialRolePermissions} from '../../../shared/permissions/catalog.ts';
import type {AuthService} from '../auth/service.ts';
import type {AuthUser} from '../auth/store.ts';
import {postDue} from './posting.ts';
import type {Inputs} from './engine.ts';

type Row=typeof annualEntries.$inferInsert;
type Tx=WriteOperationsTransaction & {rows:Row[];appendAudit:(e:AuthAudit)=>void;insert:(table:unknown)=>{values:(rows:Row[])=>void}};
vi.mock('../auth/repository.ts',()=>({authTransaction:(tx:Tx)=>tx,permissionSetReader:()=>undefined,sqlUtc:(at:Date)=>at.toISOString()}));
vi.mock('../../core/write-operations/repository.ts',()=>({writeOperationsTransaction:(tx:Tx)=>tx}));
vi.mock('./repository.ts',()=>({snapshot:(tx:Tx,employeeId:string,now:Date,_secret:string,locked:boolean)=>{
  expect(typeof locked).toBe('boolean');
  const joined='2026-01-01',today=now.toISOString().slice(0,10);
  const s={joined,today,agreements:[],status:[{start:joined,status:'active'}],service:[],rest:[],
    opening:{mode:'new',sources:[],bookings:[]},clocks:[{effectiveDate:joined,calendarKind:'gregorian'}],
    policies:[{effective:joined,id:'a',definition:{annual:'21'},rules:{divisor:'actual'}}]} as unknown as Inputs;
  return {s,changes:[],setting:{revision:0,required:true},clock:{day:today},revision:'a'.repeat(64),entries:tx.rows.filter(r=>r.employeeId===employeeId).sort((a,b)=>b.effective.localeCompare(a.effective)).map(r=>({...r,...r.details,amount:new Days(BigInt(r.numerator),BigInt(r.denominator))}))};
}}));
function fixture(){
  const actor={id:randomUUID(),roleId:randomUUID(),roleCode:'hr'},employeeId=randomUUID();
  const state={rows:[] as Row[],fail:false,receipts:new Map<string,WriteOperationReceipt>()};
  let tail=Promise.resolve();
  const db={async transaction(run:(tx:Tx)=>Promise<unknown>){
    const previous=tail;
    let done!:()=>void;
    tail=new Promise(resolve=>{done=resolve});
    await previous;
    const rows=structuredClone(state.rows),receipts=structuredClone(state.receipts);
    const tx:Tx={rows,insert(table){expect(table).toBe(annualEntries);return {values:v=>rows.push(...v)}},
      appendAudit(e){normalizeAuditEvent({...e,occurredAt:e.occurredAt.toISOString()});if(state.fail)throw Error('audit failed')},
      async claimWriteOperation(r){const old=receipts.get(r.operationId);if(old)return old;receipts.set(r.operationId,r);return r},
      async completeWriteOperation(id,token,response){
        const r=receipts.get(id);if(!r||r.reservationToken!==token)return false;r.response=response;return true;
      },
      async cancelWriteOperation(id,token){if(receipts.get(id)?.reservationToken===token)receipts.delete(id)}
    };
    try{const result=await run(tx);state.rows=rows;state.receipts=receipts;return result}finally{done()}
  }} as unknown as DatabaseConnection;
  const user={...actor,rolePermissions:initialRolePermissions.hr,overrides:[]} as unknown as AuthUser;
  const auth={checkMutation:vi.fn(),authorizeInTransaction:async(_tx:Tx,_req:unknown,_right:string,_at:Date,notify:(u:AuthUser)=>void)=>{
    notify(user);return {user};
  }} as unknown as AuthService;
  const annual=createAnnualService(db,auth,'fixture');
  return {state,user,annual,employeeId,run:(id:string,day='2026-03-01')=>postDue(db,'fixture',actor,employeeId,id,new Date(day))};
}
test('direct read and preview are audited without posting or a receipt and a revoked user is denied',async()=>{
  const {annual,user,state,employeeId}=fixture(),request={requestId:randomUUID(),peer:'local'};
  const today=new Date().toISOString().slice(0,10);
  expect(await annual(request,{kind:'balance',employeeId})).toMatchObject({ok:true,value:{kind:'balance'}});
  expect(await annual(request,{kind:'preview',employeeId,start:today,end:today,revision:'a'.repeat(64)})).toMatchObject({ok:true,value:{kind:'issue',issue:'rest'}});
  user.overrides=[{permissionCode:'leave.balance.read',effect:'deny'}];
  await expect(annual(request,{kind:'balance',employeeId})).rejects.toMatchObject({reason:'AUTH_FORBIDDEN'});
  expect(state.receipts.size).toBe(0);expect(state.rows).toHaveLength(0);
});
test('two independent attempts, lost response and recovery after missed closes',async()=>{
  const {state,run}=fixture(),id=randomUUID();
  const [a,b]=await Promise.all([run(id),run(randomUUID())]);
  expect(a.value.id).toBe(b.value.id);
  expect((await run(id)).replayed).toBe(true);
  expect(state.rows).toHaveLength(3);
  await run(randomUUID(),'2026-06-01');
  expect(state.rows).toHaveLength(6);
  expect(state.rows.filter(r=>r.kind==='opening')).toHaveLength(1);
});
test('audit failure rolls back credits and receipt together',async()=>{
  const {state,run}=fixture(),id=randomUUID();
  state.fail=true;
  await expect(run(id)).rejects.toThrow('audit failed');
  expect(state.rows).toHaveLength(0);expect(state.receipts.size).toBe(0);
  state.fail=false;
  await run(id);
  expect(state.rows).toHaveLength(3);
});
