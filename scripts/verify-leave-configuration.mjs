// Explicit madartest target only. No environment files or production connection fallback.
import {createConnection} from 'mysql2/promise';
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync,existsSync,unlinkSync} from 'node:fs';
import {isDeepStrictEqual as equal} from 'node:util';
import {permissionCodes,initialRolePermissions} from '../shared/permissions/catalog.ts';
const mode=process.argv[2];
function check(ok,code) { if (!ok) throw Object.assign(new Error('Validation failed'),{code}); }
const address=process.env.MADAR_TEST_DATABASE_URL;
check(address && URL.canParse(address),'TEST_URL_REQUIRED');
const url=new URL(address);
check(url.protocol==='mysql:' && url.host==='gateway01.ap-southeast-1.prod.aws.tidbcloud.com:4000' &&
  url.pathname==='/madartest' && !!url.password && !!url.username && !url.search && !url.hash, 'TEST_ONLY');
const read=path=>readFileSync(path,'utf8');
const digest=value=>createHash('sha256').update(typeof value==='string'?value:JSON.stringify(value)).digest('hex');
const dir='database/migrations/';
const journal=JSON.parse(read(dir+'meta/_journal.json')).entries;
const migrations=journal.map(e=>({...e,hash:digest(read(dir+e.tag+'.sql'))}));
const migration=migrations[10];
check(journal.length===11 && migration.tag==='0010_annual_leave_configuration' &&
  migration.hash==='e7d058fceb3b8608de17a9a8dd1c6a694fc259dcb8d7f1ec9310107b44b16ef6' &&
  migration.when===1797620415813,'CHECK_MIGRATION');
const old=JSON.parse(read(dir+'meta/0009_snapshot.json')).tables;
const next=JSON.parse(read(dir+'meta/0010_snapshot.json')).tables;
check(Object.keys(old).every(name=>equal(old[name],next[name])),'OLD_STRUCTURE');
const baselineCodes=['employees.opening.correct','employees.opening.document','employees.rest.manage','employees.service.manage'];
const added=permissionCodes.filter(p=>(p.startsWith('leave.')&&!p.startsWith('leave.types.')&&!p.startsWith('leave.balance.')&&!p.startsWith('leave.entitlement.'))||p==='users.link_employee');
const finalCodes=baselineCodes.concat(added).sort();
const baselineDigest='e4fbfb82f2cc48b0695e694c4c20c240f2c146daf8f337da00b9465371cf5e5d';
const now=()=>new Date().toISOString();
const rows=async(db,q,values=[])=>(await db.query(q,values))[0];
async function connect(){
  const db=await createConnection({host:url.hostname,port:4000,database:'madartest',
    user:decodeURIComponent(url.username),password:decodeURIComponent(url.password),
    timezone:'Z',connectTimeout:12000,ssl:{minVersion:'TLSv1.2',rejectUnauthorized:true,verifyIdentity:true}});
  try {
    check((await rows(db,'SELECT DATABASE() AS db'))[0].db==='madartest','TARGET');
    check((await rows(db,"SHOW STATUS LIKE 'Ssl_cipher'")).some(r=>r.Value),'TLS_REQUIRED');
    return db;
  }catch(e){await db.end();throw e;}
}
async function ledger(db,version){
  const list=await rows(db,'SELECT id,hash,created_at FROM madartest.__drizzle_migrations ORDER BY created_at,id');
  check(list.length===version+1,'LEDGER_COUNT');
  for(const [i,e] of list.entries())check(e.hash===migrations[i].hash&&Number(e.created_at)===migrations[i].when,'LEDGER_'+i);
  check(digest(list.slice(0,10))===baselineDigest,'LEDGER_BASELINE');
  return list;
}
const metadataFile='docs/LEAVE_CONFIGURATION_TEST_MIGRATION.json';
const tablesOf=schema=>Object.keys(schema).sort();
const qname=t=>'madartest.'+String.fromCharCode(96)+t+String.fromCharCode(96);
const attr="TABLE_SCHEMA='madartest' AND TABLE_NAME <> '__drizzle_migrations'";
const readJSON=f=>JSON.parse(read(f));
const serialize=x=>JSON.stringify(x,null,2)+'\n';
const save=(path,data,flag='w')=>writeFileSync(path,serialize(data),{flag});
const normalizeType=s=>s.toLowerCase().replace(/^(tinyint|smallint|int|bigint)\(\d+\)/,'$1').replace(/^boolean$/,'tinyint');
const expr=s=>String(s??'').toLowerCase().replace(/[\s`]/g,'');
async function inspect(db,schema,expectedCodes){
  check((await rows(db,'SELECT DATABASE() AS db'))[0].db==='madartest','TARGET');
  const names=tablesOf(schema);
  const actual=await rows(db,"SELECT TABLE_NAME AS t,TABLE_TYPE AS kind FROM information_schema.TABLES WHERE TABLE_SCHEMA='madartest' ORDER BY TABLE_NAME");
  check(actual.every(x=>x.kind==='BASE TABLE') && equal(actual.map(x=>x.t),['__drizzle_migrations',...names].sort()),'TABLE_SET');
  const columns=await rows(db,'SELECT TABLE_NAME AS t,COLUMN_NAME AS c,COLUMN_TYPE AS ty,IS_NULLABLE AS nullable,COLUMN_DEFAULT AS defval,EXTRA AS extraInfo,CHARACTER_SET_NAME AS cs,COLLATION_NAME AS coll,GENERATION_EXPRESSION AS gen FROM information_schema.COLUMNS WHERE '+attr+' ORDER BY TABLE_NAME,ORDINAL_POSITION');
  const indexes=await rows(db,'SELECT TABLE_NAME AS t,INDEX_NAME AS ix,COLUMN_NAME AS c,NON_UNIQUE AS nonuniq,SUB_PART AS prefixLen FROM information_schema.STATISTICS WHERE '+attr+' ORDER BY TABLE_NAME,INDEX_NAME,SEQ_IN_INDEX');
  const fks=await rows(db,"SELECT k.TABLE_NAME AS t,k.CONSTRAINT_NAME AS fk,k.COLUMN_NAME AS c,k.REFERENCED_TABLE_NAME AS dest,k.REFERENCED_COLUMN_NAME AS col,k.REFERENCED_TABLE_SCHEMA AS targetSchema,r.UPDATE_RULE AS upd,r.DELETE_RULE AS del FROM information_schema.KEY_COLUMN_USAGE k JOIN information_schema.REFERENTIAL_CONSTRAINTS r ON k.CONSTRAINT_SCHEMA=r.CONSTRAINT_SCHEMA AND k.TABLE_NAME=r.TABLE_NAME AND k.CONSTRAINT_NAME=r.CONSTRAINT_NAME WHERE k.TABLE_SCHEMA='madartest' AND k.REFERENCED_TABLE_NAME IS NOT NULL ORDER BY k.TABLE_NAME,k.CONSTRAINT_NAME,k.ORDINAL_POSITION");
  const stats={applicationTables:names.length,columns:columns.length,indexesAndKeys:0,foreignKeys:0};
  for(const name of names){
    const t=schema[name],cols=columns.filter(r=>r.t===name),idx=indexes.filter(r=>r.t===name),refs=fks.filter(r=>r.t===name);
    check(cols.length===Object.keys(t.columns).length,'COL_COUNT_'+name.toUpperCase());
    for(const row of cols){
      const c=t.columns[row.c],code='COL_'+name.toUpperCase()+'_'+row.c.toUpperCase();
      check(c,code);
      const type=normalizeType(row.ty)+(row.cs?' character set '+row.cs+' collate '+row.coll:'');
      check(type===normalizeType(c.type),code+'_TYPE');
      check((row.nullable==='NO')===c.notNull,code+'_NULL');
      check((row.defval===null?null:String(row.defval))===(c.default===undefined?null:String(c.default).replace(/^'|'$/g,'')),code+'_DEFAULT');
      check(expr(row.gen)===expr(c.generated?.as)&&row.extraInfo.toLowerCase()===(c.generated?'virtual generated':''),code+'_GENERATED');
    }
    const expected={...t.indexes,PRIMARY:{columns:Object.values(t.compositePrimaryKeys)[0].columns,isUnique:true}};
    check(new Set(idx.map(i=>i.ix)).size===Object.keys(expected).length,'INDEX_COUNT_'+name.toUpperCase());
    for(const [key,k] of Object.entries(expected)){
      const list=idx.filter(i=>i.ix===key);
      check(equal(list.map(i=>i.c),k.columns)&&list.every(r=>r.prefixLen===null&&Number(r.nonuniq)===Number(!k.isUnique)),'INDEX_'+key.toUpperCase());
      stats.indexesAndKeys++;
    }
    check(new Set(refs.map(i=>i.fk)).size===Object.keys(t.foreignKeys).length,'FK_COUNT_'+name.toUpperCase());
    for(const k of Object.values(t.foreignKeys)){
      const list=refs.filter(r=>r.fk===k.name);
      check(equal(list.map(r=>r.c),k.columnsFrom)&&equal(list.map(r=>r.col),k.columnsTo)&&list.every(r=>r.dest===k.tableTo&&r.targetSchema==='madartest'&&r.upd.toLowerCase()===k.onUpdate&&r.del.toLowerCase()===k.onDelete),'FK_'+k.name.toUpperCase());
      stats.foreignKeys++;
    }
  }
  const counts=await rows(db,names.map(t=>"SELECT '"+t+"' AS t,COUNT(*) AS n FROM "+qname(t)).join(' UNION ALL '));
  const countMap=Object.fromEntries(names.map(t=>[t,Number(counts.find(r=>r.t===t)?.n)]));
  check(names.every(t=>countMap[t]===(t==='permissions'?expectedCodes.length:0)),'UNEXPECTED_ROWS');
  const codes=(await rows(db,'SELECT code FROM madartest.permissions ORDER BY code')).map(r=>r.code);
  check(equal(codes,expectedCodes),'CODES');
  const fingerprint=scope=>digest([columns,indexes,fks].map(set=>set.filter(r=>scope.includes(r.t))));
  return {stats,codes,countMap,metadataSha256:fingerprint(names),previousSha256:fingerprint(tablesOf(old))};
}
const summary=v=>({inventory:v.stats,metadataSha256:v.metadataSha256,permissions:v.codes,otherRows:0});
const grants=read(dir+migration.tag+'.sql').split('--> statement-breakpoint').slice(30).map(s=>s.trim());
async function verify(db){
  const report=readJSON(metadataFile);
  const list=await ledger(db,10);
  const inv=await inspect(db,next,finalCodes);
  check(inv.previousSha256===report.preflight.metadataSha256,'BASELINE_DIFFERENCE');
  check(equal(list[10],report.application.ledgerRow),'LAST_ENTRY');
  if(report.independentReadback)check(report.independentReadback.metadataSha256===inv.metadataSha256,'METADATA_CHANGED');
  return {verifiedUTC:now(),tls:true,...summary(inv),unchangedPreviousStructure:true,
    migrations:list.length,ledgerSha256:digest(list),lastId:list[10].id};
}

import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import express from 'express';
import { format } from 'mysql2';
import { sql } from 'drizzle-orm';
import { auditOutbox, employees, operationalDayVersions, restSchedules, leaveTypeDefinitions } from '../database/schema/index.ts';
import { conversionVersion, riyadhNow, shiftDate } from '../server/core/operational-day/index.ts';
import { createApp } from '../server/app.ts';
import { hashPassword } from '../server/core/auth/password.ts';
import { openDatabase } from '../server/core/database/connection.ts';
import { createAuthStore, sqlUtc } from '../server/modules/auth/repository.ts';
import { createUsersStore } from '../server/modules/users/repository.ts';
import { employeeFields } from '../server/modules/employees/tests/fields.ts';
import { emptyLeavePolicy } from '../shared/leave-center/contracts.ts';
import { resolvePageAccess } from '../shared/permissions/pages.ts';
import { linkedCandidates } from '../shared/leave-configuration/contracts.ts';

const resultFile='docs/LEAVE_CONFIGURATION_TIDB_FINAL.json';
const fixtureFile='backups/madartest-0010-active-fixture.json';
const report={decision:'D-271',followUp:'C-466',target:'madartest',startedUTC:now(),cases:[],samples:{}};
const arr=n=>Array.from({length:n},(_,i)=>i);
const ten=arr(10);
const secret=randomBytes(48).toString('base64url'),password=randomBytes(32).toString('base64url');
const ids=values=>sql.join(values.map(id=>sql`${id}`),sql`,`);
const query=async(db,q)=>(await db.execute(q))[0];
const count=async(db,q)=>Number((await query(db,q))[0].n);
const sha=value=>createHash('sha256').update(value).digest();
const sign=value=>createHmac('sha256',secret).update(value).digest();
const extra=permissionCodes.filter(p=>!finalCodes.includes(p));
const marker='E02-'+randomUUID(),branch=randomUUID(),department=randomUUID(),dayId=randomUUID(),definitionId=randomUUID();
const roles={system_admin:randomUUID(),hr:randomUUID()};
const actors=ten.map(i=>{
  const token=randomBytes(32).toString('base64url'),hash=sha(token);
  return {id:randomUUID(),session:randomUUID(),role:i%2?roles.hr:roles.system_admin,hash,username:marker+'-'+i,
    cookie:'madar_dev_session='+token,csrf:sign('csrf:'+hash.toString('hex')).toString('base64url')};
});
const employeesIds=arr(200).map(()=>randomUUID());
const baseRest={start:'2024-01-01',end:null,days:[5],reason:marker};
const futureDate=days=>shiftDate(riyadhNow(new Date()).date,days);
const started=futureDate(30);
const replacement=[31,32,33].map(futureDate).find(d=>new Date(d).getUTCDay()!==5);
const userIds=actors.map(a=>a.id);
const manifest={marker,branch,department,dayId,definitionId,roles,employeesIds,userIds,
  sessions:actors.map(a=>a.session),throttles:userIds.map(id=>sign('users:reauth:'+id).toString('hex'))};
function safe(e){
  for(let c=e;c;c=c.cause)if(typeof c.code==='string' && /^[A-Z0-9_]{2,80}$/.test(c.code))return c.code;
  return 'UNEXPECTED';
}
async function seed(connection){
  const issued=Date.now(), ts=sqlUtc(new Date(issued)), future=m=>sqlUtc(new Date(issued+60000*m));
  const passwordHash=await hashPassword(password);
  await connection.transaction(async tx=>{
    check((await query(tx,sql`SELECT DATABASE() AS db`))[0].db==='madartest','TEST_ONLY');
    await tx.execute(sql`INSERT INTO roles(id,code,name,created_at,updated_at) VALUES
      ${sql.join(Object.entries(roles).map(([code,id])=>sql`(${id},${code},${marker+code},${ts},${ts})`),sql`,`)}`);
    await tx.execute(sql`INSERT INTO permissions(code) VALUES ${sql.join(extra.map(p=>sql`(${p})`),sql`,`)}`);
    const previous=Object.entries(roles).flatMap(([code,id])=>initialRolePermissions[code]
      .filter(p=>!added.includes(p)).map(p=>sql`(${id},${p})`));
    await tx.execute(sql`INSERT INTO role_permissions(role_id,permission_code) VALUES ${sql.join(previous,sql`,`)}`);
    // These are the two approved role-assignment statements, now run against isolated fixture roles.
    for(const g of grants)await tx.execute(sql.raw(g));
    const actual=await query(tx,sql`SELECT role_id AS roleId,permission_code AS code FROM role_permissions`);
    for(const [role,id] of Object.entries(roles)){
      check(equal(actual.filter(g=>g.roleId===id).map(g=>g.code).sort(),[...initialRolePermissions[role]].sort()),'ROLE_MATRIX');
    }
    check(actual.filter(g=>added.includes(g.code)).length===8,'EIGHT_GRANTS');
    await tx.execute(sql`INSERT INTO users(id,username,password_hash,role_id,account_status,must_change_password,created_at,updated_at)
      VALUES ${sql.join(actors.map(a=>sql`(${a.id},${a.username},${passwordHash},${a.role},'active',false,${ts},${ts})`),sql`,`)}`);
    await tx.execute(sql`INSERT INTO sessions(id,token_hash,user_id,stage,auth_version,authenticated_at,absolute_expires_at,created_at,last_activity_at,expires_at)
      VALUES ${sql.join(actors.map(a=>sql`(${a.session},${a.hash},${a.id},'authenticated',1,${ts},${future(480)},${ts},${ts},${future(30)})`),sql`,`)}`);
    await tx.execute(sql`INSERT INTO branches(id,name,name_en,created_at,updated_at) VALUES(${branch},${marker},${marker},${ts},${ts})`);
    await tx.execute(sql`INSERT INTO departments(id,branch_id,name,name_en,created_at,updated_at) VALUES(${department},${branch},${marker},${marker},${ts},${ts})`);
    await tx.insert(operationalDayVersions).values({id:dayId,revision:1,effectiveDate:baseRest.start,
      startMinute:270,endMinute:270,timeZone:'Asia/Riyadh',calendarKind:'hijri',inputCalendar:'gregorian',
      inputDate:baseRest.start,conversionVersion,basisRef:null,supersedesId:null,createdBy:actors[0].id,createdAt:ts});
    await tx.insert(employees).values(employeesIds.map((id,i)=>({id,version:1,createdAt:ts,updatedAt:ts,
      ...employeeFields(branch,department,{employeeNumber:marker+'-'+String(i).padStart(3,'0'),joinedOn:baseRest.start})})));
    await tx.insert(restSchedules).values(employeesIds.slice(0,199).map(employeeId=>({employeeId,...baseRest,temporary:false})));
    await tx.insert(leaveTypeDefinitions).values({id:definitionId,name:marker,nameEn:marker,state:'draft',
      policyJson:{...emptyLeavePolicy(),balanceEffect:'annual',annualEntitlementDays:'21',annualEntitlementAfterFiveYearsDays:'30'},
      version:1,createdAt:ts,updatedAt:ts,createdBy:actors[0].id,updatedBy:actors[0].id});
  });
  report.fixture={employees:200,accounts:10,branches:1,roles:2,newGrants:8,verifiedAgainstCatalog:true};
}

async function cleanup(connection,m){
  const users=ids(m.userIds),roleIds=ids(Object.values(m.roles)),staff=ids(m.employeesIds);
  check(/^E02-[0-9a-f-]{36}$/.test(m.marker)&&m.userIds.length===10 && m.employeesIds.length===200,'MARKER');
  await connection.transaction(async tx=>{
    check((await query(tx,sql`SELECT DATABASE() db`))[0].db==='madartest','CLEANUP_TARGET');
    check(await count(tx,sql`SELECT COUNT(*) n FROM madartest.branches WHERE id=${m.branch} AND name=${m.marker}`)===1,'FIXTURE_BRANCH');
    check(await count(tx,sql`SELECT COUNT(*) n FROM madartest.users WHERE id IN (${users}) AND username LIKE ${m.marker+'-%'}`)===10,'FIXTURE_USERS');
    if(events.size)await tx.execute(sql`DELETE FROM madartest.audit_outbox WHERE event_id IN (${ids([...events])})`);
    await tx.execute(sql`DELETE FROM madartest.audit_outbox WHERE actor_user_id IN (${users})`);
    await tx.execute(sql`DELETE FROM madartest.write_operation_receipts WHERE actor_user_id IN (${users}) AND operation_code LIKE 'leave_config.%'`);
    await tx.execute(sql`DELETE FROM madartest.auth_throttles WHERE counter_key IN (${ids(m.throttles.map(h=>Buffer.from(h,'hex')))})`);
    await tx.execute(sql`DELETE FROM madartest.holiday_exceptions WHERE employee_id IN (${staff})`);
    await tx.execute(sql`DELETE FROM madartest.leave_holidays WHERE name LIKE ${m.marker+'%'} AND branch_id=${m.branch}`);
    await tx.execute(sql`DELETE FROM madartest.leave_routing WHERE approver_role IN (${roleIds}) AND reviewer_role IN (${roleIds})`);
    await tx.execute(sql`DELETE FROM madartest.annual_policies WHERE definition_id=${m.definitionId}`);
    await tx.execute(sql`DELETE FROM madartest.leave_type_definitions WHERE id=${m.definitionId} AND created_by IN (${users})`);
    await tx.execute(sql`DELETE FROM madartest.user_employee_links WHERE user_id IN (${users}) AND employee_id IN (${staff})`);
    await tx.execute(sql`DELETE FROM madartest.leave_config_history WHERE actor_id IN (${users})`);
    await tx.execute(sql`DELETE FROM madartest.employee_rest_schedules WHERE employee_id IN (${staff})`);
    await tx.execute(sql`DELETE FROM madartest.employees WHERE id IN (${staff}) AND branch_id=${m.branch}`);
    await tx.execute(sql`DELETE FROM madartest.departments WHERE id=${m.department} AND branch_id=${m.branch}`);
    await tx.execute(sql`DELETE FROM madartest.branches WHERE id=${m.branch} AND name=${m.marker}`);
    await tx.execute(sql`DELETE FROM madartest.sessions WHERE user_id IN (${users}) AND id IN (${ids(m.sessions)})`);
    await tx.execute(sql`DELETE FROM madartest.operational_day_versions WHERE id=${m.dayId} AND created_by IN (${users})`);
    await tx.execute(sql`DELETE FROM madartest.user_permission_overrides WHERE user_id IN (${users})`);
    await tx.execute(sql`DELETE FROM madartest.users WHERE id IN (${users}) AND username LIKE ${m.marker+'-%'}`);
    await tx.execute(sql`DELETE FROM madartest.role_permissions WHERE role_id IN (${roleIds})`);
    await tx.execute(sql`DELETE FROM madartest.roles WHERE id IN (${roleIds}) AND name LIKE ${m.marker+'%'}`);
    await tx.execute(sql`DELETE FROM madartest.permissions WHERE code IN (${ids(extra)})`);
  });
}

const configuredOrigin='http://127.0.0.1:3000';
let listener,origin,forceRollback=false,dropped=0,dropKey;
const pending=new Set(),plans=new Map(),events=new Set();
let trace=false;
const timings={};
function measured(tx,label){
  // Capture only SQL templates and transient parameters for EXPLAIN in this process.
  const timed=builder=>new Proxy(builder,{get(target,key){
    if(key==='then')return async (ok,no)=>{
      const statement=target.toSQL();
      const sqlText=statement.sql;
      if(trace && /^select /i.test(sqlText) && !sqlText.includes(';'))plans.set(sqlText,statement);
      const table=sqlText.includes('AS config_rows')?'configuration_snapshot':sqlText.match(/from .([a-z_]+)./)?.[1]??'other';
      const group=timings[label]??={};
      const name=table+(/for update/i.test(sqlText)?'_locked':'');
      const start=performance.now();
      try{return ok(await target);}catch(e){return no(e);}
      finally{(group[name]??=[]).push(Math.round(performance.now()-start));}
    };
    return (...args)=>timed(target[key](...args));
  }});
  return new Proxy(tx,{get(target,key){
    if(key==='insert')return table=>{
      const builder=target.insert(table);
      if(table!==auditOutbox)return builder;
      return {values(values){
        for(const x of [values].flat())events.add(x.eventId);
        return builder.values(values);
      }};
    };
    if(key==='select')return (...args)=>timed(target.select(...args));
    const value=target[key];
    return typeof value==='function'?value.bind(target):value;
  }});
}
let stage='cases';
async function serve(connection){
  const configurationDatabase={transaction(work){
    const task=connection.transaction(async tx=>{
      const result=await work(measured(tx,stage));
      if(forceRollback && result?.ok===true && result.value?.revision && result.value?.id){
        forceRollback=false;
        throw new Error('Test-only rollback before commit');
      }
      return result;
    });
    pending.add(task);task.then(()=>pending.delete(task),()=>pending.delete(task));
    return task;
  }};
  const app=express();
  app.use((req,res,next)=>{
    if(dropKey && req.headers['x-test-discard']===dropKey){
      const end=res.end;
      res.end=function(...args){
        if(res.statusCode!==200)return end.apply(this,args);
        dropped++;req.socket.destroy();return res;
      };
    }
    next();
  });
  app.use(createApp({authStore:createAuthStore(connection),usersStore:createUsersStore(connection),
    configurationDatabase,authConfig:{origin:configuredOrigin,secret},pingDatabase:connection.ping}));
  listener=app.listen(0,'127.0.0.1');
  await once(listener,'listening');
  origin='http://127.0.0.1:'+listener.address().port;
}
async function send(i,path,input,drop=false){
  const actor=actors[i],start=performance.now();
  const response=await fetch(origin+'/api/trpc/leaveConfig.'+path,{method:'POST',headers:{origin:configuredOrigin,
    cookie:actor.cookie,'content-type':'application/json','x-madar-csrf':actor.csrf,...(drop?{'x-test-discard':dropKey}:{})},
    body:JSON.stringify(input),signal:AbortSignal.timeout(60000),redirect:'manual'});
  const raw=await response.text(),body=JSON.parse(raw);
  check(response.headers.get('cache-control')==='no-store','HTTP_CACHE');
  check(!raw.includes(password)&&!raw.includes(actor.cookie)&&!/password_hash|token_hash|insert into|select .* from/i.test(raw),'PRIVATE_RESPONSE');
  return {status:response.status,code:body.error?.message,data:body.result?.data,ms:Math.round(performance.now()-start),bytes:Buffer.byteLength(raw)};
}
function value(result){
  check(result.status===200 && result.data?.ok===true,'HTTP_'+result.status+'_'+String(result.data?.problem??result.code??'ERROR').toUpperCase());
  return result.data.value;
}
const denied=r=>check(r.status===403&&r.code==='AUTH_FORBIDDEN','DENIAL_'+r.status);
const problem=(r,reason)=>check(r.status===200&&r.data?.ok===false&&r.data.problem===reason,'EXPECTED_'+reason.toUpperCase()+'_'+r.status);
const readView=(i,section,filter={})=>send(i,'read',{section,...filter});
const revision=db=>count(db,sql`SELECT COALESCE(MAX(revision),0) n FROM madartest.leave_config_history`);
const preview=(i,command,revision)=>send(i,'preview',{command,revision});
const prepare={kind:'prepare',id:null,definitionId,rules:{count:'working',divisor:'actual',evidence:'optional'}};
const holiday=suffix=>({kind:'holiday',id:null,holiday:{name:marker+suffix,nameEn:marker+suffix,branchId:branch,start:started,end:started}});
const link=(i,employeeId)=>({kind:'link',userId:userIds[i],employeeId,reason:marker});
const exception=(holidayId,idx=0)=>({kind:'exception',id:null,exception:{employeeId:employeesIds[idx],holidayId,original:started,replacement,start:started,end:null,reason:marker}});
const approval={approverRole:roles.hr,reviewerRole:roles.hr,approverBackup:null,reviewerBackup:null,allowChange:true,
  allowCancellation:false,retro:'limited',retroDays:5,retroCount:'working',completionDays:5,reminderDays:1,scope:'new'};
function attempt(p,rev){
  return {command:p.command,revision:rev,token:p.token,operationId:randomUUID(),...(p.command.kind==='link'?{currentPassword:password}:{})};
}
async function request(db,i,c){
  const rev=await revision(db),v=value(await preview(i,c,rev));
  check(!v.warnings.length,'BLOCKED_PREVIEW');return attempt(v,rev);
}
async function saveNew(db,i,c){return value(await send(i,'save',await request(db,i,c)));}
async function group(items,work){
  const all=await Promise.allSettled(items.map(work)),failure=all.find(x=>x.status==='rejected');
  if(failure)throw failure.reason;
  return all.map(x=>x.value);
}
async function test(name,work){
  const item={name,passed:false};report.cases.push(item);
  try{Object.assign(item,await work());item.passed=true;}
  catch(e){item.reason=safe(e);}
  console.log(name,item.passed?'PASS':item.reason);
}
function conflict(response){
  problem(response,response.data?.problem==='busy'?'busy':'stale');
}
async function scenarios(connection){
  const db=connection.db;
  const first=value(await readView(1,'annual'));
  check(first.revision===0&&first.definitions[0]?.eligible&&first.annual.length===0,'PRISTINE_VIEW');
  const hrSession={state:'authenticated',permissions:[...initialRolePermissions.hr]};
  trace=true;
  await test('role_matrix_routes_and_denials',async()=>{
    check(resolvePageAccess({session:hrSession,pathname:'/settings/leave'}).kind==='redirect','ROUTE_REDIRECT');
    check(resolvePageAccess({session:hrSession,pathname:'/leave-center/annual'}).kind==='render','ROUTE_ALLOW');
    denied(await readView(1,'routing'));
    denied(await readView(1,'link',{userId:userIds[8]}));
    denied(await readView(0,'holidays',{search:marker}));
    denied(await preview(0,prepare,0));
    denied(await preview(1,{kind:'activate',id:definitionId,effective:started,reason:''},0));
    problem(await preview(0,link(0,employeesIds[1]),0),'self');
    const projected=value(await readView(0,'link',{userId:userIds[8],search:marker}));
    check(projected.people.length===25&&!('iban' in projected.people[0]),'PROJECTION');
    const base=value(await readView(0,'routing'));
    check(base.candidates.length===10&&base.roles.length===2,'ROLE_VIEW');
    problem(await preview(0,{kind:'routing',routing:{...approval,approverBackup:userIds[9]}},0),'invalidBackup');
    return {projected:projected.people.length,deniedCalls:5};
  });
  await test('first_revision_race',async()=>{
    const [a,b]=await group([1,3],async i=>attempt(value(await preview(i,prepare,0)),0));
    const results=await group([1,3],(i,index)=>send(i,'save',index?b:a));
    check(results.filter(r=>r.data?.ok).length===1,'FIRST_WINNER');
    conflict(results.find(r=>!r.data?.ok));
    check(await revision(db)===1,'FIRST_REVISION');
    return {commits:1,stale:1};
  });

  async function race(entries){
    const rev=await revision(db);
    const inputs=await group(entries,async ([i,c])=>attempt(value(await preview(i,c,rev)),rev));
    const results=await group(entries,([i],j)=>send(i,'save',inputs[j]));
    check(results.filter(r=>r.data?.ok).length===1 && await revision(db)===rev+1,'SINGLE_COMMIT');
    for(const r of results)if(!r.data?.ok)conflict(r);
    return value(results.find(r=>r.data?.ok));
  }
  const receipts=operation=>count(db,sql`SELECT COUNT(*) n FROM madartest.write_operation_receipts WHERE operation_id=${operation}`);
  await test('two_drafts_same_effective_date_and_cancellation',async()=>{
    const a=value(await readView(1,'annual')).annual[0],b=await saveNew(db,3,prepare);
    const activate=id=>({kind:'activate',id,effective:started,reason:marker});
    const winner=await race([[0,activate(a.id)],[2,activate(b.id)]]);
    const view=value(await readView(1,'annual'));
    check(view.annual.filter(x=>x.effective===started).length===1,'DATE_UNIQUE');
    problem(await preview(0,activate(winner.id===a.id?b.id:a.id),view.revision),'overlap');
    const past=value(await preview(0,{...activate(winner.id),effective:futureDate(-1)},view.revision));
    check(past.warnings.includes('unsupported'),'PAST_WARNING');
    problem(await send(0,'save',attempt(past,view.revision)),'unsupported');
    await saveNew(db,0,{kind:'cancel',id:winner.id,reason:marker});
    check(value(await readView(1,'annual')).annual.some(x=>x.id===winner.id && x.cancelled && !x.effective),'CANCEL');
    return {scheduled:1,cancelled:1,duplicateBlocked:true,retroactiveBlocked:true};
  });
  await test('revocation_between_preview_and_write',async()=>{
    const p=await request(db,3,prepare),id=userIds[3];
    await db.execute(sql`INSERT INTO madartest.user_permission_overrides(user_id,permission_code,effect,updated_at)
      VALUES (${id},'leave.annual.prepare','deny',${sqlUtc(new Date())})`);
    try{
      denied(await send(3,'save',p));
      check(await revision(db)===p.revision && !await receipts(p.operationId),'DENIED_COMMIT');
    }finally{
      await db.execute(sql`DELETE FROM madartest.user_permission_overrides WHERE user_id=${id} AND permission_code='leave.annual.prepare' AND effect='deny'`);
    }
  });
  await test('forced_rollback_before_commit_and_retry',async()=>{
    const c=holiday('-rollback'),p=await request(db,0,c);
    forceRollback=true;
    try{
      const failed=await send(0,'save',p);
      check(!forceRollback && failed.status===500,'ROLLBACK_FAULT');
    }finally{forceRollback=false;}
    check(await revision(db)===p.revision && !await receipts(p.operationId) &&
      !await count(db,sql`SELECT COUNT(*) n FROM madartest.leave_holidays WHERE name=${c.holiday.name}`),'PARTIAL_WRITE');
    check(value(await send(0,'save',p)).revision===p.revision+1,'RETRY');
  });
  await test('lost_response_and_changed_payload',async()=>{
    const p=await request(db,1,prepare);
    dropKey=randomUUID();
    let lost=false;
    try{await send(1,'save',p,true);}catch{lost=true;}finally{dropKey=undefined;}
    check(lost && dropped===1 && await receipts(p.operationId)===1,'RESPONSE_NOT_DROPPED');
    const replay=value(await send(1,'save',p));
    problem(await send(1,'save',{...p,command:{...prepare,rules:{...prepare.rules,count:'calendar'}}}),'stale');
    check(replay.revision===p.revision+1 && await revision(db)===replay.revision,'DUPLICATED_AFTER_LOSS');
  });
  await test('ten_simultaneous_submissions_same_operation',async()=>{
    const p=await request(db,1,prepare);
    const responses=await group(ten,()=>send(1,'save',p));
    const saved=responses.map(value);
    check(saved.every(x=>equal(x,saved[0])) && await revision(db)===p.revision+1 &&
      await receipts(p.operationId)===1,'REPLAY');
    return {requests:10,commits:1,replays:9,maxMs:Math.max(...responses.map(x=>x.ms))};
  });
  await test('holiday_employee_exception_and_concurrent_rest_change',async()=>{
    const h=await saveNew(db,0,holiday('-public')),c=exception(h.id);
    const missing=value(await preview(1,exception(h.id,199),h.revision));
    check(missing.warnings.includes('missingRest'),'MISSING_REST');
    problem(await send(1,'save',attempt(missing,h.revision)),'missingRest');
    const p=await request(db,1,c);
    const change=async(tx,d)=>{
      await tx.execute(sql`UPDATE madartest.employees SET version=version+1 WHERE id=${employeesIds[0]} AND branch_id=${branch}`);
      await tx.execute(sql`UPDATE madartest.employee_rest_schedules SET weekdays=JSON_ARRAY(${d}) WHERE employee_id=${employeesIds[0]}`);
    };
    const day=new Date(replacement).getUTCDay();
    let result;
    try{
      await connection.transaction(async tx=>{
        await change(tx,day);
        result=send(1,'save',p);
        await new Promise(resolve=>setTimeout(resolve,450));
      });
      const r=await result;
      check(r.data?.ok===false && ['stale','notWorking'].includes(r.data.problem),'REST_COLLISION');
      problem(await preview(1,c,h.revision),'notWorking');
      check(await revision(db)===h.revision && !await receipts(p.operationId),'REST_WRITE');
    }finally{await connection.transaction(tx=>change(tx,5));}
    problem(await send(1,'save',p),'stale');
    const saved=await saveNew(db,1,c);
    problem(await preview(1,c,saved.revision),'overlap');
    const reserved=holiday('-reserved');
    reserved.holiday.start=reserved.holiday.end=replacement;
    problem(await preview(0,reserved,saved.revision),'reservedReplacement');
    const other=value(await readView(3,'holidays',{employeeId:employeesIds[1]}));
    check(!other.exceptions.length&&other.holidays.some(x=>x.id===h.id),'EXCEPTION_SCOPE');
    return {exceptionCount:1,otherEmployeeUnaffected:true};
  });

  trace=false;
  await test('ten_distinct_sessions_read_preview_and_contended_saves',async()=>{
    const stats={read:[],preview:[],winner:[],conflicts:[]};
    for(let round=0;round<=3;round++){
      stage=round?'read':'warmup';
      const views=await group(ten,i=>readView(i,'annual'));
      const rev=value(views[0]).revision;
      check(views.every(r=>value(r).revision===rev),'REVISION_MISMATCH');
      stage=round?'preview':'warmup';
      const ps=await group(ten,i=>preview(i,i%2?prepare:holiday('-batch-'+round+'-'+i),rev));
      const inputs=ps.map(r=>attempt(value(r),rev));
      stage=round?'contendedSave':'warmup';
      const saves=await group(ten,i=>send(i,'save',inputs[i]));
      const winner=saves.filter(r=>r.data?.ok),conflicts=saves.filter(r=>!r.data?.ok);
      console.log('Batch',round,winner.length,conflicts.map(r=>r.data?.problem??r.status).join(','));
      check(winner.length===1 && await revision(db)===rev+1,'BATCH_WINNER');
      for(const r of conflicts)conflict(r);
      if(round){
        stats.read.push(...views);stats.preview.push(...ps);
        stats.winner.push(...winner);stats.conflicts.push(...conflicts);
      }
    }
    for(const [k,batch] of Object.entries(stats))record(k,batch,k==='read'?1000:2000);
    const busy=stats.conflicts.filter(r=>r.data.problem==='busy').length;
    return {warmups:1,rounds:3,users:10,success:3,stale:stats.conflicts.length-busy,busy};
  });
  await test('single_writer_successful_saves',async()=>{
    const results=[];
    for(let i=-1;i<30;i++){
      const actor=i<0?0:i%10;
      stage='setup';
      const input=await request(db,actor,actor%2?prepare:holiday('-single-'+i));
      stage=i<0?'warmup':'singleSave';
      const r=await send(actor,'save',input);
      check(value(r).revision===input.revision+1,'SERIAL_WRITER');
      if(i>=0)results.push(r);
    }
    record('singleSaveFirstTen',results.slice(0,10),2000);
    record('singleSave',results,2000);
    return {warmups:1,users:10,success:30,individualMs:results.map(r=>r.ms)};
  });
  stage='cases';trace=true;
  await test('concurrent_link_reauthentication_revocation_and_routing',async()=>{
    const employee=employeesIds[10],c=link(8,employee),alt=link(8,employeesIds[11]);
    const p=await request(db,0,c);
    const wrong=await send(0,'save',{...p,currentPassword:password+'x'});
    check(!wrong.data?.ok && wrong.status>=400 && await revision(db)===p.revision,'PASSWORD');
    await race([[0,c],[2,alt]]);
    const after=value(await readView(0,'link',{userId:userIds[8]}));
    const winning=after.links[0].employeeId;
    check([employee,employeesIds[11]].includes(winning),'LINK');
    const second=value(await preview(0,link(9,winning),after.revision));
    check(second.linkedAccounts.length===1 && second.linkedAccounts[0]===actors[8].username,'LINK_WARNING');
    value(await send(0,'save',attempt(second,after.revision)));
    const revoked=await group([8,9],i=>readView(i,'annual'));
    check(revoked.every(r=>r.status===401&&r.code==='AUTH_REQUIRED'),'REVOCATION');
    const routing={...approval,approverBackup:userIds[8]};
    await saveNew(db,0,{kind:'routing',routing});
    const view=value(await readView(0,'routing'));
    check(equal(view.routing,routing),'ROUTING');
    const eligible=linkedCandidates(view.candidates,roles.hr,userIds[8]);
    const excluded=linkedCandidates(view.candidates,roles.hr,userIds[8],winning);
    check(eligible.primary.length===1&&eligible.fallback&&!excluded.primary.length&&!excluded.fallback,'EXCLUDE_SELF');
    return {revokedSessions:2,sharedEmployee:true,selfDecisionExcludedByHelper:true};
  });
  trace=false;
  await test('occupied_revision_no_receipt_then_retry_and_stale',async()=>{
    const p=await request(db,1,prepare);
    const locked=await connection.transaction(async tx=>{
      await tx.execute(sql`SELECT revision FROM madartest.leave_config_history WHERE revision=${p.revision} FOR UPDATE`);
      return send(1,'save',p);
    });
    problem(locked,'busy');
    check(await revision(db)===p.revision&&!await receipts(p.operationId),'BUSY_RECEIPT');
    const retry=value(await send(1,'save',p));
    const old={...p,operationId:randomUUID()};
    problem(await send(1,'save',old),'stale');
    check(await revision(db)===p.revision+1&&retry.revision===p.revision+1&&
      await receipts(p.operationId)===1&&!await receipts(old.operationId),'BUSY_RETRY');
    const denials=await query(db,sql`SELECT reason_code AS reason FROM madartest.audit_outbox
      WHERE module='leave_config' AND actor_user_id=${userIds[1]} AND result='denied'
      AND JSON_UNQUOTE(JSON_EXTRACT(metadata,'$.operationId')) IN (${p.operationId},${old.operationId})`);
    check(equal(denials.map(d=>d.reason).sort(),['busy','stale']),'CONFLICT_AUDIT');
    return {busyMs:locked.ms,successfulRetries:1,oldPreviewRejected:true,denialsAudited:denials.length};
  });
  await test('history_receipts_and_audit_consistency',async()=>{
    const history=await revision(db);
    const originals=await count(db,sql`SELECT COUNT(*) n FROM madartest.audit_outbox WHERE module='leave_config'
      AND result='success' AND entity_version IS NOT NULL AND action<>'leave_config.replay'`);
    const saved=await count(db,sql`SELECT COUNT(*) n FROM madartest.write_operation_receipts WHERE operation_code LIKE 'leave_config.%'`);
    const entries=await count(db,sql`SELECT COUNT(*) n FROM madartest.leave_config_history`);
    const replays=await count(db,sql`SELECT COUNT(*) n FROM madartest.audit_outbox WHERE action='leave_config.replay'`);
    check(history===entries&&history===originals&&saved===history&&replays>=10,'AUDIT_TOTALS');
    return {history,originals,saved,replays};
  });
  await test('explain_observed_selects',async()=>{
    const list=report.plans=[];
    for(const statement of plans.values()){
      const q=format(statement.sql,statement.params);
      check(/^select /i.test(q)&&!q.includes(';'),'SELECT_ONLY');
      const plan=await query(db,sql.raw('EXPLAIN '+q));
      check(plan.length>0,'NO_PLAN');
      const nodes=new Set(plan.map(r=>String(r.id).match(/[A-Za-z_]+_\d+/)?.[0]));
      const text=JSON.stringify(plan);
      list.push({source:statement.sql.includes('AS config_rows')?'configuration_snapshot':statement.sql.match(/from .([a-z_]+)./)?.[1]??'other',locking:/for update/i.test(q),
        operators:[...new Set(plan.map(r=>String(r.id).replace(/[^a-zA-Z_0-9]/g,'').replace(/_\d+$/,'')))],
        indexes:[...new Set([...text.matchAll(/index:([A-Za-z_0-9]+)/gi)].map(m=>m[1]).filter(i=>!nodes.has(i)))],
        pseudoStatistics:/stats:pseudo/i.test(text)});
    }
    check(list.length>=15,'PLAN_COVERAGE');
    return {statements:list.length};
  });
  for(const label of ['read','preview','contendedSave','singleSave']){
    report.samples[label]=Object.fromEntries(Object.entries(timings[label]??{}).map(([k,x])=>[k,distribution(x)]));
  }
}
function distribution(list){
  const sorted=[...list].sort((a,b)=>a-b),p=q=>sorted[Math.ceil(q*sorted.length)-1];
  return {n:list.length,p50:p(.5),p95:p(.95),max:p(1)};
}
function record(key,batch,target){
  const stat=distribution(batch.map(r=>r.ms));
  (report.latencyMs??={})[key]={...stat,target,met:stat.p95<=target,
    over15s:batch.filter(r=>r.ms>=15000).length,maxBytes:Math.max(...batch.map(r=>r.bytes))};
  console.log(key,stat);
}
async function readback(){
  const db=await connect();
  try{return await verify(db);}finally{await db.end();}
}
async function main(){
  check(['test','verify'].includes(mode),'MODE');
  report.before=await readback();
  console.log('Test baseline',report.before.inventory);
  if(mode==='verify')return;
  check(!existsSync(fixtureFile),'PREVIOUS_RUN');
  const connection=openDatabase(url.href);
  try{
    check((await query(connection.db,sql`SELECT DATABASE() db`))[0].db==='madartest','POOL_TARGET');
    check((await query(connection.db,sql`SHOW STATUS LIKE 'Ssl_cipher'`)).some(r=>r.Value),'POOL_TLS');
    save(fixtureFile,manifest,'wx');
    await seed(connection);
    await serve(connection);
    console.log('Ready',report.fixture);
    await scenarios(connection);
  }catch(e){report.failure=safe(e);console.log('Failed',report.failure);}
  finally{
    if(listener){const done=once(listener,'close');listener.close();await done;}
    await Promise.allSettled([...pending]);
    report.pool=connection.diagnostics();
    await connection.close();
    if(existsSync(fixtureFile)&&equal(readJSON(fixtureFile),manifest)){
      const clean=openDatabase(url.href);
      try{
        const found=await count(clean.db,sql`SELECT COUNT(*) n FROM madartest.branches WHERE id=${branch} AND name=${marker}`);
        if(found)await cleanup(clean,manifest);
      }finally{await clean.close();}
      report.after=await readback();
      check(report.after.metadataSha256===report.before.metadataSha256 && report.after.ledgerSha256===report.before.ledgerSha256,'CLEANUP_MISMATCH');
      report.cleaned=true;
      unlinkSync(fixtureFile);
      console.log('Cleanup verified independently');
    }
    report.finishedUTC=now();
    report.functionalChecksPassed=!!report.cleaned&&!report.failure&&report.cases.length>0&&report.cases.every(c=>c.passed);
    report.targetsMet=!!report.functionalChecksPassed&&!!report.latencyMs&&Object.values(report.latencyMs).every(m=>m.met);
    const json=JSON.stringify(report);
    check(![marker,password,secret,'mysql://',...actors.flatMap(a=>[a.cookie,a.csrf])].some(v=>json.includes(v)),'PRIVATE_REPORT');
    save(resultFile,report);
    console.log('Functional checks',report.functionalChecksPassed,'performance',report.targetsMet);
    if(!report.functionalChecksPassed)process.exitCode=1;
  }
}
try{
  await main();
}catch(error){
  // Raw database exceptions can contain statement arguments or connection details.
  console.error('Verification stopped',safe(error));
  process.exitCode=1;
}
