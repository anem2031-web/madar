import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {test,expect} from 'vitest';
import {fileRights,maxBytes} from '../../../shared/annual-leave/files.ts';
import {permissionCodes,initialRolePermissions} from '../../../shared/permissions/catalog.ts';
import type {AuthUser} from '../auth/store.ts';
import {rights} from '../../../shared/annual-leave/workflow.ts';
import {validate} from './policy.ts';
import {chunks,decodeFile} from './file-content.ts';
import {canAppend,claimFiles} from './files.ts';
import {removeExpired} from './file-cleanup.ts';
import type {DatabaseConnection,DatabaseTransaction} from '../../core/database/connection.ts';
import {leaveFiles,leaveFileParts} from '../../../database/schema/index.ts';

const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=';
test('cleanup locks and rechecks temporary rows before deleting parts and metadata',async()=>{
  const removed:unknown[]=[];
  const candidate=[{id:randomUUID()}];
  let expired=false;
  const tx={select:()=>({from:()=>({where:()=>({for:()=>expired?candidate:[]})})}),
    delete:(table:unknown)=>({where:()=>removed.push(table)})};
  const db={db:{select:()=>({from:()=>({where:()=>({orderBy:()=>({limit:()=>candidate})})})})},
    transaction:(work:(t:unknown)=>unknown)=>work(tx)} as unknown as DatabaseConnection;
  await removeExpired(db,new Date());
  expect(removed).toEqual([]);
  expired=true;
  await removeExpired(db,new Date());
  expect(removed).toEqual([leaveFileParts,leaveFiles]);
});
test('submission fails if the upload permission was revoked or a file was already linked',async()=>{
  const tx={update:()=>({set:()=>({where:()=>[{affectedRows:0}]})})} as unknown as DatabaseTransaction;
  const actor={id:randomUUID(),rolePermissions:[fileRights.upload],overrides:[]} as unknown as AuthUser;
  const attach=(user:AuthUser)=>claimFiles(tx,user,randomUUID(),[randomUUID()],new Date(),randomUUID());
  await expect(attach(actor)).rejects.toThrow('evidence');
  await expect(attach({...actor,rolePermissions:[]})).rejects.toThrow('blocked');
});
test('rejects mismatched, empty, truncated and trailing content',()=>{
  expect(decodeFile('png',png)).toBeDefined();
  expect(decodeFile('jpg',png)).toBeUndefined();
  expect(decodeFile('png','')).toBeUndefined();
  expect(decodeFile('png',png.slice(0,44))).toBeUndefined();
  expect(decodeFile('png',Buffer.concat([Buffer.from(png,'base64'),Buffer.of(1)]).toString('base64'))).toBeUndefined();
});
test('checks PDF termination, active content and file limit',()=>{
  const pdf=(value:string)=>Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Page '+value+' >>\nendobj\nstartxref\n15\n%%EOF').toString('base64');
  expect(decodeFile('pdf',pdf(''))).toBeDefined();
  expect(decodeFile('pdf',pdf('/JS'))).toBeUndefined();
  expect(decodeFile('pdf',pdf(' '.repeat(maxBytes)))).toBeUndefined();
});
test('ten MiB are reconstructed from ten ordered parts',()=>{
  const bytes=Buffer.alloc(maxBytes,24);bytes[0]=2;
  const rows=[...chunks(bytes)];
  expect(rows).toHaveLength(10);
  expect(Buffer.concat(rows).equals(bytes)).toBe(true);
});
test('file identifiers can be supplied only at filing, at most five distinct identifiers',()=>{
  const c={kind:'review',employeeId:randomUUID(),action:'submit',start:'2026-12-01',end:'2026-12-02',note:''} as const;
  const ids=Array.from({length:5},()=>randomUUID());
  expect(()=>validate({...c,fileIds:ids})).not.toThrow();
  for(const fileIds of [[...ids,randomUUID()],[ids[0],ids[0]],['bad']])
    expect(()=>validate({...c,fileIds})).toThrow('invalid');
  expect(()=>validate({kind:'review',employeeId:c.employeeId,id:randomUUID(),action:'approve',note:'',fileIds:ids})).toThrow('invalid');
});
test('only authorized submitter or HR can append to open requests',()=>{
  const u={id:randomUUID(),roleCode:'system_admin',rolePermissions:[rights.submit,fileRights.upload],overrides:[]} as unknown as AuthUser;
  const r={state:'pending',submittedBy:u.id,evidence:'approval'} as Parameters<typeof canAppend>[1];
  expect(canAppend(u,r)).toBe(true);
  expect(canAppend({...u,id:randomUUID()},r)).toBe(false);
  expect(canAppend({...u,id:randomUUID(),roleCode:'hr'},r)).toBe(true);
  expect(canAppend({...u,overrides:[{permissionCode:fileRights.upload,effect:'deny'}]},r)).toBe(false);
  for(const state of ['approved','rejected','withdrawn'])expect(canAppend(u,{...r,state})).toBe(false);
});
test('migration creates indexes before relationships and grants no roles',()=>{
  const sql=readFileSync('database/migrations/0016_leave_files.sql','utf8');
  expect(sql.lastIndexOf('CREATE INDEX')).toBeLessThan(sql.indexOf('ADD CONSTRAINT'));
  expect(sql).not.toContain('role_permissions');
  for(const code of Object.values(fileRights)){
    expect(permissionCodes.filter(x=>x===code)).toHaveLength(1);
    expect(sql).toContain(code);
    expect(Object.values(initialRolePermissions).flat()).not.toContain(code);
  }
});
