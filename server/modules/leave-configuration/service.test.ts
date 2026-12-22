import {randomUUID} from 'node:crypto';
import {expect,test,vi} from 'vitest';
import {initialRolePermissions} from '../../../shared/permissions/catalog.ts';
import type {Command} from '../../../shared/leave-configuration/contracts.ts';
import {normalizeAuditEvent} from '../../core/audit/event.ts';
import type {DatabaseConnection} from '../../core/database/connection.ts';
import type {WriteOperationReceipt,WriteOperationsTransaction} from '../../core/write-operations/store.ts';
import type {AuthService} from '../auth/service.ts';
import type {AuthAudit,AuthUser} from '../auth/store.ts';
import {AuthFault} from '../auth/errors.ts';
import type {UsersService} from '../users/service.ts';
import type {Sources} from './policy.ts';
import {RevisionConflict} from './revision.ts';
import {createConfigurationService} from './service.ts';

type Tx=WriteOperationsTransaction & {source:Sources;busy:boolean;appendAudit:(event:AuthAudit)=>void};
vi.mock('../auth/repository.ts',()=>({authTransaction:(tx:Tx)=>tx,permissionSetReader:()=>undefined}));
vi.mock('../../core/write-operations/repository.ts',()=>({writeOperationsTransaction:(tx:Tx)=>tx}));
vi.mock('./repository.ts',()=>({load:(tx:Tx)=>{
  if(tx.busy)throw new RevisionConflict('busy');
  return tx.source;
}}));
vi.mock('./persist.ts',()=>({persist:(tx:Tx)=>({id:randomUUID(),revision:++tx.source.view.revision})}));

// Serialized, rollback-capable test transactions exercise the real service, guards and receipt logic.
function fixture(){
  const id=randomUUID();
  const actor:AuthUser={id,roleId:randomUUID(),roleCode:'hr',rolePermissions:[...initialRolePermissions.hr],overrides:[],
    username:'fixture',accountStatus:'active',mustChangePassword:false,authVersion:1,passwordHash:''};
  const source:Sources={covered:true,affected:0,dependent:0,rest:[],view:{section:'annual',revision:0,
    clockRevision:1,today:'2026-12-18',people:[],candidates:[],roles:[],routing:null,definitions:[
      {id,name:'sen',nameEn:'Annual',version:1,annual:'21',senior:'30',eligible:true}],
    annual:[],branches:[],holidays:[],exceptions:[],links:[],history:[],more:false}};
  let tail=Promise.resolve();
  const state={events:[] as AuthAudit[],receipts:new Map<string,WriteOperationReceipt>(),failAudit:false,busy:false};
  const db={async transaction(run:(t:Tx)=>Promise<unknown>){
    const previous=tail;
    let done!:()=>void;
    tail=new Promise(resolve=>{done=resolve;});
    await previous;
    const receipts=structuredClone(state.receipts);
    const events:AuthAudit[]=[];
    const tx:Tx={busy:state.busy,source:structuredClone(source),
      appendAudit(event){
        if(state.failAudit)throw Error('audit storage');
        normalizeAuditEvent({...event,occurredAt:event.occurredAt.toISOString()});
        events.push(event);
      },
      async claimWriteOperation(r){
        const existing=receipts.get(r.operationId);
        if(existing)return existing;
        receipts.set(r.operationId,r);return r;
      },
      async completeWriteOperation(key,token,response){
        const r=receipts.get(key);
        if(!r||r.reservationToken!==token)return false;
        r.response=response;return true;
      },
      async cancelWriteOperation(key,token){if(receipts.get(key)?.reservationToken===token)receipts.delete(key);}
    };
    try{
      const value=await run(tx);
      state.receipts=receipts;state.events.push(...events);source.view=tx.source.view;
      return value;
    }finally{done();}
  }} as unknown as DatabaseConnection;
  const request={requestId:randomUUID(),peer:'local'};
  const auth={checkMutation:vi.fn(),securityKey:()=>Buffer.alloc(32),authorizeInTransaction:async(
    _tx:Tx,_request:unknown,_permission:string,_now:Date,notify:(actor:AuthUser)=>void)=>{
      notify(actor);return {user:actor};
    }} as unknown as AuthService;
  const svc=createConfigurationService(db,auth,{} as UsersService,randomUUID());
  const command:Command={kind:'prepare',id:null,definitionId:id,rules:{count:'working',divisor:'actual',evidence:'optional'}};
  async function input(){
    const r=await svc.preview(request,{revision:0,command});
    if(!r.ok)throw Error(r.problem);
    return {command,revision:0,operationId:randomUUID(),token:r.value.token};
  }
  return {source,state,actor,input,read:()=>svc.read(request,{section:'annual'}),save:(data:Awaited<ReturnType<typeof input>>)=>svc.save(request,data)};
}
test('denying type access hides draft definitions and stops preparation and replay',async()=>{
  const t=fixture(),data=await t.input();
  const visible=await t.read();
  expect(visible.ok && visible.value.definitions.length).toBe(1);
  await t.save(data);
  t.actor.overrides=[{permissionCode:'leave.types.read',effect:'deny'}];
  const hidden=await t.read();
  expect(hidden.ok && hidden.value.definitions).toEqual([]);
  await expect(t.input()).rejects.toBeInstanceOf(AuthFault);
  await expect(t.save(data)).rejects.toBeInstanceOf(AuthFault);
});

test('ten matching requests return a single write and nine safe replays',async()=>{
  const t=fixture(),data=await t.input();
  const replies=await Promise.all(Array.from({length:10},()=>t.save(data)));
  expect(replies[0]).toMatchObject({ok:true,value:{revision:1}});
  expect(replies.every(row=>JSON.stringify(row)===JSON.stringify(replies[0]))).toBe(true);
  expect(t.state.receipts.size).toBe(1);
  expect(t.state.events.filter(e=>e.action==='leave_config.replay')).toHaveLength(9);
  expect(JSON.stringify(t.state.events)).not.toContain(data.token);
  expect(await t.save({...data,token:'b'.repeat(64)})).toEqual({ok:false,problem:'stale'});
});
test('a lost permission blocks initial writes and receipt reads',async()=>{
  const t=fixture(),data=await t.input();
  t.actor.overrides=[{permissionCode:'leave.annual.prepare',effect:'deny'}];
  await expect(t.save(data)).rejects.toBeInstanceOf(AuthFault);
  expect(t.state.receipts.size).toBe(0);
  t.actor.overrides=[];
  expect((await t.save(data)).ok).toBe(true);
  t.actor.overrides=[{permissionCode:'leave.annual.prepare',effect:'deny'}];
  await expect(t.save(data)).rejects.toBeInstanceOf(AuthFault);
  expect(t.state.events.at(-1)?.result).toBe('denied');
});
test('a failed audit rolls back the change and receipt and a retry can proceed',async()=>{
  const t=fixture(),data=await t.input();
  t.state.failAudit=true;
  await expect(t.save(data)).rejects.toThrow('audit storage');
  expect(t.source.view.revision).toBe(0);
  expect(t.state.receipts.size).toBe(0);
  t.state.failAudit=false;
  expect((await t.save(data)).ok).toBe(true);
});
test('a changed clock or concurrent write invalidates the preview and rolls back the reservation',async()=>{
  const t=fixture(),data=await t.input();
  t.source.view.clockRevision++;
  expect(await t.save(data)).toEqual({ok:false,problem:'stale'});
  expect(t.state.receipts.size).toBe(0);
  const fresh=await t.input();
  const replies=await Promise.all([t.save(fresh),t.save({...fresh,operationId:randomUUID()})]);
  expect(replies.filter(r=>r.ok)).toHaveLength(1);
  expect(t.state.receipts.size).toBe(1);
});
test('only the denial survives a busy revision, and failed auditing rolls back even that denial',async()=>{
  const t=fixture(),request=await t.input();
  t.state.busy=true;
  t.state.failAudit=true;
  await expect(t.save(request)).rejects.toThrow('audit storage');
  expect(t.state.events.filter(e=>e.result==='denied')).toHaveLength(0);
  expect(t.state.receipts.size).toBe(0);
  t.state.failAudit=false;
  expect(await t.save(request)).toEqual({ok:false,problem:'busy'});
  expect(t.state.receipts.size).toBe(0);
  expect(t.source.view.revision).toBe(0);
  expect(t.state.events.at(-1)).toMatchObject({result:'denied',reasonCode:'busy',metadata:{operationId:request.operationId}});
  t.state.busy=false;
  const saved=await t.save(request);
  expect(saved).toMatchObject({ok:true,value:{revision:1}});
  t.state.busy=true;
  expect(await t.save(request)).toEqual(saved);
  expect(t.state.receipts.size).toBe(1);
  expect(t.source.view.revision).toBe(1);
});
