import {randomUUID} from 'node:crypto';
import {expect,test,vi} from 'vitest';
import {payrollAccess,type Command,type Draft} from '../../../shared/payroll/contracts.ts';
import type {DatabaseConnection} from '../../core/database/connection.ts';
import type {WriteOperationReceipt,WriteOperationsTransaction} from '../../core/write-operations/store.ts';
import {normalizeAuditEvent} from '../../core/audit/event.ts';
import type {AuthRequest,AuthService} from '../auth/service.ts';
import type {AuthAudit,AuthUser} from '../auth/store.ts';
import {createPayroll} from './service.ts';

type State={revision:number;events:AuthAudit[];receipts:Map<string,WriteOperationReceipt>};
type Tx=WriteOperationsTransaction & {state:State;appendAudit:(event:AuthAudit)=>void};
vi.mock('../auth/repository.ts',()=>({authTransaction:(tx:Tx)=>tx,permissionSetReader:()=>undefined,sqlUtc:()=>''}));
vi.mock('../../core/write-operations/repository.ts',()=>({writeOperationsTransaction:(tx:Tx)=>tx}));
vi.mock('./repository.ts',async(importOriginal)=>{
  const original=await importOriginal<typeof import('./repository.ts')>();
  return {...original,
    policy:()=>({revision:1,day:27}),
    current:(tx:Tx)=>tx.state.revision?{revision:tx.state.revision,id:'a0000000-0000-4000-8000-000000000002'}:undefined,
    sources:()=>({people:[{id:'a0000000-0000-4000-8000-000000000001',name:'demo',nameEn:null,number:'1',joinedOn:'2026-01-01',status:'active'}],
      periods:[],breaks:[],rates:[],closures:[],annual:[],other:[],approved:[]}),
    persist:(tx:Tx,draft:Draft)=>{tx.state.revision=draft.revision+1;return 'a0000000-0000-4000-8000-000000000002'}
  };
});

async function fixture(){
  const actor:AuthUser={id:randomUUID(),roleId:randomUUID(),roleCode:'hr',rolePermissions:[...payrollAccess,'payroll.prepare'],
    username:'test',passwordHash:'',authVersion:1,accountStatus:'active',mustChangePassword:false,overrides:[]};
  const auth={checkMutation:vi.fn(),authorizeInTransaction:async(
    _tx:Tx,_request:unknown,_permission:string,_now:Date,notify:(u:AuthUser)=>void)=>{
      notify(actor);return {user:actor};
    }} as unknown as AuthService;
  const state:State={revision:0,events:[],receipts:new Map()};
  let tail=Promise.resolve(),fail=false;
  const db={async transaction(run:(tx:Tx)=>Promise<unknown>){
    const previous=tail;
    let release!:()=>void;
    tail=new Promise(done=>{release=done});
    await previous;
    const next=structuredClone(state),receipts=next.receipts;
    try{
      const value=await run({state:next,appendAudit(event){
        if(fail&&event.result==='success')throw new Error('audit failure');
        normalizeAuditEvent({...event,occurredAt:event.occurredAt.toISOString()});
        next.events.push(event);
      },async claimWriteOperation(r){
        const old=receipts.get(r.operationId);if(old)return old;
        receipts.set(r.operationId,r);return r;
      },async completeWriteOperation(key,token,response){
        const r=receipts.get(key);if(!r||r.reservationToken!==token)return false;
        r.response=response;return true;
      },async cancelWriteOperation(key,token){if(receipts.get(key)?.reservationToken===token)receipts.delete(key)}});
      Object.assign(state,next);return value;
    }finally{release()}
  }} as unknown as DatabaseConnection;
  const service=createPayroll(db,auth,'test');
  const call=(c:Command)=>service({requestId:randomUUID(),peer:'local'} as AuthRequest,c);
  const fields={month:'2026-12',revision:0,inputs:{}};
  const preview=await call({...fields,op:'preview'});
  if(!preview.ok||preview.value.op!=='preview')throw Error('missing preview');
  const save={...fields,op:'save' as const,digest:preview.value.draft.digest,operationId:randomUUID()};
  return {state,save,call,actor,failAudit:()=>{fail=true}};
}
test('concurrent retries and a lost response leave one draft and no salary in receipts',async()=>{
  const {state,save,call,actor}=await fixture();
  const results=await Promise.all([call(save),call(save)]);
  expect(results).toEqual(Array(2).fill({ok:true,value:{op:'saved'}}));
  expect(state.revision).toBe(1);
  expect(Object.keys(state.receipts.get(save.operationId)!.response as object)).toEqual(['id']);
  expect(state.events.at(-1)?.metadata?.replayed).toBe(true);
  actor.rolePermissions=actor.rolePermissions.filter(x=>x!=='payroll.prepare');
  await expect(call(save)).rejects.toMatchObject({reason:'AUTH_FORBIDDEN'});
});
test('different operations for a stale revision cannot overwrite each other',async()=>{
  const {state,save,call}=await fixture();
  const results=await Promise.all([call(save),call({...save,operationId:randomUUID()})]);
  expect(results[1]).toMatchObject({value:{op:'error',code:'stale'}});
  expect(state.receipts.size).toBe(1);
});
test('invalid preview fingerprint cannot write',async()=>{
  const {state,save,call}=await fixture();
  expect(await call({...save,digest:'a'.repeat(64)})).toMatchObject({value:{op:'error',code:'stale'}});
  expect(state.revision).toBe(0);
  expect(state.receipts.size).toBe(0);
});
test('rollback the draft and receipt if the audit write fails',async()=>{
  const {state,call,save,failAudit}=await fixture();
  failAudit();
  await expect(call(save)).rejects.toThrow('audit failure');
  expect(state.revision).toBe(0);expect(state.receipts.size).toBe(0);
});
test('an operations role cannot substitute for payroll permissions',async()=>{
  const {call,actor}=await fixture();
  await expect(call({op:'configure',revision:0,day:1,operationId:randomUUID()})).rejects.toMatchObject({reason:'AUTH_FORBIDDEN'});
  actor.overrides=[{permissionCode:'employees.wages.read',effect:'deny'}];
  await expect(call({op:'list'})).rejects.toMatchObject({reason:'AUTH_FORBIDDEN'});
});
