import { drizzle } from 'drizzle-orm/mysql2';
import type { Pool } from 'mysql2/promise';
import { expect, test } from 'vitest';
import { effectivePermissions } from '../../../core/permissions/guard.ts';
import { conversionVersion } from '../../../core/operational-day/index.ts';
import type { DatabaseConnection } from '../../../core/database/connection.ts';
import { buildEmployeeListQuery, createEmployeesStore } from '../repository.ts';
import { buildSnapshotQuery, decodeSnapshot } from '../leave-snapshot.ts';
import { employeeFields } from './fields.ts';

type Call = { sql: string; params: unknown[] };
const write = { affectedRows: 1, insertId: 0 };
function recording(answer: (call: Call) => unknown = call => call.sql.startsWith('select') ? [] : write) {
  const calls: Call[] = [];
  const client = { async query(query: { sql: string }, params: unknown[] = []) {
    const call = { sql: query.sql, params }; calls.push(call); return [answer(call), []];
  } };
  const db = drizzle({ client: client as unknown as Pool });
  const connection: DatabaseConnection = { db, transaction: db.transaction.bind(db), ping: async () => {}, close: async () => {} };
  return { db, store: createEmployeesStore(connection), calls };
}
const { employmentStatus: _status, ...editable } = employeeFields('branch-id', 'department-id');

const directoryClock = {
  id: '00000000-0000-4000-8000-000000000001', createdBy: '00000000-0000-4000-8000-000000000002',
  createdAt: '2026-12-01 11:00:00.000', revision: 1, conversionVersion, calendarKind: 'hijri', inputCalendar: 'gregorian',
  effectiveDate: '2026-12-02', inputDate: '2026-12-02', timeZone: 'Asia/Riyadh', startMinute: 270, endMinute: 120,
  basisRef: null, supersedesId: null,
};
test.each([
  ['2026-12-02T04:29:59', 'active'],
  ['2026-12-03T01:59:59', 'inactive'],
  ['2026-12-03T03:00:00', 'inactive'],
  ['2026-12-03T04:30:00', 'active'],
])('one directory read chooses current status across first day, overnight and gap at %s', async (date, expected) => {
  const item = { cursorKey: '001', employmentStatus: 'active', previousStatus: 'inactive', todayStatus: 'active' };
  const { store, calls } = recording(({ sql }) => sql.startsWith('select') ? [
    ['directory', JSON.stringify({ ...item, cursorKey: '002', todayStatus: null })],
    ['clock', JSON.stringify(directoryClock)], ['revision', '{"revision":1}'], ['directory', JSON.stringify(item)],
  ] : write);
  const rows = await store.transaction(tx => tx.listEmployees({ q: 'a%!', cursor: '000', branchId: 'b', departmentId: 'd' },
    26, new Date(date + '+03:00')));
  expect(rows).toEqual([{ cursorKey: '001', employmentStatus: expected },
    { cursorKey: '002', employmentStatus: date.startsWith('2026-12-02') ? 'active' : 'inactive' }]);
  expect(calls.map(c => c.sql.split(' ')[0])).toEqual(['begin', 'select', 'commit']);
  const query = calls[1];
  expect(query.sql).toContain('ORDER BY `employees`.`employee_number_key` ASC LIMIT ?');
  expect(query.sql).toContain('`departments`.`branch_id` = `employees`.`branch_id`');
  expect(query.sql).not.toMatch(/passport|biometric|identity_number|salary|for update|a%!/);
  expect(query.params.slice(-9)).toEqual(['b','d','000','a!%!!%','%a!%!!%','%a!%!!%','%a!%!!%','%a!%!!%',26]);
});

test('without configured time the directory uses stored status and retains all cursor rows in binary order', async () => {
  const keys = ['😀', 'ع', 'é', 'a', ...Array.from({ length: 22 }, (_, i) => String(21-i).padStart(2, '0'))];
  const { store } = recording(({ sql }) => sql.startsWith('select') ? keys.map(cursorKey => ['directory',
    JSON.stringify({ cursorKey, employmentStatus: 'active', todayStatus: 'inactive', previousStatus: 'inactive' })]) : write);
  const rows = await store.transaction(tx => tx.listEmployees({}, 26, new Date('2026-12-03T05:00:00Z')));
  expect(rows).toHaveLength(26);
  expect(rows.slice(-4).map(row => row.cursorKey)).toEqual(['a','é','ع','😀']);
  expect(rows.every(row => row.employmentStatus === 'active')).toBe(true);
});

test('directory SQL binds its scope, text cursor and literal LIKE escapes, and uses TiDB LOWER on number search', async () => {
  const { db, store, calls } = recording();
  const input = { branchId: 'branch-id', departmentId: 'department-id', employmentStatus: 'inactive' as const, cursor: '00İ', q: 'İ%_!' };
  await store.transaction(tx => tx.listEmployees(input, 26, new Date('2026-12-10T08:00Z')));
  const query = calls.find(call => call.sql.includes('from `employees`'))!;
  expect(calls.filter(c => c.sql.startsWith('select'))).toHaveLength(2);
  expect(query.sql).toContain('`employees`.`branch_id` = ?'); expect(query.sql).toContain('`employees`.`department_id` = ?');
  expect(query.sql).toContain('`employees`.`employment_status` = ?'); expect(query.sql).toContain('`employees`.`employee_number_key` > ?');
  expect(query.sql).toContain("LIKE LOWER(?) ESCAPE '!'"); expect(query.sql).toContain("`employees`.`full_name` LIKE ? ESCAPE '!'");
  expect(query.sql).toContain('order by `employees`.`employee_number_key` asc limit ?');
  for(const column of ['job_title','job_title_en'])expect(query.sql).toContain("\x60employees\x60.\x60"+column+"\x60 LIKE ? ESCAPE '!'");
  expect(query.sql).toContain("`employees`.`full_name_en` LIKE ? ESCAPE '!'");
  expect(query.params).toEqual(['branch-id', 'department-id', 'inactive', '00İ', 'İ!%!_!!%', '%İ!%!_!!%', '%İ!%!_!!%', '%İ!%!_!!%', '%İ!%!_!!%', 26]);
  expect(query.sql).not.toMatch(/passport_number|residency_number|biometric_number|offset|select \*/i);
  expect(buildEmployeeListQuery(db, input, 26).toSQL()).toEqual({ sql: query.sql, params: query.params });
});

test('general employee edits still lock the employee and matching department/branch relation', async () => {
  const { store, calls } = recording(); await store.transaction(tx => tx.getEmployee('employee-id'));
  const query = calls.find(call => call.sql.startsWith('select'))!;
  expect(query.sql).toContain('`departments`.`branch_id` = `employees`.`branch_id`');
  expect(query.sql).toContain('`employees`.`id` = ?'); expect(query.sql).toContain('for update');
  expect(query.sql).toContain('`employees`.`passport_number`'); expect(query.sql).not.toContain('employee_number_key');
  expect(query.sql).not.toMatch(/created_at|updated_at/); expect(query.params).toEqual(['employee-id', 1]);
  for (const column of ['medical_insurance_annual_cost', 'end_of_service_annual_cost', 'residency_annual_cost', 'housing_daily_cost', 'social_insurance_daily_cost']) {
    expect(query.sql).toContain('`employees`.`' + column + '`');
  }
});

test('the directory checks only employees.read and still applies an explicit user denial', async () => {
  const hash = Buffer.alloc(32, 1), stamp = '2026-12-18 08:00:00.000';
  const session = ['session', hash, 'user', 'authenticated', 1, stamp, stamp, stamp, stamp, stamp, null, 1];
  const user = ['user', 'name', 'name', 'unused', 'role', 'active', 0, 1, stamp, stamp];
  const { store, calls } = recording(({ sql }) => sql.startsWith('select')
    ? [[...session, ...user, 'hr', 'employees.read', 'deny']] : write);
  await store.transaction(async tx => {
    const actor = await tx.readAuthorization!(hash, 'employees.read', false);
    expect(effectivePermissions(actor!.user)).toEqual([]);
    expect(await tx.readAuthorization!(hash, 'employees.update', false)).toBeNull();
    expect(await tx.readAuthorization!(hash, 'employees.read', true)).toBeNull();
  }, 'directory');
  const reads = calls.filter(c => c.sql.startsWith('select'));
  expect(reads).toHaveLength(1);
  expect(reads[0].sql).not.toMatch(/join `permissions`|for update/);
  expect(reads[0].params).toContain('employees.read');
});

test.each([false, true])('all employee grants and overrides use the requested account lock (%s)', async lock => {
  const hash = Buffer.alloc(32, 1), stamp = '2026-12-18 08:00:00.000';
  const session = ['session', hash, 'user', 'authenticated', 1, stamp, stamp, stamp, stamp, stamp, null, 1];
  const user = ['user', 'name', 'name', 'unused', 'role', 'active', 0, 1, stamp, stamp];
  const permissions = [
    ['hr', 'employees.read', 'employees.read', null],
    ['hr', 'employees.service.manage', 'employees.service.manage', 'deny'],
    ['hr', 'employees.rest.manage', null, 'grant'],
    ['hr', 'employees.opening.correct', null, null],
  ];
  const { store, calls } = recording(({sql}) => {
    if (!sql.startsWith('select')) return write;
    if (sql.endsWith('for update')) return [[...session, ...user]];
    return lock ? permissions : permissions.map(row => [...session, ...user, ...row]);
  });
  const actor = await store.transaction(tx => tx.readAuthorization!(hash, 'employees.read', lock));
  expect(actor?.session.tokenHash).toEqual(hash);
  expect(effectivePermissions(actor!.user)).toEqual(['employees.read','employees.rest.manage']);
  const selects = calls.filter(call => call.sql.startsWith('select'));
  expect(selects).toHaveLength(lock ? 2 : 1);
  expect(selects[0].sql).toContain('inner join `users`');
  expect(selects[0].sql.includes('for update')).toBe(lock);
  if (lock) expect(selects[0].sql).not.toMatch(/roles|role_permissions|user_permission_overrides/);
  const access = selects.at(-1)!;
  expect(access.sql).not.toContain('for update');
  expect(access.sql).toContain('left join `user_permission_overrides`');
  expect(access.params).toEqual(expect.arrayContaining(['employees.opening.correct','employees.opening.document',
    'employees.rest.manage','employees.service.manage','employees.create','employees.update','employees.change_status','employees.read']));
  expect(access.params).not.toContain('settings.manage');
});

test('unknown sessions and permissions outside employees do not fall back to shared locks', async () => {
  const {store,calls} = recording();
  await store.transaction(async tx => {
    expect(await tx.readAuthorization!(Buffer.alloc(32),'users.manage',true)).toBeNull();
    expect(await tx.readAuthorization!(Buffer.alloc(32),'employees.read',true)).toBeNull();
  });
  expect(calls.filter(q=>q.sql.startsWith('select'))).toHaveLength(1);
});

test('directory, detail and preview use snapshots, leave writes lock only the selected employee', async () => {
  const {store,calls} = recording();
  await store.transaction(async tx => {
    await tx.getBranch('branch','read');
    await tx.getDepartment('branch','dept','read');
    await tx.employeeSnapshot('employee', new Date('2026-12-18T12:00Z'), []);
    await tx.getLeaveEmployee('employee','read');
    await tx.getLeaveEmployee('employee','write');
  });
  const reads = calls.filter(q=>q.sql.startsWith('select'));
  expect(reads).toHaveLength(5);
  expect(reads.slice(0,4).every(q=>!q.sql.includes('for update'))).toBe(true);
  expect(reads[4].sql).toContain('for update');
  expect(reads[4].sql).not.toMatch(/\bjoin\b|branches|departments|passport_number/);
  expect(reads[4].params).toEqual(['employee',1]);
});

test.each([null, 0, 1])('one employee detail query includes authorized history, clock and exact amounts (%s)', async flag => {
  const employee = { ...employeeFields('branch','department'), id: 'employee', version: 3, allowRedirection: flag,
    housingDailyCost: '33.40', annualLeaveOpeningBalance: '2.50' };
  const {store, calls} = recording(({sql}) => sql.startsWith('select') ? [['employee', JSON.stringify(employee)]] : write);
  const result = await store.transaction(tx => tx.employeeSnapshot('employee', new Date('2026-12-18T12:00Z'), ['rest']));
  expect(result?.employee).toEqual({ ...employee, allowRedirection: flag === null ? null : !!flag });
  expect(result?.snapshot.data.opening.amount).toBe('2.50');
  const selects = calls.filter(call => call.sql.startsWith('select'));
  expect(selects).toHaveLength(1);
  const [query] = selects;
  expect(query.sql).toContain('CAST(`employees`.`housing_daily_cost` AS CHAR)');
  expect(query.sql).toContain('CAST(`employees`.`annual_leave_opening_balance` AS CHAR)');
  expect(query.sql).toContain('`departments`.`branch_id` = `employees`.`branch_id`');
  expect(query.sql).toContain('`employee_leave_data_history`.`section` in (?)');
  expect(query.params.at(-1)).toBe('rest');
  expect(query.sql).not.toMatch(/for update|employee_number_key|biometric_number_key/);
  expect(query.params).toEqual(expect.arrayContaining(Object.keys(employee)));
});

test('general update and status use independent compare-and-swap statements and never modify generated keys', async () => {
  const { store, calls } = recording(); const now = new Date('2026-11-30T10:00:00Z');
  expect(await store.transaction(tx => tx.updateEmployee('employee-id', 4, editable, now))).toBe(true);
  expect(await store.transaction(tx => tx.changeEmployeeStatus('employee-id', 5, 'inactive', now))).toBe(true);
  expect(calls.filter(call => call.sql.startsWith('update `payroll_source_guard`'))).toHaveLength(2);
  const updates = calls.filter(call => call.sql.startsWith('update `employees`'));
  expect(updates[0].sql.split(' where ')[0]).not.toContain('employment_status');
  expect(updates[0].sql).not.toMatch(/employee_number_key|biometric_number_key|created_at/);
  expect(updates[1].sql.split(' where ')[0]).not.toMatch(/full_name|employee_number|branch_id|department_id/);
  expect(updates.every(call => call.sql.includes('`employees`.`version` = ?') && call.sql.includes('`employees`.`id` = ?'))).toBe(true);
  expect(updates[1].params).toEqual(['inactive', '2026-11-30 10:00:00.000', 'employee-id', 5]);
  const lost = recording(call => call.sql.startsWith('update `employees`') ? { affectedRows: 0 } : write);
  expect(await lost.store.transaction(tx => tx.changeEmployeeStatus('employee-id', 1, 'inactive', now))).toBe(false);
});

test('a protected write and outbox share one transaction and fail together', async () => {
  const { store, calls } = recording(call => { if (call.sql.startsWith('insert into `audit_outbox`')) throw new Error('Synthetic outbox failure'); return write; });
  const now = new Date('2026-11-30T10:00:00Z');
  await expect(store.transaction(async tx => {
    await tx.updateEmployee('00000000-0000-4000-8000-000000000001', 1, editable, now);
    await tx.appendAudit({ eventId: '00000000-0000-4000-8000-000000000002', occurredAt: now, actorUserId: '00000000-0000-4000-8000-000000000003',
      actorRoleId: '00000000-0000-4000-8000-000000000004', actorRoleCode: 'hr', module: 'employees', action: 'employees.update',
      entityId: '00000000-0000-4000-8000-000000000001', entityVersion: 2, requestId: '00000000-0000-4000-8000-000000000005',
      result: 'success', reasonCode: null, metadata: { changedFields: ['fullName'] } });
  })).rejects.toThrow();
  expect(calls.at(-1)?.sql).toBe('rollback'); expect(calls.some(call => call.sql === 'commit')).toBe(false);
});

test('dated directory uses the same as-of status before filtering and pagination, without a query per employee', async()=>{
  const {db,calls}=recording();
  await buildEmployeeListQuery(db,{employmentStatus:'inactive'},26,'2026-12-10');
  const selects=calls.filter(q=>q.sql.startsWith('select'));
  expect(selects).toHaveLength(1);
  expect(selects[0].sql).toContain('MAX(`starts_on`)');
  expect(selects[0].sql).toContain('where `employee_status_changes`.`starts_on` <= ? group by');
  expect(selects[0].sql.match(/COALESCE\(/g)).toHaveLength(2);
  expect(selects[0].sql).not.toContain('ORDER BY s.starts_on');
  expect(selects[0].params).toEqual(['2026-12-10','inactive',26]);
});

test('one round trip returns the clock, sections and only authorized history', async () => {
  const {store,calls,db}=recording();
  const now=new Date('2026-12-18T21:30:00Z');
  const empty=await store.transaction(tx=>tx.leaveSnapshot('staff-id','0.00',now,['rest']));
  expect(empty.clock).toEqual({day:null,asOf:null,next:null,revision:0});
  expect(empty.data.opening).toMatchObject({amount:'0.00',mode:'pending'});
  const queries=calls.filter(r=>r.sql.startsWith('select'));
  expect(queries).toHaveLength(1);
  expect(queries[0].params).toEqual(expect.arrayContaining(['2026-12-19','2026-12-18']));
  expect(queries[0].params.filter(v=>v==='staff-id')).toHaveLength(6);
  expect(queries[0].sql).toContain('`employee_leave_data_history`.`section` in (?)');
  expect(queries[0].params.at(-1)).toBe('rest');
  expect(buildSnapshotQuery(db,now,'staff-id').toSQL().sql).not.toContain('employee_leave_data_history');
  expect(buildSnapshotQuery(db,now).toSQL().sql).not.toContain('employee_');
  expect(buildSnapshotQuery(db,null,'staff-id').toSQL().sql).not.toContain('operational_day_versions');
});

test('unordered result arms preserve dates, decimals, keys, history order and nulls',()=>{
  const row=(kind:string,body:unknown)=>({kind,body:JSON.stringify(body)});
  const booking={start:'2026-12-01',end:'2026-12-02',days:'1.25'};
  const history={section:'rest',createdAt:'2026-12-01 01:02:03.123',before:null,after:[]};
  const result=decodeSnapshot([
    row('booking',{...booking,referenceKey:'z',reference:'Z',included:0}),
    row('status',{start:'2027-01-01',status:'inactive',reference:'لاحق'}),
    row('rest',{...booking,days:[6],reason:'مؤقت'}),
    row('history',{...history,version:1}),
    row('opening',{matched:1,mode:'verified',through:'2026-11-30',reference:'الرصيد',sources:[]}),
    row('booking',{...booking,referenceKey:'a',reference:'A',included:1}),
    row('rest',{start:booking.start,end:null,days:[5],reason:'أساسي'}),
    row('status',{start:'2026-01-01',status:'active',reference:''}),
    row('history',{...history,version:2}),
  ],'8.75');
  expect(result.data.status.map(r=>r.status)).toEqual(['active','inactive']);
  expect(result.data.rest.map(r=>r.days)).toEqual([[5],[6]]);
  expect(result.data.opening).toMatchObject({matched:true,amount:'8.75',reference:'الرصيد'});
  expect(result.data.opening.bookings).toEqual([
    {...booking,reference:'A',included:true},{...booking,reference:'Z',included:false},
  ]);
  expect(result.history.map(r=>r.version)).toEqual([2,1]);
  expect(result.history[0].createdAt).toBe('2026-12-01T01:02:03.123Z');
  expect(decodeSnapshot([],null).data.opening.amount).toBeNull();
});

test('a single unchanged rest key uses one update, while key changes replace the old schedule',async()=>{
  const {store,calls}=recording(q=>q.sql.startsWith('UPDATE ')?{affectedRows:2}:write);
  const initial={start:'2026-01-01',end:null,days:[5],reason:'initial'};
  const save=async(start:string)=>{
    const after=[{...initial,start,days:[4]}];
    await store.transaction(tx=>tx.saveLeaveChange('person',1,{section:'rest',value:after},{
      section:'rest',actorId:'actor',reason:'test',version:2,createdAt:'2026-01-01T00:00:00Z',before:[initial],after,
    }));
  };
  await save(initial.start);
  expect(calls.filter(c=>c.sql.includes('employee_rest_schedules')).map(c=>c.sql.split(' ')[0])).toEqual(['UPDATE']);
  const update=calls.find(c=>c.sql.startsWith('UPDATE '))!;
  expect(update.sql).toContain('INNER JOIN `employee_rest_schedules` ON `employee_rest_schedules`.`employee_id` = `employees`.`id`');
  expect(update.sql).toContain('WHERE `employees`.`id` = ? AND `employees`.`version` = ?');
  expect(update.sql).toContain('`employee_rest_schedules`.`temporary` = ? AND `employee_rest_schedules`.`starts_on` = ?');
  expect(update.params.slice(-4)).toEqual(['person',1,false,initial.start]);
  calls.length=0;
  await save('2026-01-02');
  expect(calls.filter(c=>c.sql.includes('employee_rest_schedules')).map(c=>c.sql.split(' ')[0])).toEqual(['delete','insert']);
});

test('a missing rest target reports a conflict and a partial update rolls back before recording history',async()=>{
  const before=[{start:'2026-01-01',end:null,days:[5],reason:'initial'}];
  const after=[{...before[0],days:[3]}];
  for (const affectedRows of [0,1]) {
    const {store,calls}=recording(q=>q.sql.startsWith('UPDATE ')?{affectedRows}:write);
    const save=store.transaction(tx=>tx.saveLeaveChange('person',1,{section:'rest',value:after},{
      section:'rest',actorId:'actor',reason:'test',version:2,createdAt:'2026-01-01T00:00:00Z',before,after,
    }));
    if (affectedRows===0) await expect(save).resolves.toBe(false);
    else {
      await expect(save).rejects.toThrow('Incomplete rest schedule update.');
      expect(calls.at(-1)?.sql).toBe('rollback');
    }
    expect(calls.some(c=>c.sql.includes('employee_leave_data_history'))).toBe(false);
  }
});
