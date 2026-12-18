// Standalone TiDB integration check for the empty madartest baseline immediately after 0009.
// Never loads .env or DATABASE_URL. Start from the repository root.
import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { isDeepStrictEqual } from 'node:util';
import { readFile, writeFile } from 'node:fs/promises';
import express from 'express';
import { format } from 'mysql2';
import { sql } from 'drizzle-orm';
import { employees } from '../database/schema/employees.ts';
import { operationalDayVersions } from '../database/schema/time-settings.ts';
import { conversionVersion, riyadhNow, shiftDate } from '../server/core/operational-day/index.ts';
import { currentSettings } from '../server/core/operational-day/timeline.ts';
import { timeSettingsTransaction } from '../server/modules/time-settings/repository.ts';
import { leaveTransaction } from '../server/modules/employees/leave-repository.ts';
import { leaveHistory, leaveOpenings, priorBookings, restSchedules, servicePeriods, statusChanges } from '../database/schema/employee-leave.ts';
import { createApp } from '../server/app.ts';
import { hashPassword } from '../server/core/auth/password.ts';
import { openDatabase } from '../server/core/database/connection.ts';
import { createAuthStore, permissionSetReader, sqlUtc } from '../server/modules/auth/repository.ts';
import { buildEmployeeListQuery, createEmployeesStore } from '../server/modules/employees/repository.ts';
import { buildSnapshotQuery } from '../server/modules/employees/leave-snapshot.ts';
import { employeeFields } from '../server/modules/employees/tests/fields.ts';
import { employeeFieldSchemaVersion } from '../shared/employees/fields.ts';
import { permissionCodes, initialRolePermissions } from '../shared/permissions/catalog.ts';

const report = { database: 'madartest', startedUTC: new Date().toISOString(), cases: [], samples: {} };
const digest = data => createHash('sha256').update(data).digest();
const same = (a,b) => JSON.stringify(a) === JSON.stringify(b);
class Failure extends Error {}
function check(ok, code) { if (!ok) throw new Failure(code); }
function safe(error) {
  if (error instanceof Failure) return error.message;
  for (let e = error; e; e = e.cause)
    if (typeof e.code === 'string' && /^[A-Z_0-9]{2,50}$/.test(e.code)) return e.code;
  return 'UNEXPECTED_FAILURE';
}
const original = ['employees.opening.correct','employees.opening.document','employees.rest.manage','employees.service.manage'];
const extra = permissionCodes.filter(p => !original.includes(p));
const ids = values => sql.join(values.map(id => sql`${id}`),sql`,`);
const ten = Array.from({length:10},(_,i)=>i);
const branch = randomUUID(), department = randomUUID(), marker = 'E01-' + randomUUID();
const dayId = randomUUID();
const secret = randomBytes(48).toString('base64url');
const roles = { system_admin: randomUUID(), hr: randomUUID() };
const actors = ten.map(i => {
  const token = randomBytes(32).toString('base64url'), hash = digest(token);
  const csrf = createHmac('sha256', secret).update('csrf:' + hash.toString('hex')).digest('base64url');
  return {id:randomUUID(), session:randomUUID(), role:i%2 ? roles.hr : roles.system_admin, hash, csrf,
    cookie:'madar_dev_session='+token, username:marker+'-'+i};
});
const employeesIds = Array.from({length:200},()=>randomUUID());
const baseRest = {start:'2024-01-01',end:null,days:[5],reason:marker};
const service = {start:baseRest.start,end:null,reference:marker};
const booking = {reference:'Booked', start:'2026-01-01', end:'2026-01-02',days:'2.00',included:false};
const opening = {mode:'verified',amount:'10.00',through:'2025-12-31',reference:marker,matched:true,sources:[],bookings:[booking]};
const operationIds = new Set(), events = new Set(), pending = new Set();
const read = async file => JSON.parse(await readFile(file,'utf8'));
const rows = async (db,query) => (await db.execute(query))[0];
const number = async (db,query) => Number((await rows(db,query))[0].n);
async function baseline(db) {
  check((await rows(db,sql`SELECT DATABASE() AS db`))[0].db==='madartest','WRONG_DATABASE');
  check((await rows(db,sql`SHOW STATUS LIKE 'Ssl_cipher'`)).some(r=>r.Value),'TLS_REQUIRED');
  const journal = (await read('database/migrations/meta/_journal.json')).entries;
  check(journal.length===10 && journal[9].tag==='0009_employee_leave_data','LOCAL_REVISION');
  const ledger = await rows(db,sql`SELECT id,hash,created_at FROM madartest.__drizzle_migrations ORDER BY created_at,id`);
  check(ledger.length===10,'LEDGER_COUNT');
  for (const [i,e] of journal.entries()) {
    const hash = digest(await readFile('database/migrations/'+e.tag+'.sql')).toString('hex');
    check(hash===ledger[i].hash && Number(ledger[i].created_at)===e.when,'LEDGER_MISMATCH');
  }
  const tables = Object.keys((await read('database/migrations/meta/0009_snapshot.json')).tables).sort();
  const actual = await rows(db,sql`SELECT TABLE_NAME AS t FROM information_schema.TABLES
    WHERE TABLE_SCHEMA='madartest' AND TABLE_NAME<>'__drizzle_migrations' ORDER BY TABLE_NAME`);
  check(tables.length===25 && same(tables,actual.map(r=>r.t)),'TABLE_SET');
  const counts = await rows(db,sql.join(tables.map(t=>sql`SELECT ${t} AS name, COUNT(*) AS n FROM madartest.${sql.identifier(t)}`),sql` UNION ALL `));
  check(counts.length===tables.length && counts.every(r=>Number(r.n)===(r.name==='permissions'?4:0)),'NON_FIXTURE_ROWS');
  check(same((await rows(db,sql`SELECT code FROM madartest.permissions ORDER BY code`)).map(r=>r.code),original),'BASE_PERMISSIONS');
  return {tls:true, tables:tables.length, permissionCodes:4, otherRows:0, migrations:ledger.length,
    lastId:String(ledger.at(-1).id), ledgerDigest:digest(JSON.stringify(ledger)).toString('hex')};
}

async function seed(connection) {
  const now = new Date(), ts = sqlUtc(now), future = minutes=>sqlUtc(new Date(+now+minutes*60000));
  const passwordHash = await hashPassword(randomBytes(32).toString('base64url'));
  await connection.transaction(async tx => {
    await tx.execute(sql`INSERT INTO roles(id,code,name,created_at,updated_at) VALUES
      ${sql.join(Object.entries(roles).map(([code,id])=>sql`(${id},${code},${marker+code},${ts},${ts})`),sql`,`)}`);
    await tx.execute(sql`INSERT INTO permissions(code) VALUES ${sql.join(extra.map(p=>sql`(${p})`),sql`,`)}`);
    const grants = Object.entries(roles).flatMap(([code,id])=>initialRolePermissions[code].map(p=>sql`(${id},${p})`));
    await tx.execute(sql`INSERT INTO role_permissions(role_id,permission_code) VALUES ${sql.join(grants,sql`,`)}`);
    await tx.execute(sql`INSERT INTO users(id,username,password_hash,role_id,account_status,must_change_password,created_at,updated_at)
      VALUES ${sql.join(actors.map(a=>sql`(${a.id},${a.username},${passwordHash},${a.role},'active',false,${ts},${ts})`),sql`,`)}`);
    await tx.execute(sql`INSERT INTO sessions(id,token_hash,user_id,stage,auth_version,authenticated_at,absolute_expires_at,created_at,last_activity_at,expires_at)
      VALUES ${sql.join(actors.map(a=>sql`(${a.session},${a.hash},${a.id},'authenticated',1,${ts},${future(480)},${ts},${ts},${future(30)})`),sql`,`)}`);
    await tx.execute(sql`INSERT INTO branches(id,name,name_en,created_at,updated_at) VALUES(${branch},${marker},${marker},${ts},${ts})`);
    await tx.execute(sql`INSERT INTO departments(id,branch_id,name,name_en,created_at,updated_at) VALUES(${department},${branch},${marker},${marker},${ts},${ts})`);
    await tx.insert(operationalDayVersions).values({id:dayId, revision:1, effectiveDate:baseRest.start,
      startMinute:270,endMinute:270,timeZone:'Asia/Riyadh',calendarKind:'hijri',inputCalendar:'gregorian',
      inputDate:baseRest.start,conversionVersion,basisRef:null,supersedesId:null,createdBy:actors[0].id,createdAt:ts});
    const populated = employeesIds.slice(0,198);
    await tx.insert(employees).values(employeesIds.map((id,i)=>({id,version:1,createdAt:ts,updatedAt:ts,
      ...employeeFields(branch,department,{employeeNumber:marker+'-'+String(i).padStart(3,'0'),
        joinedOn:baseRest.start,annualLeaveOpeningBalance:i<198?'10.00':null})})));
    await tx.insert(statusChanges).values(employeesIds.map((employeeId,i)=>({employeeId,start:baseRest.start,
      status:i>=180?'inactive':'active',reference:marker})));
    await tx.insert(servicePeriods).values(populated.map(employeeId=>({employeeId,...service})));
    await tx.insert(restSchedules).values(populated.map(employeeId=>({employeeId,...baseRest,temporary:false})));
    await tx.insert(leaveOpenings).values(populated.map(employeeId=>({employeeId,mode:opening.mode,through:opening.through,
      reference:marker,matched:true,sources:[]})));
    await tx.insert(priorBookings).values(populated.map(employeeId=>({employeeId,...booking,referenceKey:booking.reference.toLowerCase()})));
    await tx.insert(leaveHistory).values(populated.map(employeeId=>({employeeId,version:1,actorId:actors[0].id,
      section:'rest',createdAt:ts,reason:marker,before:null,after:[baseRest]})));
  });
}


// No broad table resets. Only IDs captured by this run, inside a single transaction.
async function cleanup(connection) {
  const userIds = ids(actors.map(a=>a.id)), employeeSet = ids(employeesIds);
  await connection.transaction(async tx=>{
    check(await number(tx,sql`SELECT COUNT(*) AS n FROM madartest.branches WHERE id=${branch} AND name=${marker}`)===1,'CLEANUP_SCOPE');
    if (events.size) await tx.execute(sql`DELETE FROM madartest.audit_outbox WHERE event_id IN (${ids([...events])})`);
    if (operationIds.size) await tx.execute(sql`DELETE FROM madartest.write_operation_receipts
      WHERE actor_user_id IN (${userIds}) AND operation_id IN (${ids([...operationIds])})`);
    for (const name of ['employee_leave_data_history','employee_prior_bookings','employee_leave_openings',
      'employee_status_changes','employee_service_periods','employee_rest_schedules']) {
      await tx.execute(sql`DELETE FROM madartest.${sql.identifier(name)} WHERE employee_id IN (${employeeSet})`);
    }
    await tx.execute(sql`DELETE FROM madartest.employees WHERE id IN (${employeeSet}) AND branch_id=${branch}`);
    await tx.execute(sql`DELETE FROM madartest.departments WHERE id=${department} AND branch_id=${branch}`);
    await tx.execute(sql`DELETE FROM madartest.branches WHERE id=${branch} AND name=${marker}`);
    await tx.execute(sql`DELETE FROM madartest.sessions WHERE user_id IN (${userIds}) AND id IN (${ids(actors.map(a=>a.session))})`);
    await tx.execute(sql`DELETE FROM madartest.operational_day_versions WHERE id=${dayId} AND created_by=${actors[0].id}`);
    await tx.execute(sql`DELETE FROM madartest.user_permission_overrides WHERE user_id IN (${userIds})`);
    await tx.execute(sql`DELETE FROM madartest.users WHERE id IN (${userIds}) AND username IN (${ids(actors.map(a=>a.username))})`);
    await tx.execute(sql`DELETE FROM madartest.role_permissions WHERE role_id IN (${ids(Object.values(roles))})`);
    await tx.execute(sql`DELETE FROM madartest.roles WHERE id IN (${ids(Object.values(roles))})`);
    await tx.execute(sql`DELETE FROM madartest.permissions WHERE code IN (${ids(extra)})`);
  });
}

async function explain(db) {
  const statements = [buildEmployeeListQuery(db,{employmentStatus:'active',branchId:branch},26,'2026-12-18').toSQL()];
  // Capture the permission reader's SELECTs instead of duplicating their SQL.
  function capture(builder) {
    return new Proxy(builder,{get(target,key) {
      if (key==='then') {
        statements.push(target.toSQL());
        return target.then.bind(target);
      }
      return (...args)=>capture(target[key](...args));
    }});
  }
  const traced = {select:(...args)=>capture(db.select(...args))};
  const now = new Date();
  statements.push(buildSnapshotQuery(db,now).toSQL(),
    buildSnapshotQuery(db,now,employeesIds[0],['service','rest','status','opening']).toSQL(),
    buildSnapshotQuery(db,now,employeesIds[0]).toSQL(),
    buildSnapshotQuery(db,null,employeesIds[0]).toSQL());
  const permissionReader = permissionSetReader(traced, permissionCodes.filter(p=>p.startsWith('employees.')));
  for (const lock of [false,true]) {
    const actor = await permissionReader(actors[0].hash, 'employees.read', lock);
    check(actor?.user.id===actors[0].id,'PLAN_AUTHORIZATION');
  }
  check(statements.length===8,'PLAN_COVERAGE');
  const plans=[];
  for(const [i,query] of statements.entries()){
    const statement = format(query.sql,query.params);
    check(/^select /i.test(statement) && !statement.includes(';'),'PLAN_SELECT_ONLY');
    const plan = await rows(db,sql.raw('EXPLAIN '+statement));
    check(plan.length>0,'NO_PLAN');
    const text = JSON.stringify(plan);
    // TiDB also uses "index:" for a child plan reference such as IndexFullScan_78.
    const nodeIds = new Set(plan.map(row=>String(row.id).match(/[A-Za-z_]+_\d+/)?.[0]));
    plans.push({name:['filteredDirectory','clock','profileWithHistory','previewAndSave','sectionsOnly',
      'readAuthorization','lockAccount','accountPermissions'][i],
      operators:[...new Set(plan.map(r=>String(r.id).replace(/[^a-zA-Z_0-9]/g,'').replace(/_\d+$/,'')))],
      indexes:[...new Set([...text.matchAll(/index:([A-Za-z_0-9]+)/gi)].map(m=>m[1]).filter(name=>!nodeIds.has(name)))],
      pseudoStatistics:/stats:pseudo/i.test(text)});
  }
  return plans;
}

const configuredOrigin = 'http://127.0.0.1:3000';
let listener, origin, dropKey, dropped=0, failKey;
let measuring;
const timings = {};
// Application call durations include network and any lock waits. Never retain inputs or results.
function timed(tx) {
  if (!measuring) return tx;
  const group = timings[measuring] ??= {};
  const methods = ['readAuthorization','getBranch','listEmployees','getEmployee','getLeaveEmployee','leaveClock',
    'leaveSnapshot','saveLeaveChange','appendAudit','claimWriteOperation','completeWriteOperation'];
  const wrapped = {...tx};
  for (const name of methods) {
    if (typeof tx[name] !== 'function') continue;
    wrapped[name] = async (...args) => {
      const start = performance.now();
      try { return await tx[name](...args); }
      finally { (group[name] ??= []).push(ms(start)); }
    };
  }
  return wrapped;
}
async function serve(connection) {
  const store = createEmployeesStore(connection);
  const employeesStore = {transaction(work) {
    const task = store.transaction(tx=>work(timed({...tx,appendAudit(event) {
      events.add(event.eventId);
      if (failKey && event.metadata?.operationId===failKey) {
        failKey=undefined;
        throw new Error('Synthetic audit failure');
      }
      return tx.appendAudit(event);
    }})));
    pending.add(task);
    task.then(()=>pending.delete(task),()=>pending.delete(task));
    return task;
  }};
  const app=express();
  app.use((req,res,next)=>{
    if (dropKey && req.headers['x-test-discard']===dropKey) {
      const end=res.end;
      res.end=function(...args) {
        if (res.statusCode!==200) return end.apply(this,args);
        dropped++;
        req.socket.destroy();
        return res;
      };
    }
    next();
  });
  app.use(createApp({authStore:createAuthStore(connection),employeesStore,
    authConfig:{origin:configuredOrigin,secret},pingDatabase:connection.ping}));
  listener=app.listen(0,'127.0.0.1');
  await once(listener,'listening');
  origin='http://127.0.0.1:'+listener.address().port;
}
const ms = start => Math.round(performance.now()-start);
async function send(i,path,input,drop=false) {
  const actor=actors[i], post=path==='previewLeaveData'||path==='saveLeaveData', start=performance.now();
  if(input.operationId) operationIds.add(input.operationId);
  const url=origin+'/api/trpc/employees.'+path+(post?'':'?input='+encodeURIComponent(JSON.stringify(input)));
  const response=await fetch(url,{method:post?'POST':'GET',headers:{origin:configuredOrigin,cookie:actor.cookie,
    ...(post?{'content-type':'application/json','x-madar-csrf':actor.csrf}:{}),...(drop?{'x-test-discard':dropKey}:{})},
    body:post?JSON.stringify(input):undefined,signal:AbortSignal.timeout(60000),redirect:'manual'});
  const body=await response.json();
  check(response.headers.get('cache-control')==='no-store','HTTP_CACHE');
  if (body.error) check(!JSON.stringify(body.error).includes(marker) && !/password_hash|token_hash|insert into|select .* from/i.test(JSON.stringify(body.error)),'PRIVATE_ERROR');
  return {status:response.status,code:body.error?.message,data:body.result?.data,ms:ms(start)};
}
function ok(r) {
  check(r.status===200 && r.data!==undefined,'HTTP_'+r.status+(/^[A-Z_]{2,70}$/.test(r.code)?'_'+r.code:''));
  return r.data;
}
function forbidden(r) { check(r.status===403 && r.code==='AUTH_FORBIDDEN','EXPECTED_DENIAL'); }
async function group(items,work) {
  const results=await Promise.allSettled(items.map(work));
  const failed=results.find(r=>r.status==='rejected');
  if(failed) throw failed.reason;
  return results.map(r=>r.value);
}
const detail=(actor,j)=>send(actor,'detail',{employeeId:employeesIds[j]});
const review=(j,section,value,version=1,correction=false)=>({employeeId:employeesIds[j],expectedVersion:version,
  correction,change:{section,value},reason:marker});
const changedRest=day=>[{...baseRest,days:[day]}];
const preview=(actor,input)=>send(actor,'previewLeaveData',input);
const write=(input,response)=>({...input,operationId:randomUUID(),schemaVersion:employeeFieldSchemaVersion,preview:ok(response).preview});
const save=(actor,input,drop=false)=>send(actor,'saveLeaveData',input,drop);
async function test(name,fn) {
  console.info('Testing '+name);
  const result={name,passed:false};
  report.cases.push(result);
  try { Object.assign(result,await fn());result.passed=true; }
  catch (e) {result.failure=safe(e);console.info('Failed '+name+' '+result.failure);}
}

async function scenarios(db) {
  const override=async (i,code,deny)=>db.execute(deny
    ? sql`INSERT INTO user_permission_overrides(user_id,permission_code,effect,updated_at) VALUES(${actors[i].id},${code},'deny',${sqlUtc(new Date())})`
    : sql`DELETE FROM user_permission_overrides WHERE user_id=${actors[i].id} AND permission_code=${code}`);
  async function denyDuring(i,code,work) {
    await override(i,code,true);
    try{await work();}finally{await override(i,code,false);}
  }
  async function effects(j,input) {
    const id=employeesIds[j];
    const [result]=await rows(db,sql`SELECT
      (SELECT version FROM employees WHERE id=${id}) AS version,
      (SELECT COUNT(*) FROM employee_leave_data_history WHERE employee_id=${id} AND employee_version>1) AS revisions,
      (SELECT COUNT(*) FROM write_operation_receipts WHERE operation_id=${input.operationId} AND response_json IS NOT NULL) AS receipts,
      (SELECT COUNT(*) FROM audit_outbox WHERE entity_id=${id} AND action='employees.leave.save' AND result='success') AS audits`);
    return Object.fromEntries(Object.entries(result).map(([k,v])=>[k,Number(v)]));
  }
  async function single(j,input) {
    const r=await effects(j,input);
    check(r.version===2&&r.revisions===1&&r.receipts===1&&r.audits===1,'NOT_EXACTLY_ONCE');
    return r;
  }
  await test('both_roles_and_effective_status',async()=>{
    const grants=await rows(db,sql`SELECT role_id,permission_code FROM role_permissions WHERE permission_code IN (${ids(original)})`);
    for(const id of Object.values(roles)) check(original.every(p=>grants.some(r=>r.role_id===id&&r.permission_code===p)),'MISSING_ROLE_GRANT');
    const clock=ok(await detail(1,180)).employee.leave.clock;
    check(clock.day && clock.asOf===clock.day && clock.revision===1,'OPERATIONAL_DAY');
    const list=ok(await send(1,'list',{employmentStatus:'inactive'})).employees;
    check(list.length===20&&list.every(r=>r.employmentStatus==='inactive'&&employeesIds.slice(180).includes(r.id)),'STATUS_FILTER');
    const details=await group([0,1],i=>detail(i,180+i));
    for(const r of details) {
      const employee=ok(r).employee;
      check(employee.employmentStatus==='inactive' && employee.leave.data.opening.bookings.length===1 &&
        employee.leave.data.rest[0].days[0]===5 && employee.leave.data.service.length===1,'ROLE_DETAIL');
      check(isDeepStrictEqual(employee.leave.data.opening,opening) && isDeepStrictEqual(employee.leave.data.rest,[baseRest])
        && isDeepStrictEqual(employee.leave.data.service,[service]) && isDeepStrictEqual(employee.leave.history[0].after,[baseRest]),
        'SNAPSHOT_VALUES');
    }
    return {roleGrants:grants.length,filteredEmployees:list.length,asOf:clock.asOf};
  });
  await test('service_grant_and_individual_denial',async()=>{
    const input=review(1,'service',[{...service,reference:'Corrected'}]);
    const saveInput=write(input,await preview(1,input));
    await denyDuring(1,'employees.service.manage',async()=>{
      forbidden(await save(1,saveInput));
      forbidden(await preview(1,input));
      const profile=ok(await detail(1,1)).employee.leave;
      check(!profile.data.service && !profile.history.some(h=>h.section==='service'),'SERVICE_LEAK');
    });
    ok(await save(1,saveInput));
    return single(1,saveInput);
  });
  await test('opening_document_correction_and_booking',async()=>{
    const input=review(198,'opening',opening);
    const first=await preview(1,input);
    check(ok(first).proposedNet==='8.00','NET_DEDUCTION');
    ok(await save(1,write(input,first)));
    const corrected=review(198,'opening',{...opening,amount:'8.00',bookings:[{...booking,included:true}]},2,true);
    const second=await preview(0,corrected);
    check(ok(second).proposedNet==='8.00' && second.data.currentNet==='8.00','DOUBLE_DEDUCTION');
    const change=write(corrected,second);
    for(const permission of ['employees.opening.correct','employees.opening.document']){
      await denyDuring(0,permission,async()=>{forbidden(await save(0,change));});
    }
    ok(await save(0,change));
    const saved=ok(await detail(1,198)).employee;
    check(saved.annualLeaveOpeningBalance==='8.00' && saved.leave.data.opening.bookings[0].included &&
      saved.leave.history.filter(r=>r.section==='opening').length===2,'OPENING_ROUNDTRIP');
    const duplicate=await preview(0,review(198,'opening',{...opening,bookings:[booking,{...booking,reference:'BOOKED'}]},3,true));
    check(duplicate.code==='EMPLOYEES_BOOKING_DUPLICATE','BOOKING_DUPLICATE');
    return {netBefore:8,netAfter:8,duplicateRejected:true,requiredPermissions:2};
  });
  await test('ten_identical_writes_and_revoked_replay',async()=>{
    const input=review(2,'rest',changedRest(4));
    const data=write(input,await preview(1,input));
    const results=await group(ten,()=>save(1,data));
    for(const r of results) check(ok(r).version===2 && r.data.employeeId===employeesIds[2],'REPLAY_RESULT');
    await denyDuring(1,'employees.rest.manage',async()=>{
      forbidden(await save(1,data));
      const profile=ok(await detail(1,2)).employee.leave;
      check(!profile.data.rest && !profile.history.some(h=>h.section==='rest'),'REST_LEAK');
    });
    await denyDuring(1,'employees.read',async()=>{forbidden(await detail(1,2));forbidden(await save(1,data));});
    return {attempts:results.length,maxMs:Math.max(...results.map(r=>r.ms)),...await single(2,data)};
  });
  await test('lost_response_and_retry',async()=>{
    const input=review(3,'rest',changedRest(2));
    const data=write(input,await preview(0,input));
    dropKey=randomUUID();
    let lost=false;
    try{await save(0,data,true);}catch(e){lost=e instanceof TypeError;}finally{dropKey=undefined;}
    check(lost && dropped===1,'NO_RESPONSE_LOSS');
    check(ok(await save(0,data)).version===2,'RETRY_FAILED');
    return single(3,data);
  });
  await test('competing_temporary_schedules',async()=>{
    const schedules=[{...baseRest,start:'2027-01-05',end:'2027-01-08',days:[2]},
      {...baseRest,start:'2027-01-08',end:'2027-01-10',days:[4]}];
    const inputs=await group([0,1],async i=>{
      const input=review(4,'rest',[baseRest,schedules[i]]);
      return write(input,await preview(i,input));
    });
    const results=await group(inputs,(input,i)=>save(i,input));
    const winner=results.findIndex(r=>r.status===200);
    check(winner>=0 && results[1-winner].status===409 && results[1-winner].code==='EMPLOYEES_CONFLICT','VERSION_RACE');
    const again=await preview(1-winner,review(4,'rest',[baseRest,...schedules],2));
    check(again.code==='EMPLOYEES_REST_OVERLAP','OVERLAP_ACCEPTED');
    const stored=ok(await detail(1,4)).employee.leave.data.rest;
    check(stored.length===2 && stored.some(r=>r.end===schedules[winner].end),'RACE_FINAL_STATE');
    return {conflicts:1,sharedDayRejected:true,...await single(4,inputs[winner])};
  });
  await test('rollback_on_audit_failure',async()=>{
    const input=review(5,'rest',changedRest(2));
    const data=write(input,await preview(0,input));
    failKey=data.operationId;
    const r=await save(0,data);
    check(!failKey && r.status===503,'FAILURE_INJECTION');
    const failed=await effects(5,data);
    check(failed.version===1 && !failed.revisions && !failed.receipts && !failed.audits,'PARTIAL_ROLLBACK');
    check(ok(await detail(0,5)).employee.leave.data.rest[0].days[0]===5,'REST_NOT_RESTORED');
    ok(await save(0,data));
    return {afterRollback:failed,retry:await single(5,data)};
  });
}

function measure(name,limit) {
  const samples=report.samples[name], times=samples.map(r=>r.ms).sort((a,b)=>a-b);
  const percentile=p=>times[Math.ceil(times.length*p)-1];
  const success=samples.filter(r=>r.status===200).length;
  return {count:times.length,success,p50:percentile(.50),p95:percentile(.95),max:times.at(-1),
    overClient15s:times.filter(ms=>ms>15000).length,...(limit?{limit,met:success===times.length&&percentile(.95)<=limit}:{})};
}
async function loadTest() {
  await test('warmup_and_three_batches_of_ten',async()=>{
    for(const name of ['directory','detail','preview','save']) report.samples[name]=[];
    for(let cycle=0;cycle<=3;cycle++){
      console.info(cycle?'Measuring batch '+cycle:'Warmup');
      const first=20+cycle*10;
      const inputs=ten.map(i=>review(first+i,'rest',changedRest(i%5)));
      const batch=async(name,work)=>{
        measuring=cycle?name:undefined;
        const results=await group(ten,work).finally(()=>{measuring=undefined;});
        if(cycle) report.samples[name].push(...results.map(({status,ms})=>({status,ms})));
        results.forEach(ok);
        return results;
      };
      const list=await batch('directory',i=>send(i,'list',{employmentStatus:'active',branchId:branch}));
      check(list.every(r=>r.data.employees.length===25),'DIRECTORY_SIZE');
      const details=await batch('detail',i=>detail(i,first+i));
      check(details.every((r,i)=>r.data.employee.id===employeesIds[first+i]&&r.data.employee.leave.history.length===1),'LOAD_DETAILS');
      const reviews=await batch('preview',i=>preview(i,inputs[i]));
      const results=await batch('save',i=>save(i,write(inputs[i],reviews[i])));
      check(results.every((r,i)=>r.data.version===2&&r.data.employeeId===employeesIds[first+i]),'LOAD_SAVES');
    }
    report.latencyMs={directory:measure('directory',1000),detail:measure('detail',1000),preview:measure('preview'),save:measure('save',1500)};
    report.callTimesMs={};
    for (const [name,methods] of Object.entries(timings)) {
      report.callTimesMs[name]={};
      for (const [method,values] of Object.entries(methods)) {
        values.sort((a,b)=>a-b);
        report.callTimesMs[name][method]={count:values.length,p50:values[Math.ceil(values.length/2)-1],
          p95:values[Math.ceil(values.length*.95)-1]};
      }
    }
    return {warmupRequests:40,measuredRequests:120};
  });
}

async function run(){
  const url = new URL(process.env.MADAR_TEST_DATABASE_URL);
  check(url.protocol==='mysql:'&&url.pathname==='/madartest'&&url.hostname==='gateway01.ap-southeast-1.prod.aws.tidbcloud.com'
    &&url.port==='4000'&&!url.search&&!url.hash,'TEST_ONLY');
  const connect=()=>openDatabase(url.href);
  const connection=connect();
  try{
    report.before=await baseline(connection.db);
    console.info('Baseline verified');
    await seed(connection);
    report.fixture={employees:200,branches:1,users:10,fullyPopulated:198,roles:2,operationalDay:{startMinute:270,endMinute:270}};
    await serve(connection);
    await test('explain_actual_queries',async()=>({plans:await explain(connection.db)}));
    await scenarios(connection.db);
    await loadTest();
    await test('time_snapshot_matches_operational_day_engine',async()=>{
      // Exercise effective dates, legacy boundaries, corrections and gaps in an isolated rollback.
      const rollback=new Error('Rollback test-only clock changes');
      const moments=['2023-12-31T12:00','2027-03-02T03:10','2027-03-02T04:30','2027-03-03T03:15',
        '2027-03-03T05:00','2027-03-04T02:00','2027-03-04T03:30','2027-03-04T04:30','2027-03-05T01:30'];
      let compared=0;
      try {
        await connection.transaction(async tx=>{
          const changes=[['2027-03-01',270,null],['2027-03-02',300,null],['2027-03-03',300,120],
            ['2027-03-04',270,270],['2027-03-03',300,90],['2027-04-01',270,270]];
          const values=changes.map(([date,startMinute,endMinute],i)=>({id:randomUUID(),revision:2+i,
            effectiveDate:date,startMinute,endMinute,timeZone:'Asia/Riyadh',calendarKind:'hijri',inputCalendar:'gregorian',
            inputDate:date,conversionVersion,basisRef:null,supersedesId:null,createdBy:actors[0].id,createdAt:sqlUtc(new Date())}));
          values[4].supersedesId=values[2].id;
          await tx.insert(operationalDayVersions).values(values);
          const time=timeSettingsTransaction(tx), employee=leaveTransaction(tx);
          const revision=await time.getLatestRevision();
          check(revision===7,'CLOCK_FIXTURE');
          for(const stamp of moments){
            const now=new Date(stamp+':00+03:00');
            const expected=await currentSettings(time,revision,now);
            const next=expected.nextBoundaryAt;
            const asOf=expected.outsideWorkday&&next?shiftDate(riyadhNow(new Date(next)).date,-1):expected.workday;
            const actual=await employee.leaveClock(now);
            check(isDeepStrictEqual(actual,{day:expected.workday,asOf,next,revision}),'CLOCK_MISMATCH');
            compared++;
          }
          throw rollback;
        });
      } catch(e) { if(e!==rollback) throw e; }
      check(await number(connection.db,sql`SELECT COUNT(*) AS n FROM operational_day_versions`)===1,'CLOCK_ROLLBACK');
      return {compared,rolledBack:true};
    });
    await test('individual_grant_removal_and_revoked_session',async()=>{
      const db=connection.db, actor=actors[9], permission='employees.rest.manage';
      const input=review(7,'rest',changedRest(1));
      await db.execute(sql`DELETE FROM role_permissions WHERE role_id=${roles.hr} AND permission_code=${permission}`);
      forbidden(await preview(9,input));
      await db.execute(sql`INSERT INTO user_permission_overrides(user_id,permission_code,effect,updated_at)
        VALUES(${actor.id},${permission},'grant',${sqlUtc(new Date())})`);
      const data=write(input,await preview(9,input));
      forbidden(await preview(7,input));
      await db.execute(sql`DELETE FROM user_permission_overrides WHERE user_id=${actor.id} AND permission_code=${permission}`);
      forbidden(await save(9,data));
      await db.execute(sql`INSERT INTO role_permissions(role_id,permission_code) VALUES(${roles.hr},${permission})`);
      ok(await preview(9,input));
      await db.execute(sql`UPDATE sessions SET revoked_at=${sqlUtc(new Date())} WHERE id=${actor.session} AND user_id=${actor.id}`);
      const blocked=await group([()=>detail(9,7),()=>save(9,data)],fn=>fn());
      check(blocked.every(r=>r.status===401 && r.code==='AUTH_REQUIRED'),'REVOKED_SESSION');
      check(await number(db,sql`SELECT COUNT(*) AS n FROM write_operation_receipts WHERE operation_id=${data.operationId}`)===0,'DENIED_RECEIPT');
      return {grantScoped:true,withdrawalBlockedSave:true,revocationBlockedReadAndWrite:true};
    });
    report.pool=connection.diagnostics();
    await test('history_receipts_and_audit',async()=>{
      const participants=employeesIds.slice(20,60);
      const stored=await rows(connection.db,sql`SELECT s.employee_id, s.weekdays, e.version
        FROM employee_rest_schedules s INNER JOIN employees e ON s.employee_id=e.id
        WHERE s.employee_id IN (${ids(participants)})`);
      const schedules=new Map(stored.map(row=>[row.employee_id,row]));
      check(stored.length===participants.length && participants.every((id,i)=>{
        const row=schedules.get(id);
        return row?.version===2 && isDeepStrictEqual(typeof row.weekdays==='string' ? JSON.parse(row.weekdays) : row.weekdays,[i%5]);
      }),'SAVED_REST_MISMATCH');
      const saved=await number(connection.db,sql`SELECT COUNT(*) AS n FROM employee_leave_data_history
        WHERE employee_version>1 AND employee_id IN (${ids(employeesIds)})`);
      const receipts=await rows(connection.db,sql`SELECT response_json FROM write_operation_receipts
        WHERE actor_user_id IN (${ids(actors.map(a=>a.id))})`);
      const audit=await rows(connection.db,sql`SELECT action,result,before_values,after_values,metadata FROM audit_outbox
        WHERE actor_user_id IN (${ids(actors.map(a=>a.id))})`);
      const originals=audit.filter(r=>r.action==='employees.leave.save' && r.result==='success').length;
      const denials=audit.filter(r=>r.result==='denied').length;
      check(!JSON.stringify([receipts,audit]).includes(marker),'PRIVATE_AUDIT_OR_RECEIPT');
      check(receipts.every(r=>r.response_json!=null),'UNFINISHED_RECEIPT');
      check(saved===47 && receipts.length===saved && originals===saved && denials>0,'WRITE_TOTAL');
      return {saved,receipts:receipts.length,originals,denials,verifiedRestSchedules:stored.length};
    });
  }finally{
    if(listener) await new Promise(resolve=>listener.close(resolve));
    await Promise.allSettled([...pending]);
    try{
      if(report.before && await number(connection.db,sql`SELECT COUNT(*) AS n FROM madartest.branches WHERE id=${branch} AND name=${marker}`)){
        console.info('Removing scoped fixtures');
        await cleanup(connection);
        check(same(report.before,await baseline(connection.db)),'BASELINE_CHANGED');
      }
    }finally{await connection.close();}
    if(report.before){
      for (let attempt=1; attempt<=2; attempt++) {
        const verify=connect();
        try {
          report.after=await baseline(verify.db);
          check(same(report.before,report.after),'BASELINE_CHANGED');
          report.cleaned=true;
          report.readbackAttempts=attempt;
          break;
        } catch (e) {
          if (attempt===2 || safe(e)!=='DB_WAIT_TIMEOUT') throw e;
        } finally {await verify.close();}
      }
    }
  }
}
try{await run();}catch(e){report.failure=safe(e);}
report.finishedUTC=new Date().toISOString();
report.functionalChecksPassed=!!report.cleaned && !report.failure && report.cases.length===12 && report.cases.every(c=>c.passed);
report.targetsMet=report.functionalChecksPassed && Object.values(report.latencyMs).every(metric=>metric.met!==false);
if (!report.functionalChecksPassed) process.exitCode=1;
const serialized=JSON.stringify(report,null,2)+'\n';
check(![marker,secret,...actors.flatMap(a=>[a.cookie,a.csrf])].some(s=>serialized.includes(s))&&!serialized.includes('mysql://'),'PRIVATE_REPORT');
if(report.before) await writeFile('docs/EMPLOYEE_LEAVE_DATA_TIDB_AFTER_QUERY_CHANGES.json',serialized);
console.info(JSON.stringify({error:report.failure,cleaned:report.cleaned,checks:report.functionalChecksPassed,latency:report.latencyMs}));
