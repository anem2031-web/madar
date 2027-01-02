import {randomUUID} from 'node:crypto';
import {expect,test} from 'vitest';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {Dashboard} from '../../client/src/app/layouts/Dashboard.tsx';
import {validDay,validFavorites} from '../../shared/workspace.ts';
import {initialRolePermissions} from '../../shared/permissions/catalog.ts';
import {createWorkspace} from './workspace.ts';
import {auditOutbox,favorites,posts} from '../../database/schema/index.ts';
import type {DatabaseConnection} from '../core/database/connection.ts';
import type {AuthRequest,AuthService} from './auth/service.ts';

test('only distinct authorized shortcuts are allowed, up to eight',()=>{
 const allowed=Array.from({length:9},(_,i)=>'/page'+i);
 expect(validFavorites(allowed.slice(1),allowed)).toBe(true);
 for(const paths of [allowed,['/users'],['/page1','/page1'],['//external'],[{}],null])expect(validFavorites(paths,allowed)).toBe(false);
 expect(validFavorites([],allowed)).toBe(true);
});
test('calendar rejects impossible dates and noncanonical input',()=>{
 expect(validDay('2028-02-29')).toBe(true);
 for(const date of ['2027-02-29','2026-09-31','2027-1-01','2026-12-05Z',null])expect(validDay(date)).toBe(false);
});
test('publishing is not granted to entire roles',()=>{
 for(const role of Object.values(initialRolePermissions))expect(role).not.toContain('workspace.publish');
});
function setup(grants:string[],stored?:{version:number;paths:string[]}){
 const user={id:randomUUID(),roleId:randomUUID(),roleCode:'hr',rolePermissions:grants,overrides:[]};
 const writes=new Map<unknown,unknown>();
 const tx={
  select:()=>({from:(table:unknown)=>({where:()=>{
    const rows=table===favorites&&stored?[stored]:[];
    return Object.assign(rows,{for:()=>rows});
  }})}),
  insert:(table:unknown)=>({values:(values:unknown)=>writes.set(table,values)}),
  update:(table:unknown)=>({set:(values:unknown)=>({where:()=>writes.set(table,values)})})
 };
 const db={transaction:(fn:(arg:unknown)=>unknown)=>fn(tx)} as unknown as DatabaseConnection;
 const auth={checkMutation:async()=>{},authorizeInTransaction:async(_:unknown,_r:unknown,_p:string,_n:Date,actor:(a:unknown)=>void)=>{actor(user);return {user}}} as unknown as AuthService;
 return {run:createWorkspace(db,auth),writes,user,request:{requestId:randomUUID()} as AuthRequest};
}
const permission='employees.read';
test('the authenticated user owns the saved list and audit records the action',async()=>{
 const {request,run,writes,user}=setup([permission]);
 const paths=['/employees'];
 await run(request,{op:'favorites',paths,version:0,permission});
 expect(writes.get(favorites)).toEqual({paths,userId:user.id,version:1});
 expect(writes.get(auditOutbox)).toMatchObject([{action:'leave_config.favorites',actorUserId:user.id,result:'success'}]);
});
test('stale edits return the latest accessible shortcuts without overwriting another device',async()=>{
 const {request,run,writes}=setup([permission],{version:2,paths:['/employees','/users']});
 expect(await run(request,{op:'favorites',paths:[],version:1,permission})).toMatchObject({value:{version:2,paths:['/employees'],conflict:true}});
 expect(writes.has(favorites)).toBe(false);
});
test('server rejects forbidden links and publishing without both permissions',async()=>{
 const {request,run,writes}=setup([permission]);
 await expect(run(request,{op:'favorites',paths:['/users'],version:0,permission})).rejects.toThrow();
 await expect(run(request,{op:'publish',permission,kind:'event',day:'2027-02-01',id:randomUUID(),title:'Title',body:'Body'})).rejects.toThrow();
 expect(writes.has(favorites)||writes.has(posts)).toBe(false);
});
test('a permitted event is saved with server identity and no message body in audit',async()=>{
 const {request,run,writes,user}=setup([permission,'workspace.read','workspace.publish']);
 await run(request,{op:'publish',permission,kind:'event',day:'2027-02-01',id:randomUUID(),title:'Title',body:'Private content'});
 expect(writes.get(posts)).toMatchObject({author:user.id,day:'2027-02-01'});
 expect(JSON.stringify(writes.get(auditOutbox))).not.toContain('Private content');
});
test('unlinked accounts see guidance in both languages, never a borrowed balance',()=>{
 for(const language of ['ar','en'] as const){
  const markup=renderToStaticMarkup(createElement(Dashboard,{info:{paths:[],version:0,linked:null},month:'2027-01',language,username:'User',permissions:[permission],permission,go:()=>{},write:async()=>false,shortcuts:null,busy:false,onMonth:()=>{}}));
  expect(markup).toContain(language==='ar'?'ربط حسابك':'link your employee');
  expect(markup).not.toContain('type="date"');
 }
});
