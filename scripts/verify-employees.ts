/** Explicit M4-01 verification on an empty, dedicated madartest only. No DDL. */
import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { writeFile } from 'node:fs/promises';
import { request as httpRequest } from 'node:http';
import { resolve } from 'node:path';
import { sql } from 'drizzle-orm';
import express from 'express';
import { format } from 'mysql2';
import { employees as employeesTable } from '../database/schema/employees.ts';
import { createApp } from '../server/app.ts';
import { createAuditStore } from '../server/core/audit/repository.ts';
import { hashPassword } from '../server/core/auth/password.ts';
import { openDatabase } from '../server/core/database/connection.ts';
import { createAuthStore, sqlUtc } from '../server/modules/auth/repository.ts';
import type { AuthTransaction } from '../server/modules/auth/store.ts';
import { buildEmployeeListQuery, createEmployeesStore } from '../server/modules/employees/repository.ts';
import type { EmployeesStore, EmployeesTransaction } from '../server/modules/employees/store.ts';
import { createInput as parseEmployeeCreateInput } from '../server/modules/employees/validation.ts';
import { createOrganizationStore } from '../server/modules/organization/repository.ts';
import type { Employee, EmployeeEditableFields, EmployeeFields, EmployeeListInput, EmployeeMutationResult, EmployeeSummary } from '../shared/employees/contracts.ts';
import { employeeFieldDefinitions, employeeFieldKeys, employeeFieldSchemaVersion } from '../shared/employees/fields.ts';
import { initialRolePermissions, permissionCodes } from '../shared/permissions/catalog.ts';

const tableNames = ['audit_events', 'audit_outbox', 'auth_throttles', 'branches', 'departments', 'employees',
  'numbering_counters', 'numbering_issuances', 'numbering_series', 'permissions', 'role_permissions', 'roles',
  'sessions', 'user_permission_overrides', 'users', 'write_operation_receipts'] as const;
const expectedMigrations = [
  { hash: '28613c7d87709947e45105ac0489c2ff99d1e5beae4009dca9cb7b0c3f4541c8', created_at: 1795360011508 },
  { hash: '0c6666805e703a5b659f642ae1b1fc1bc294f68b36aa77b58e20e171ce70b927', created_at: 1795605194621 },
  { hash: '8b33d941550b2d3957ce209ee798367e6b34f2e2c6d565468dcef92efbaa2b01', created_at: 1796119294893 },
];
const runId = randomUUID(), prefix = `Emp-${runId}-`;
const outputPath = resolve(process.argv[2] ?? 'docs/EMPLOYEE_FIELDS_EXPANSION_RESULTS.json');
const secrets = new Set<string>();
const cases: { name: string; passed: boolean; [key: string]: unknown }[] = [];
const report: Record<string, unknown> = { runId, startedAt: new Date().toISOString(), environment: {
  database: 'madartest', actualHttpServer: 'localhost', node: process.version, timingsIncludeRemoteNetwork: true,
  productionDatabaseTouched: false, schemaChanges: false, globalSettingsChanged: false, applicationPools: 1,
}, cases, limits: [
  'Synthetic 200-employee fixture and representative HTTP cases; this is not a Railway or production SLA.',
  'Ten distinct authenticated users share one pool and the actual two role permission sets. Row/role locks may serialize work.',
  'EXPLAIN is captured without ANALYZE or statistics changes; pseudo statistics are reported when present.',
  'No employee deletion API, employee login account, numbering issuance or physical-device test is exercised.',
] };
class VerificationFailure extends Error {
  readonly code: string;
  constructor(code: string) { super(code); this.code = code; }
}
function assert(value: unknown, code: string): asserts value { if (!value) throw new VerificationFailure(code); }
function safeFailure(error: unknown) {
  if (error instanceof VerificationFailure) return error.code;
  let current = error;
  for (let depth = 0; depth < 6 && current && typeof current === 'object'; depth++) {
    const value = current as { reason?: unknown; code?: unknown; cause?: unknown };
    for (const code of [value.reason, value.code]) {
      if (typeof code === 'string' && /^(?:DB_|AUTH_|EMPLOYEES_)[A-Z_]+$/.test(code)) return code;
    }
    current = value.cause;
  }
  return 'VERIFICATION_FAILURE';
}
const rounded = (value: number) => Math.round(value * 1000) / 1000;
function latency(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  return { samples: values.length, p50Ms: rounded(sorted[Math.ceil(sorted.length * .5) - 1] ?? 0),
    p95Ms: rounded(sorted[Math.ceil(sorted.length * .95) - 1] ?? 0), maxMs: rounded(sorted.at(-1) ?? 0) };
}
const hasSecret = (value: string) => [...secrets].some(secret => secret.length > 0 && value.includes(secret));
function protectEmployee(value: EmployeeFields) {
  for (const key of employeeFieldKeys) {
    const field = employeeFieldDefinitions[key], content = value[key];
    if ((field.kind === 'text' || field.kind === 'email') && typeof content === 'string' && content.length >= 12) secrets.add(content);
  }
}
function editable(employee: EmployeeFields | Employee): EmployeeEditableFields {
  assert(employeeFieldKeys.every(key => Object.hasOwn(employee, key)), 'EDITABLE_FIELDS_MISSING');
  const projected = Object.fromEntries(employeeFieldKeys.map(key => [key, employee[key]]));
  // Legacy NULL values must be completed explicitly, never hidden by a type assertion.
  const validated = parseEmployeeCreateInput({ schemaVersion: employeeFieldSchemaVersion, operationId: randomUUID(), employee: projected }).employee;
  const { employmentStatus: _status, ...fields } = validated;
  return fields;
}
function minimal(value: unknown): asserts value is EmployeeMutationResult {
  assert(value && typeof value === 'object' && !Array.isArray(value), 'MUTATION_RESULT_SHAPE');
  const data = value as EmployeeMutationResult;
  assert(Object.keys(data).sort().join(',') === 'changed,employeeId,version'
    && typeof data.employeeId === 'string' && typeof data.changed === 'boolean'
    && Number.isSafeInteger(data.version) && data.version > 0, 'MUTATION_RESULT_NOT_MINIMAL');
}

async function main() {
  const connectionString = process.env.MADAR_TEST_DATABASE_URL;
  assert(connectionString, 'MISSING_TEST_DATABASE_URL');
  const url = new URL(connectionString);
  assert(url.protocol === 'mysql:' && decodeURIComponent(url.pathname) === '/madartest', 'TEST_DATABASE_ONLY');
  secrets.add(connectionString);
  if (url.password) secrets.add(decodeURIComponent(url.password));
  const connection = openDatabase(connectionString, process.env.MADAR_TEST_DATABASE_TLS_CA_PEM);
  type Query = Parameters<typeof connection.db.execute>[0];
  const rows = async (query: Query) => (await connection.db.execute(query))[0] as unknown as Record<string, unknown>[];
  const count = async (query: Query) => Number((await rows(query))[0]?.n ?? 0);
  const idsSql = (ids: Iterable<string>) => sql.join([...ids].map(id => sql`${id}`), sql`, `);
  async function inventory() {
    assert((await rows(sql`SELECT DATABASE() AS database_name`))[0]?.database_name === 'madartest', 'DATABASE_GUARD');
    const tables = await rows(sql`SELECT TABLE_NAME AS table_name FROM information_schema.TABLES WHERE TABLE_SCHEMA='madartest' AND TABLE_TYPE='BASE TABLE'`);
    assert(tables.length === 17 && tables.every(row => [...tableNames, '__drizzle_migrations'].includes(row.table_name as never)), 'SCHEMA_TABLE_MISMATCH');
    const counts: Record<string, number> = {};
    for (const table of tableNames) counts[table] = await count(sql.raw(`SELECT COUNT(*) AS n FROM \`madartest\`.\`${table}\``));
    const migrations = (await rows(sql`SELECT hash, created_at FROM __drizzle_migrations ORDER BY created_at`))
      .map(row => ({ hash: row.hash, created_at: Number(row.created_at) }));
    assert(JSON.stringify(migrations) === JSON.stringify(expectedMigrations), 'MIGRATION_MISMATCH');
    const indexes = await count(sql`SELECT COUNT(*) AS n FROM (SELECT TABLE_NAME, INDEX_NAME FROM information_schema.STATISTICS WHERE TABLE_SCHEMA='madartest' AND TABLE_NAME<>'__drizzle_migrations' GROUP BY TABLE_NAME, INDEX_NAME) AS index_names`);
    const foreignKeys = await count(sql`SELECT COUNT(*) AS n FROM information_schema.TABLE_CONSTRAINTS WHERE CONSTRAINT_SCHEMA='madartest' AND CONSTRAINT_TYPE='FOREIGN KEY'`);
    assert(indexes === 42 && foreignKeys === 13, 'SCHEMA_KEYS_MISMATCH');
    return { database: 'madartest', counts, indexes, foreignKeys, migrations };
  }
  const adminRole = randomUUID(), hrRole = randomUUID();
  const branchIds = [randomUUID(), randomUUID()], departmentIds = [randomUUID(), randomUUID()];
  const actors = Array.from({ length: 10 }, (_, index) => ({ id: randomUUID(), sessionId: randomUUID(), index,
    roleId: index % 2 ? hrRole : adminRole, token: randomBytes(32).toString('base64url') }));
  const actorIds = actors.map(actor => actor.id), sessionIds = new Set<string>(actors.map(actor => actor.sessionId));
  const employeeIds = new Set<string>(), eventIds = new Set<string>(), throttleKeys = new Set<string>();
  const pendingTransactions = new Set<Promise<unknown>>();
  const secret = randomBytes(48).toString('base64url'), password = randomBytes(24).toString('base64url');
  secrets.add(secret); secrets.add(password);
  const configuredOrigin = 'http://127.0.0.1:3000';
  const snapshots = actors.map(actor => {
    const csrf = createHmac('sha256', secret).update(`csrf:${createHash('sha256').update(actor.token).digest('hex')}`).digest('base64url');
    secrets.add(actor.token); secrets.add(csrf);
    return { cookie: `madar_dev_session=${actor.token}`, csrf };
  });
  let fixtureCommitConfirmed = false, httpOutcomeUncertain = false, droppedResponses = 0;
  let listener: ReturnType<ReturnType<typeof createApp>['listen']> | undefined;
  let origin = '';
  let injection: { operationId: string; method: 'appendAudit' | 'completeWriteOperation' } | undefined;
  function pending<T>(task: Promise<T>): Promise<T> {
    pendingTransactions.add(task);
    void task.finally(() => pendingTransactions.delete(task)).catch(() => {});
    return task;
  }
  /** Instrumentation captures fixture IDs and injects failures without replacing real SQL. */
  function track<T extends AuthTransaction>(transaction: T): T {
    return new Proxy(transaction, { get(target, key, receiver) {
      const original = Reflect.get(target, key, receiver);
      if (typeof original !== 'function') return original;
      return (...args: unknown[]) => {
        const value = args[0] as { id?: string; eventId?: string; metadata?: { operationId?: string } } | undefined;
        if (key === 'insertEmployee' && value?.id) employeeIds.add(value.id);
        if (key === 'insertSession' && value?.id) sessionIds.add(value.id);
        if (key === 'appendAudit' && value?.eventId) eventIds.add(value.eventId);
        if (key === 'consumeThrottle') for (const hash of args[0] as Buffer[]) throttleKeys.add(hash.toString('hex'));
        const operationId = key === 'appendAudit' ? value?.metadata?.operationId : args[0];
        if (injection?.method === key && injection.operationId === operationId) {
          injection = undefined; throw new Error('Synthetic employee transaction failure');
        }
        return Reflect.apply(original, target, args);
      };
    } });
  }
  const baseAuthStore = createAuthStore(connection), baseEmployeesStore = createEmployeesStore(connection);
  const employeesStore: EmployeesStore = {
    transaction<T>(work: (tx: EmployeesTransaction) => Promise<T>) { return pending(baseEmployeesStore.transaction(tx => work(track(tx)))); },
  };
  const authStore = { transaction<T>(work: (tx: AuthTransaction) => Promise<T>) { return pending(baseAuthStore.transaction(tx => work(track(tx)))); } };
  type ApiResult<T = any> = { status: number; code?: string; data: T; elapsedMs: number };
  async function send<T = any>(actor: number, path: string, input: unknown = {}, mutation = false): Promise<ApiResult<T>> {
    assert(!httpOutcomeUncertain, 'SKIPPED_AFTER_UNCERTAIN_HTTP');
    const start = performance.now(), snapshot = snapshots[actor];
    // Explicit per-case overrides (including undefined) can test old clients.
    if (mutation) input = { schemaVersion: employeeFieldSchemaVersion, ...(input as object) };
    let response: Response, body: any;
    try {
      response = await fetch(`${origin}/api/trpc/employees.${path}${mutation ? '' : '?input=' + encodeURIComponent(JSON.stringify(input))}`, {
        method: mutation ? 'POST' : 'GET', headers: { cookie: snapshot.cookie, origin: configuredOrigin,
          ...(mutation ? { 'content-type': 'application/json', 'x-madar-csrf': snapshot.csrf } : {}) },
        ...(mutation ? { body: JSON.stringify(input) } : {}), signal: AbortSignal.timeout(15_000), redirect: 'manual',
      });
      body = await response.json();
    } catch { httpOutcomeUncertain = true; throw new VerificationFailure('HTTP_OUTCOME_UNCERTAIN'); }
    assert(response.headers.get('cache-control') === 'no-store' && !response.headers.has('location'), 'API_CACHE_OR_REDIRECT');
    if (body.error) {
      const serialized = JSON.stringify(body);
      assert(!hasSecret(serialized) && !/scrypt\$|password_hash|token_hash|ER_DUP_ENTRY|insert into|select .* from/i.test(serialized), 'PUBLIC_ERROR_EXPOSED_PRIVATE_DETAILS');
    }
    return { status: response.status, code: body.error?.message, data: body.result?.data, elapsedMs: rounded(performance.now() - start) };
  }
  async function check(name: string, work: () => Promise<Record<string, unknown>>) {
    console.info(`Verifying ${name}`);
    const start = performance.now();
    try { assert(!httpOutcomeUncertain, 'SKIPPED_AFTER_UNCERTAIN_HTTP'); cases.push({ name, passed: true, ...await work(), elapsedMs: rounded(performance.now() - start) }); }
    catch (error) { cases.push({ name, passed: false, failure: safeFailure(error), elapsedMs: rounded(performance.now() - start) }); }
  }
  const makeFields = (label: string, branch = 0): EmployeeFields => ({
    employeeNumber: `${prefix}${label}`, fullName: `Synthetic employee ${prefix}${label}`,
    fullNameEn: `Synthetic English ${prefix}${label}`, branchId: branchIds[branch], departmentId: departmentIds[branch],
    jobTitle: `Synthetic job ${runId}`, jobTitleEn: `Synthetic job English ${runId}`, joinedOn: '2025-01-15',
    employmentStatus: 'active', mobile: '+966500001234', email: `test-${runId}@example.invalid`, biometricNumber: null,
    identityNumber: `Identity-${runId}`, passportNumber: null, nationality: `Nationality-${runId}`, identityExpiresOn: '2028-02-29',
    contractType: `Contract-${runId}`, gender: 'Synthetic', maritalStatus: `Marital-${runId}`,
    addressAr: `Address Arabic ${runId}`, addressEn: `Address English ${runId}`, birthDate: '1990-01-01',
    annualLeaveOpeningBalance: '-2.50', passportExpiresOn: null, managerEmployeeNumber: `Manager-${runId}`,
    contractExpiresOn: '2028-12-31', socialInsuranceNumber: null, drivingLicenseNumber: null, drivingLicenseExpiresOn: null,
    identityVersion: '1', probationDays: null, destinationCountry: null, rentalContractNumber: null, extensionNumber: null,
    allowRedirection: null, bankName: null, iban: null, paymentMethod: null, companyCode: `Company-${runId}`,
    team: null, insuranceOccupation: null, employeeReference: null,
  });
  const fixture = Array.from({ length: 200 }, (_, index) => {
    const employee = makeFields(String(index).padStart(4, '0'), index % 2);
    if (index >= 174) employee.employeeNumber = `İ${employee.employeeNumber}`;
    employee.employmentStatus = index % 4 === 0 ? 'inactive' : 'active';
    if (index === 3) {
      employee.fullName = `Synthetic Literal%_! ${runId}`;
      employee.fullNameEn = `Synthetic English%_! ${runId}`;
    }
    protectEmployee(employee);
    const id = randomUUID(); employeeIds.add(id);
    return { ...employee, id, version: 1 };
  });
  async function allPages(filters: EmployeeListInput = {}, actor = 0) {
    const found: EmployeeSummary[] = [], cursors = new Set<string>();
    let cursor: string | undefined;
    for (let page = 0; page < 20; page++) {
      const result = await send<{ employees: EmployeeSummary[]; nextCursor?: string }>(actor, 'list', { ...filters, ...(cursor ? { cursor } : {}) });
      assert(result.status === 200 && Array.isArray(result.data?.employees), 'LIST_FAILED');
      assert(result.data.employees.length <= 25, 'LIST_PAGE_LIMIT');
      found.push(...result.data.employees);
      cursor = result.data.nextCursor;
      if (!cursor) { assert(new Set(found.map(value => value.id)).size === found.length, 'CURSOR_DUPLICATE_ROW'); return found; }
      assert(!cursors.has(cursor), 'CURSOR_LOOP'); cursors.add(cursor);
    }
    throw new VerificationFailure('CURSOR_PAGE_BOUND_EXCEEDED');
  }
  const sameIds = (actual: { id: string }[], expected: { id: string }[]) => actual.map(row => row.id).sort().join(',') === expected.map(row => row.id).sort().join(',');
  const originalEvents = (operationId: string, action: string) => count(sql`SELECT COUNT(*) AS n FROM audit_outbox WHERE action=${action} AND result='success' AND JSON_UNQUOTE(JSON_EXTRACT(metadata,'$.operationId'))=${operationId}`);
  async function override(actor: number, codes: string[], deny: boolean) {
    await connection.transaction(async tx => {
      for (const code of codes) {
        if (deny) await tx.execute(sql`INSERT INTO user_permission_overrides(user_id,permission_code,effect,updated_at) VALUES(${actors[actor].id},${code},'deny',${sqlUtc(new Date())})`);
        else await tx.execute(sql`DELETE FROM user_permission_overrides WHERE user_id=${actors[actor].id} AND permission_code=${code}`);
      }
    });
  }
  try {
    const tlsRows = await rows(sql`SHOW STATUS LIKE 'Ssl_cipher'`);
    assert(tlsRows.some(row => typeof row.Value === 'string' && row.Value.length > 0), 'TLS_REQUIRED');
    const preflight = await inventory(); report.preflight = { ...preflight, tls: true };
    assert(Object.values(preflight.counts).every(value => value === 0), 'TEST_DATABASE_NOT_EMPTY');
    const passwordHash = await hashPassword(password); secrets.add(passwordHash);
    const now = new Date(), timestamp = sqlUtc(now);
    await connection.transaction(async tx => {
      await tx.execute(sql`INSERT INTO roles(id,code,name,version,created_at,updated_at) VALUES
        (${adminRole},'system_admin',${prefix + 'admin'},1,${timestamp},${timestamp}),(${hrRole},'hr',${prefix + 'hr'},1,${timestamp},${timestamp})`);
      await tx.execute(sql`INSERT INTO permissions(code) VALUES ${sql.join(permissionCodes.map(code => sql`(${code})`), sql`, `)}`);
      for (const role of ['system_admin', 'hr'] as const) {
        const roleId = role === 'system_admin' ? adminRole : hrRole;
        await tx.execute(sql`INSERT INTO role_permissions(role_id,permission_code) VALUES ${sql.join(initialRolePermissions[role].map(code => sql`(${roleId},${code})`), sql`, `)}`);
      }
      for (const actor of actors) {
        await tx.execute(sql`INSERT INTO users(id,username,password_hash,role_id,account_status,must_change_password,auth_version,created_at,updated_at)
          VALUES(${actor.id},${prefix + actor.index},${passwordHash},${actor.roleId},'active',false,1,${timestamp},${timestamp})`);
        await tx.execute(sql`INSERT INTO sessions(id,token_hash,user_id,stage,auth_version,authenticated_at,absolute_expires_at,created_at,last_activity_at,expires_at,version)
          VALUES(${actor.sessionId},${createHash('sha256').update(actor.token).digest()},${actor.id},'authenticated',1,${timestamp},
          ${sqlUtc(new Date(now.getTime() + 8 * 3600_000))},${timestamp},${timestamp},${sqlUtc(new Date(now.getTime() + 30 * 60_000))},1)`);
      }
      for (let index = 0; index < 2; index++) {
        await tx.execute(sql`INSERT INTO branches(id,name,name_en,created_at,updated_at,version) VALUES(${branchIds[index]},${prefix + 'branch-' + index},${prefix + 'branch-en-' + index},${timestamp},${timestamp},1)`);
        await tx.execute(sql`INSERT INTO departments(id,branch_id,name,name_en,created_at,updated_at,version) VALUES(${departmentIds[index]},${branchIds[index]},${prefix + 'department-' + index},${prefix + 'department-en-' + index},${timestamp},${timestamp},1)`);
      }
      await tx.insert(employeesTable).values(fixture.map(employee => ({ ...employee, createdAt: timestamp, updatedAt: timestamp })));
    });
    fixtureCommitConfirmed = true;
    const app = express();
    app.use((request, response, next) => {
      if (request.get('x-fixture-drop-response') !== runId) { next(); return; }
      const originalWrite = response.write, originalEnd = response.end, originalFlush = response.flushHeaders;
      const chunks: unknown[][] = [];
      (response as any).write = (...args: unknown[]) => { chunks.push(args); return true; };
      response.flushHeaders = () => {};
      (response as any).end = (...args: unknown[]) => {
        response.write = originalWrite; response.end = originalEnd; response.flushHeaders = originalFlush;
        if (response.statusCode === 200) { droppedResponses++; request.socket.destroy(); return response; }
        for (const chunk of chunks) Reflect.apply(originalWrite, response, chunk);
        return Reflect.apply(originalEnd, response, args);
      };
      next();
    });
    app.use(createApp({ authStore, employeesStore, organizationStore: createOrganizationStore(connection), auditStore: createAuditStore(connection),
      authConfig: { origin: configuredOrigin, secret }, pingDatabase: connection.ping }));
    listener = app.listen(0, '127.0.0.1'); await once(listener, 'listening');
    const address = listener.address(); assert(address && typeof address !== 'string', 'LISTENER_MISSING');
    origin = `http://127.0.0.1:${address.port}`;
    report.configuration = { ...connection.diagnostics(), users: actors.length, seededEmployees: fixture.length, seededBranches: 2 };

    await check('directory_200_cursor_filters_literal_search_unicode', async () => {
      const first = await send<{ employees: EmployeeSummary[]; nextCursor?: string }>(0, 'list');
      assert(first.status === 200 && first.data.employees.length === 25 && first.data.nextCursor, 'FIRST_PAGE_INVALID');
      const expectedKeys = 'branchId,branchName,branchNameEn,departmentId,departmentName,departmentNameEn,employeeNumber,employmentStatus,fullName,fullNameEn,id,jobTitle,jobTitleEn,joinedOn,version';
      assert(first.data.employees.every(row => Object.keys(row).sort().join(',') === expectedKeys), 'SUMMARY_EXPOSES_PRIVATE_FIELDS');
      const all = await allPages(); assert(sameIds(all, fixture), 'CURSOR_200_MISMATCH');
      const ordered = await rows(sql`SELECT id FROM employees ORDER BY employee_number_key`);
      assert(all.map(row => row.id).join(',') === ordered.map(row => row.id).join(','), 'DIRECTORY_ORDER_MISMATCH');
      const filtered = await allPages({ branchId: branchIds[0], departmentId: departmentIds[0], employmentStatus: 'inactive' }, 1);
      assert(sameIds(filtered, fixture.filter(row => row.branchId === branchIds[0] && row.employmentStatus === 'inactive')), 'COMBINED_FILTER_MISMATCH');
      const branch = await allPages({ branchId: branchIds[1] });
      assert(sameIds(branch, fixture.filter(row => row.branchId === branchIds[1])), 'BRANCH_FILTER_MISMATCH');
      const name = await allPages({ q: `Literal%_! ${runId}` });
      assert(sameIds(name, [fixture[3]]), 'LITERAL_LIKE_ESCAPE_FAILED');
      const nameCase = await allPages({ q: `literal%_! ${runId}` }); assert(nameCase.length === 0, 'NAME_CASE_SENSITIVITY_CHANGED');
      const number = await allPages({ q: `${prefix}000`.toUpperCase() });
      assert(sameIds(number, fixture.slice(0, 10)), 'NUMBER_PREFIX_CASE_FAILED');
      const unicode = await allPages({ q: `İ${prefix}` });
      assert(sameIds(unicode, fixture.slice(174)), 'DATABASE_UNICODE_CURSOR_OR_LOWER_FAILED');
      return { total: all.length, firstPage: first.data.employees.length, combinedFilter: filtered.length, branchFilter: branch.length, literalMatches: name.length, unicodePages: 2, unicodeEmployees: unicode.length };
    });
    await check('detail_42_fields_and_minimal_create_receipt', async () => {
      const value: EmployeeFields = { ...makeFields('all-fields'), mobile: '+966500001234', email: `test-${runId}@example.invalid`,
        biometricNumber: `000Bio-${runId}`, identityNumber: `Identity-${runId}`, passportNumber: `Passport-${runId}`,
        nationality: `Synthetic-${runId}`, identityExpiresOn: '2028-02-29', passportExpiresOn: '2029-01-01',
        socialInsuranceNumber: `Insurance-${runId}`, drivingLicenseNumber: `License-${runId}`, drivingLicenseExpiresOn: '2029-03-15',
        probationDays: 0, destinationCountry: `Destination-${runId}`, rentalContractNumber: `Rent-${runId}`, extensionNumber: '000123',
        allowRedirection: false, bankName: `Bank-${runId}`, iban: `SyntheticIBAN-${runId}`, paymentMethod: `Payment-${runId}`,
        team: `Team-${runId}`, insuranceOccupation: `Occupation-${runId}`, employeeReference: `Reference-${runId}` };
      protectEmployee(value);
      const operationId = randomUUID(), created = await send(0, 'create', { operationId, employee: value }, true);
      assert(created.status === 200, 'ALL_FIELDS_CREATE_FAILED'); minimal(created.data);
      const detail = await send<{ employee: Employee }>(1, 'detail', { employeeId: created.data.employeeId });
      assert(detail.status === 200 && Object.keys(detail.data.employee).length === 48, 'DETAIL_FIELD_COUNT');
      for (const key of Object.keys(value) as (keyof EmployeeFields)[]) assert(detail.data.employee[key] === value[key], 'DETAIL_FIELD_MISMATCH');
      const receipt = (await rows(sql`SELECT response_json FROM write_operation_receipts WHERE operation_id=${operationId}`))[0]?.response_json;
      minimal(typeof receipt === 'string' ? JSON.parse(receipt) : receipt);
      return { createStatus: created.status, detailStatus: detail.status, businessFields: Object.keys(value).length, receiptMinimal: true };
    });
    await check('expanded_contract_old_clients_required_fields_and_decimal_zero', async () => {
      const target = fixture[2], employee = makeFields('contract-rejection'); protectEmployee(employee);
      const initialRows = await count(sql`SELECT COUNT(*) AS n FROM employees`);
      const initialReceipts = await count(sql`SELECT COUNT(*) AS n FROM write_operation_receipts`);
      const attempts: { path: string; body: Record<string, unknown>; code: string }[] = [];
      for (const schemaVersion of [undefined, 1]) {
        attempts.push(
          { path: 'create', body: { schemaVersion, operationId: randomUUID(), employee }, code: 'EMPLOYEES_CLIENT_UPDATE_REQUIRED' },
          { path: 'update', body: { schemaVersion, operationId: randomUUID(), employeeId: target.id, expectedVersion: 1, employee: editable(target) }, code: 'EMPLOYEES_CLIENT_UPDATE_REQUIRED' },
          { path: 'changeStatus', body: { schemaVersion, operationId: randomUUID(), employeeId: target.id, expectedVersion: 1, employmentStatus: 'inactive' }, code: 'EMPLOYEES_CLIENT_UPDATE_REQUIRED' },
        );
      }
      attempts.push(
        { path: 'create', body: { operationId: randomUUID(), employee: { ...employee, residencyNumber: 'obsolete-input' } }, code: 'EMPLOYEES_INVALID_INPUT' },
        { path: 'update', body: { operationId: randomUUID(), employeeId: target.id, expectedVersion: 1, employee: { ...editable(target), residencyExpiresOn: '2028-01-01' } }, code: 'EMPLOYEES_INVALID_INPUT' },
      );
      const missingCreate = { ...employee } as Partial<EmployeeFields>;
      const missingUpdate = { ...editable(target) } as Partial<EmployeeEditableFields>;
      delete missingCreate.email; delete missingUpdate.email;
      attempts.push(
        { path: 'create', body: { operationId: randomUUID(), employee: missingCreate }, code: 'EMPLOYEES_INVALID_INPUT' },
        { path: 'update', body: { operationId: randomUUID(), employeeId: target.id, expectedVersion: 1, employee: missingUpdate }, code: 'EMPLOYEES_INVALID_INPUT' },
      );
      for (const attempt of attempts) {
        const rejected = await send(0, attempt.path, attempt.body, true);
        assert(rejected.status === 400 && rejected.code === attempt.code, 'EXPANDED_CONTRACT_REJECTION_FAILED');
      }
      assert(await count(sql`SELECT COUNT(*) AS n FROM employees`) === initialRows
        && await count(sql`SELECT COUNT(*) AS n FROM write_operation_receipts`) === initialReceipts,
      'REJECTED_CONTRACT_CHANGED_BUSINESS_OR_RECEIPTS');
      const unchanged = await send<{ employee: Employee }>(0, 'detail', { employeeId: target.id });
      assert(unchanged.status === 200 && unchanged.data.employee.version === 1
        && unchanged.data.employee.employmentStatus === target.employmentStatus, 'REJECTED_CONTRACT_CHANGED_TARGET');
      const zero = { ...makeFields('decimal-zero'), annualLeaveOpeningBalance: '-000.00' }; protectEmployee(zero);
      const created = await send(0, 'create', { operationId: randomUUID(), employee: zero }, true);
      assert(created.status === 200, 'DECIMAL_ZERO_CREATE_FAILED'); minimal(created.data);
      const detail = await send<{ employee: Employee }>(0, 'detail', { employeeId: created.data.employeeId });
      assert(detail.status === 200 && detail.data.employee.annualLeaveOpeningBalance === '0.00', 'DECIMAL_ZERO_NOT_CANONICAL');
      const optional = employeeFieldKeys.filter(key => !employeeFieldDefinitions[key].required);
      assert(optional.length === 17 && optional.every(key => detail.data.employee[key] === null), 'OPTIONAL_FIELDS_NOT_NULL');
      return { rejectedRequests: attempts.length, oldClientMutations: 6, obsoleteFieldRequests: 2,
        missingRequiredEmailRequests: 2, failedRequestsBusinessChanges: 0, failedRequestsReceipts: 0,
        canonicalDecimalZero: true, absentOptionalFields: optional.length };
    });
    await check('legacy_null_fields_read_completion_and_independent_status', async () => {
      const legacy = [makeFields('legacy-complete'), makeFields('legacy-status')].map(employee => {
        protectEmployee(employee);
        const id = randomUUID(); employeeIds.add(id); return { ...employee, id };
      });
      const legacyTimestamp = sqlUtc(new Date());
      try {
        await connection.transaction(async tx => {
          for (const employee of legacy) {
            // Only the original seven mandatory business columns are populated.
            await tx.execute(sql`INSERT INTO employees(id,employee_number,full_name,branch_id,department_id,job_title,joined_on,employment_status,created_at,updated_at,version)
              VALUES(${employee.id},${employee.employeeNumber},${employee.fullName},${employee.branchId},${employee.departmentId},${employee.jobTitle},${employee.joinedOn},${employee.employmentStatus},${legacyTimestamp},${legacyTimestamp},1)`);
          }
        });
      } catch {
        httpOutcomeUncertain = true; throw new VerificationFailure('LEGACY_FIXTURE_OUTCOME_UNCERTAIN');
      }
      const oldRequired = new Set(['employeeNumber', 'fullName', 'branchId', 'departmentId', 'jobTitle', 'joinedOn', 'employmentStatus']);
      const nullableKeys = employeeFieldKeys.filter(key => !oldRequired.has(key));
      const before = await Promise.all(legacy.map(employee => send<{ employee: Employee }>(0, 'detail', { employeeId: employee.id })));
      assert(before.every(result => result.status === 200 && result.data.employee.version === 1
        && Object.keys(result.data.employee).length === 48 && nullableKeys.every(key => result.data.employee[key] === null)),
      'LEGACY_NULL_READ_FABRICATED_VALUES');
      const incompleteOperation = randomUUID();
      const incomplete = await send(0, 'update', { operationId: incompleteOperation, employeeId: legacy[0].id, expectedVersion: 1,
        employee: Object.fromEntries(employeeFieldKeys.filter(key => key !== 'employmentStatus').map(key => [key, before[0].data.employee[key]])) }, true);
      assert(incomplete.status === 400 && incomplete.code === 'EMPLOYEES_INVALID_INPUT'
        && await count(sql`SELECT COUNT(*) AS n FROM write_operation_receipts WHERE operation_id=${incompleteOperation}`) === 0,
      'LEGACY_INCOMPLETE_UPDATE_ACCEPTED');
      const completed = await send(0, 'update', { operationId: randomUUID(), employeeId: legacy[0].id, expectedVersion: 1, employee: editable(legacy[0]) }, true);
      assert(completed.status === 200, 'LEGACY_COMPLETION_FAILED'); minimal(completed.data);
      assert(completed.data.changed && completed.data.version === 2, 'LEGACY_COMPLETION_VERSION');
      const completeDetail = await send<{ employee: Employee }>(0, 'detail', { employeeId: legacy[0].id });
      assert(completeDetail.status === 200 && completeDetail.data.employee.version === 2
        && employeeFieldKeys.every(key => completeDetail.data.employee[key] === legacy[0][key]), 'LEGACY_COMPLETION_FIELD_MISMATCH');
      const changed = await send(1, 'changeStatus', { operationId: randomUUID(), employeeId: legacy[1].id, expectedVersion: 1, employmentStatus: 'inactive' }, true);
      assert(changed.status === 200, 'LEGACY_STATUS_FAILED'); minimal(changed.data);
      const statusDetail = await send<{ employee: Employee }>(1, 'detail', { employeeId: legacy[1].id });
      assert(changed.data.changed && changed.data.version === 2 && statusDetail.status === 200
        && statusDetail.data.employee.version === 2 && statusDetail.data.employee.employmentStatus === 'inactive'
        && employeeFieldKeys.filter(key => key !== 'employmentStatus').every(key => statusDetail.data.employee[key] === before[1].data.employee[key]),
      'LEGACY_STATUS_ERASED_FIELDS');
      return { syntheticLegacyRecords: legacy.length, nullBusinessFieldsPreserved: nullableKeys.length,
        incompleteUpdateStatus: incomplete.status, completionVersion: 2, independentStatusVersion: 2, fabricatedValues: 0 };
    });
    await check('bilingual_references_required_for_writes_and_english_search', async () => {
      const branchEnglish = (await rows(sql`SELECT name_en FROM branches WHERE id=${branchIds[0]}`))[0]?.name_en;
      const departmentEnglish = (await rows(sql`SELECT name_en FROM departments WHERE id=${departmentIds[0]}`))[0]?.name_en;
      assert(typeof branchEnglish === 'string' && branchEnglish.length > 0
        && typeof departmentEnglish === 'string' && departmentEnglish.length > 0, 'BILINGUAL_FIXTURE_MISSING');
      const target = fixture[2], initialRows = await count(sql`SELECT COUNT(*) AS n FROM employees`);
      const initialReceipts = await count(sql`SELECT COUNT(*) AS n FROM write_operation_receipts`);
      for (const kind of ['branch', 'department'] as const) {
        try {
          if (kind === 'branch') await connection.db.execute(sql`UPDATE branches SET name_en=NULL WHERE id=${branchIds[0]}`);
          else await connection.db.execute(sql`UPDATE departments SET name_en=NULL WHERE id=${departmentIds[0]}`);
          const value = makeFields(`ref-en-${kind}`); protectEmployee(value);
          const read = await send<{ employee: Employee }>(0, 'detail', { employeeId: target.id });
          assert(read.status === 200 && (kind === 'branch' ? read.data.employee.branchNameEn : read.data.employee.departmentNameEn) === null,
            'LEGACY_REFERENCE_READ_BLOCKED_OR_FABRICATED');
          const rejected = [
            await send(0, 'create', { operationId: randomUUID(), employee: value }, true),
            await send(1, 'update', { operationId: randomUUID(), employeeId: target.id, expectedVersion: 1, employee: editable(target) }, true),
          ];
          assert(rejected.every(result => result.status === 400 && result.code === 'EMPLOYEES_REFERENCE_INCOMPLETE'),
            'MISSING_ENGLISH_REFERENCE_WRITE_ACCEPTED');
          assert(await count(sql`SELECT COUNT(*) AS n FROM employees`) === initialRows
            && await count(sql`SELECT COUNT(*) AS n FROM write_operation_receipts`) === initialReceipts,
          'REFERENCE_REJECTION_CHANGED_BUSINESS_OR_RECEIPTS');
        } finally {
          if (kind === 'branch') await connection.db.execute(sql`UPDATE branches SET name_en=${branchEnglish} WHERE id=${branchIds[0]}`);
          else await connection.db.execute(sql`UPDATE departments SET name_en=${departmentEnglish} WHERE id=${departmentIds[0]}`);
        }
      }
      const restored = await send<{ employee: Employee }>(0, 'detail', { employeeId: target.id });
      assert(restored.status === 200 && restored.data.employee.version === 1
        && restored.data.employee.branchNameEn === branchEnglish && restored.data.employee.departmentNameEn === departmentEnglish,
      'BILINGUAL_REFERENCES_NOT_RESTORED');
      const english = await allPages({ q: `English%_! ${runId}` });
      assert(sameIds(english, [fixture[3]]), 'ENGLISH_LITERAL_LIKE_ESCAPE_FAILED');
      const englishCase = await allPages({ q: `english%_! ${runId}` });
      assert(englishCase.length === 0, 'ENGLISH_CASE_SENSITIVITY_CHANGED');
      const arabicField = await allPages({ q: `Literal%_! ${runId}` });
      assert(sameIds(arabicField, [fixture[3]]), 'ARABIC_NAME_SEARCH_REGRESSION');
      return { missingEnglishReferencesCheckedSeparately: 2, rejectedCreates: 2, rejectedUpdates: 2,
        failedRequestsBusinessChanges: 0, failedRequestsReceipts: 0, originalEnglishNamesRestored: true,
        englishLiteralMatches: english.length, arabicFieldLiteralMatches: arabicField.length, caseSensitivityPreserved: true };
    });
    await check('null_biometric_zeros_and_cross_role_unique_races', async () => {
      const nullable = await Promise.all([0, 1].map(actor => {
        const employee = makeFields(`nullable-${actor}`, actor); protectEmployee(employee);
        return send(actor, 'create', { operationId: randomUUID(), employee }, true);
      }));
      assert(nullable.every(result => result.status === 200), 'NULL_BIOMETRIC_DUPLICATED');
      const number = `000${prefix}Case`, biometric = `000${prefix}Bio`;
      const a = { ...makeFields('duplicate-A'), employeeNumber: number, biometricNumber: biometric }; protectEmployee(a);
      const created = await send(0, 'create', { operationId: randomUUID(), employee: a }, true); assert(created.status === 200, 'ZERO_CREATE_FAILED');
      const detail = await send<{ employee: Employee }>(0, 'detail', { employeeId: created.data.employeeId });
      assert(detail.data.employee.employeeNumber === number && detail.data.employee.biometricNumber === biometric, 'LEADING_ZEROS_LOST');
      const duplicateNumber = { ...makeFields('duplicate-B', 1), employeeNumber: ` ${number.toLowerCase()} ` }; protectEmployee(duplicateNumber);
      const duplicateBio = { ...makeFields('duplicate-C', 1), biometricNumber: ` ${biometric.toLowerCase()} ` }; protectEmployee(duplicateBio);
      const duplicateResults = await Promise.all([
        send(1, 'create', { operationId: randomUUID(), employee: duplicateNumber }, true),
        send(1, 'create', { operationId: randomUUID(), employee: duplicateBio }, true),
      ]);
      assert(duplicateResults[0].status === 409 && duplicateResults[0].code === 'EMPLOYEES_DUPLICATE_NUMBER', 'NUMBER_UNIQUENESS_FAILED');
      assert(duplicateResults[1].status === 409 && duplicateResults[1].code === 'EMPLOYEES_DUPLICATE_BIOMETRIC', 'BIOMETRIC_UNIQUENESS_FAILED');
      for (const kind of ['number', 'biometric'] as const) {
        const shared = `${prefix}race-${kind}`;
        const results = await Promise.all([0, 1].map(actor => {
          const value = makeFields(`race-${kind}-${actor}`, actor);
          if (kind === 'number') value.employeeNumber = shared; else value.biometricNumber = shared;
          protectEmployee(value); return send(actor, 'create', { operationId: randomUUID(), employee: value }, true);
        }));
        assert(results.filter(value => value.status === 200).length === 1
          && results.filter(value => value.status === 409 && value.code === (kind === 'number' ? 'EMPLOYEES_DUPLICATE_NUMBER' : 'EMPLOYEES_DUPLICATE_BIOMETRIC')).length === 1, 'CROSS_ROLE_UNIQUE_RACE_FAILED');
      }
      return { nullBiometricCreates: 2, duplicateStatuses: duplicateResults.map(result => result.status), crossRoleUniqueRaces: 2, zerosPreserved: true };
    });
    await check('department_status_input_and_action_permissions', async () => {
      const wrong = { ...makeFields('wrong-department'), departmentId: departmentIds[1] }; protectEmployee(wrong);
      const badDepartment = await send(0, 'create', { operationId: randomUUID(), employee: wrong }, true);
      assert(badDepartment.status === 404 && badDepartment.code === 'EMPLOYEES_DEPARTMENT_NOT_FOUND', 'CROSS_BRANCH_DEPARTMENT_ACCEPTED');
      const generalStatus = await send(0, 'update', { operationId: randomUUID(), employeeId: fixture[1].id, expectedVersion: 1,
        employee: { ...editable(fixture[1]), employmentStatus: 'inactive' } }, true);
      assert(generalStatus.status === 400 && generalStatus.code === 'EMPLOYEES_INVALID_INPUT', 'GENERAL_UPDATE_STATUS_ACCEPTED');
      await override(8, ['employees.create', 'employees.update', 'employees.change_status'], true);
      try {
        const value = makeFields('forbidden'); protectEmployee(value);
        const results = await Promise.all([
          send(8, 'create', { operationId: randomUUID(), employee: value }, true),
          send(8, 'update', { operationId: randomUUID(), employeeId: fixture[1].id, expectedVersion: 1, employee: editable(fixture[1]) }, true),
          send(8, 'changeStatus', { operationId: randomUUID(), employeeId: fixture[1].id, expectedVersion: 1, employmentStatus: 'inactive' }, true),
        ]);
        assert(results.every(result => result.status === 403 && result.code === 'AUTH_FORBIDDEN'), 'MUTATION_PERMISSION_BYPASS');
      } finally { await override(8, ['employees.create', 'employees.update', 'employees.change_status'], false); }
      return { wrongDepartmentStatus: badDepartment.status, generalStatusUpdate: generalStatus.status, deniedActions: 3 };
    });
    await check('cross_role_cas_no_change_and_status_transition', async () => {
      const row = fixture[1];
      const results = await Promise.all([0, 1].map(actor => send(actor, 'update', { operationId: randomUUID(), employeeId: row.id,
        expectedVersion: 1, employee: { ...editable(row), jobTitle: `Synthetic winner ${actor}` } }, true)));
      assert(results.filter(value => value.status === 200).length === 1 && results.filter(value => value.status === 409 && value.code === 'EMPLOYEES_CONFLICT').length === 1, 'CAS_ONE_WINNER_FAILED');
      const current = await send<{ employee: Employee }>(0, 'detail', { employeeId: row.id });
      assert(current.data.employee.version === 2, 'CAS_VERSION_FAILED');
      const operationId = randomUUID();
      const noChange = await send(1, 'update', { operationId, employeeId: row.id, expectedVersion: 2, employee: editable(current.data.employee) }, true);
      minimal(noChange.data); assert(noChange.status === 200 && !noChange.data.changed && noChange.data.version === 2, 'NO_CHANGE_VERSION_FAILED');
      assert(await originalEvents(operationId, 'employees.update.no_change') === 1, 'NO_CHANGE_AUDIT_MISSING');
      const statusOperation = randomUUID(), statusBody = { operationId: statusOperation, employeeId: row.id, expectedVersion: 2, employmentStatus: 'inactive' };
      const changed = await send(0, 'changeStatus', statusBody, true), replay = await send(0, 'changeStatus', statusBody, true);
      assert(changed.status === 200 && replay.status === 200 && changed.data.version === 3 && replay.data.version === 3, 'STATUS_REPLAY_FAILED');
      const statusNoChangeId = randomUUID();
      const statusNoChange = await send(1, 'changeStatus', { ...statusBody, operationId: statusNoChangeId, expectedVersion: 3 }, true);
      assert(statusNoChange.status === 200 && !statusNoChange.data.changed && statusNoChange.data.version === 3, 'STATUS_NO_CHANGE_FAILED');
      assert(await originalEvents(statusOperation, 'employees.change_status') === 1 && await originalEvents(statusOperation, 'employees.change_status.replay') === 1
        && await originalEvents(statusNoChangeId, 'employees.change_status.no_change') === 1, 'DUPLICATE_OR_MISSING_STATUS_EVENTS');
      return { winners: 1, conflicts: 1, noChangeVersion: 2, statusVersion: 3, originalStatusTransitions: 1, replayEvents: 1 };
    });
    await check('ten_same_operation_calls_one_business_write', async () => {
      const operationId = randomUUID(), value = makeFields('same-operation'); protectEmployee(value);
      const results = await Promise.all(Array.from({ length: 10 }, () => send(0, 'create', { operationId, employee: value }, true)));
      assert(results.every(result => result.status === 200), 'SAME_OPERATION_HTTP_FAILED');
      results.forEach(result => minimal(result.data));
      assert(new Set(results.map(result => result.data.employeeId)).size === 1, 'SAME_OPERATION_MULTIPLE_IDS');
      const receipts = await count(sql`SELECT COUNT(*) AS n FROM write_operation_receipts WHERE operation_id=${operationId} AND response_json IS NOT NULL`);
      const businessRows = await count(sql`SELECT COUNT(*) AS n FROM employees WHERE employee_number=${value.employeeNumber}`);
      const originalAudit = await originalEvents(operationId, 'employees.create'), replayAudit = await originalEvents(operationId, 'employees.create.replay');
      assert(receipts === 1 && businessRows === 1 && originalAudit === 1 && replayAudit === 9, 'SAME_OPERATION_NOT_EXACTLY_ONCE');
      const conflict = await send(0, 'create', { operationId, employee: { ...value, jobTitle: 'Changed synthetic input' } }, true);
      assert(conflict.status === 409 && conflict.code === 'EMPLOYEES_OPERATION_CONFLICT', 'CHANGED_INPUT_SAME_KEY_ACCEPTED');
      return { callers: 10, receipts, businessRows, originalAudit, replayAudit, changedInputStatus: conflict.status, latency: latency(results.map(value => value.elapsedMs)) };
    });
    await check('write_only_actor_minimal_result_and_current_replay_permission', async () => {
      await override(9, ['employees.read'], true);
      try {
        const operationId = randomUUID(), value = makeFields('write-only'); protectEmployee(value);
        const created = await send(9, 'create', { operationId, employee: value }, true); assert(created.status === 200, 'WRITE_ONLY_CREATE_FAILED'); minimal(created.data);
        const detail = await send(9, 'detail', { employeeId: created.data.employeeId });
        assert(detail.status === 403 && detail.code === 'AUTH_FORBIDDEN', 'WRITE_IMPLIES_READ');
        await override(9, ['employees.create'], true);
        try {
          const replay = await send(9, 'create', { operationId, employee: value }, true);
          assert(replay.status === 403 && replay.code === 'AUTH_FORBIDDEN', 'REPLAY_STALE_PERMISSION_BYPASS');
        } finally { await override(9, ['employees.create'], false); }
        return { createStatus: created.status, detailStatus: detail.status, revokedReplayStatus: 403, minimalResult: true };
      } finally { await override(9, ['employees.read'], false); }
    });
    await check('real_transaction_outbox_and_receipt_failure_rollback_retry', async () => {
      const outcomes: { stage: string; failedStatus: number; retryStatus: number }[] = [];
      for (const method of ['appendAudit', 'completeWriteOperation'] as const) {
        const operationId = randomUUID(), value = makeFields(method === 'appendAudit' ? 'rollback-audit' : 'rollback-receipt'); protectEmployee(value);
        injection = { operationId, method };
        const failed = await send(0, 'create', { operationId, employee: value }, true); injection = undefined;
        assert(failed.status === 503 && failed.code === 'EMPLOYEES_UNAVAILABLE', 'INJECTED_FAILURE_NOT_SAFE');
        assert(await count(sql`SELECT COUNT(*) AS n FROM employees WHERE employee_number=${value.employeeNumber}`) === 0
          && await count(sql`SELECT COUNT(*) AS n FROM write_operation_receipts WHERE operation_id=${operationId}`) === 0
          && await originalEvents(operationId, 'employees.create') === 0, 'INJECTED_FAILURE_PARTIAL_COMMIT');
        const retried = await send(0, 'create', { operationId, employee: value }, true);
        assert(retried.status === 200 && await originalEvents(operationId, 'employees.create') === 1, 'ROLLBACK_RETRY_FAILED');
        outcomes.push({ stage: method, failedStatus: failed.status, retryStatus: retried.status });
      }
      return { outcomes, partialCommits: 0 };
    });
    await check('committed_lost_http_response_explicit_retry_once', async () => {
      const operationId = randomUUID(), value = makeFields('lost-response'); protectEmployee(value);
      const body = JSON.stringify({ schemaVersion: employeeFieldSchemaVersion, operationId, employee: value });
      const lostStatus = await new Promise<number>((resolveRequest, reject) => {
        let settled = false;
        const settle = (value: number) => { if (!settled) { settled = true; resolveRequest(value); } };
        const request = httpRequest(`${origin}/api/trpc/employees.create`, { method: 'POST', agent: false, headers: {
          cookie: snapshots[0].cookie, origin: configuredOrigin, 'x-madar-csrf': snapshots[0].csrf,
          'content-type': 'application/json', 'content-length': Buffer.byteLength(body), 'x-fixture-drop-response': runId,
        } }, response => { response.resume(); response.once('end', () => settle(response.statusCode ?? 0)); });
        request.once('error', () => settle(0));
        request.setTimeout(15_000, () => { httpOutcomeUncertain = true; request.destroy(); reject(new VerificationFailure('LOST_RESPONSE_TIMEOUT_UNCERTAIN')); });
        request.end(body);
      });
      await Promise.allSettled([...pendingTransactions]);
      if (droppedResponses !== 1) httpOutcomeUncertain = true;
      assert(lostStatus === 0 && droppedResponses === 1, 'COMMITTED_RESPONSE_DROP_NOT_CONFIRMED');
      const retry = await send(0, 'create', { operationId, employee: value }, true);
      assert(retry.status === 200 && await count(sql`SELECT COUNT(*) AS n FROM employees WHERE employee_number=${value.employeeNumber}`) === 1
        && await count(sql`SELECT COUNT(*) AS n FROM write_operation_receipts WHERE operation_id=${operationId}`) === 1
        && await originalEvents(operationId, 'employees.create') === 1, 'LOST_RESPONSE_RETRY_DUPLICATED');
      return { droppedAfterCommitted200: droppedResponses, retryStatus: retry.status, businessRows: 1, receipts: 1, originalAudit: 1 };
    });
    await check('one_pool_ten_distinct_users_read_and_create', async () => {
      const before = connection.diagnostics(), phases: Record<string, unknown> = {};
      for (const kind of ['read', 'create'] as const) {
        const results = await Promise.all(actors.map(actor => {
          if (kind === 'read') return send(actor.index, 'list', { branchId: branchIds[actor.index % 2] });
          const employee = makeFields(`load-${actor.index}`, actor.index % 2); protectEmployee(employee);
          return send(actor.index, 'create', { operationId: randomUUID(), employee }, true);
        }));
        assert(results.every(result => result.status === 200 && result.elapsedMs < 15_000), 'TEN_USER_LOAD_FAILED_OR_OVER_15S');
        if (kind === 'create') results.forEach(result => minimal(result.data));
        phases[kind] = { callers: 10, successful: results.length, latency: latency(results.map(result => result.elapsedMs)) };
      }
      return { ...phases, before, after: connection.diagnostics(), applicationPools: 1 };
    });
    await check('actual_list_query_explain', async () => {
      const plans: Record<string, unknown>[] = [];
      for (const [label, filters] of [
        ['all', {}], ['branch', { branchId: branchIds[0] }],
        ['branch_department_status', { branchId: branchIds[0], departmentId: departmentIds[0], employmentStatus: 'active' }],
        ['number_prefix', { q: `${prefix}000` }],
        ['arabic_name_literal', { q: `Literal%_! ${runId}` }],
        ['english_name_literal', { q: `English%_! ${runId}` }],
      ] as const) {
        const query = buildEmployeeListQuery(connection.db, filters, 26).toSQL();
        // mysql2 substitutes parameters in memory; neither SQL nor values enter the artifact.
        const parameters = query.params.map(value => {
          assert(typeof value === 'string' || typeof value === 'number', 'EXPLAIN_PARAMETER_TYPE'); return value;
        });
        const start = performance.now(), plan = await rows(sql.raw('EXPLAIN ' + format(query.sql, parameters)));
        assert(plan.length > 0, 'EXPLAIN_EMPTY');
        const planText = JSON.stringify(plan);
        const knownIndexes = ['PRIMARY', 'uq_employees_employee_number', 'ix_employees_branch_number', 'ix_employees_branch_department_number'];
        plans.push({ query: label, elapsedMs: rounded(performance.now() - start),
          indexesMentioned: knownIndexes.filter(index => planText.includes(index)), pseudoStatistics: /stats:pseudo/i.test(planText),
          rows: plan.map(row => ({ operator: String(row.id ?? '').replace(/[^A-Za-z0-9_]/g, ''),
            estimatedRows: Number(row.estRows ?? 0), task: String(row.task ?? '').replace(/[^A-Za-z0-9_\[\]]/g, '') })) });
      }
      return { exactProductionQueryHelper: true, plans, statisticsChanged: false };
    });
    await check('audit_outbox_and_receipts_no_employee_private_values', async () => {
      const audit = await rows(sql`SELECT action, module, before_values, after_values, metadata FROM audit_outbox WHERE actor_user_id IN (${idsSql(actorIds)})`);
      const receipts = await rows(sql`SELECT response_json FROM write_operation_receipts WHERE actor_user_id IN (${idsSql(actorIds)})`);
      assert(audit.length > 0 && receipts.length > 0, 'AUDIT_OR_RECEIPTS_EMPTY');
      assert(!hasSecret(JSON.stringify(audit)) && !hasSecret(JSON.stringify(receipts)), 'EMPLOYEE_PRIVATE_VALUE_PERSISTED_IN_AUDIT_OR_RECEIPT');
      for (const row of receipts) minimal(typeof row.response_json === 'string' ? JSON.parse(row.response_json) : row.response_json);
      const safeKeys = ['branchId', 'departmentId', 'employmentStatus', 'version'];
      for (const row of audit.filter(row => row.module === 'employees')) {
        for (const key of ['before_values', 'after_values']) {
          const value = typeof row[key] === 'string' ? JSON.parse(row[key]) : row[key];
          assert(value == null || Object.keys(value).every(key => safeKeys.includes(key)), 'EMPLOYEE_AUDIT_VALUE_KEYS');
        }
      }
      const incomplete = await count(sql`SELECT COUNT(*) AS n FROM write_operation_receipts WHERE actor_user_id IN (${idsSql(actorIds)}) AND response_json IS NULL`);
      assert(incomplete === 0, 'INCOMPLETE_RECEIPT');
      return { events: audit.length, receipts: receipts.length, incomplete, privateValuesFound: 0, receiptKeysMinimal: true };
    });
    report.finalDiagnosticsBeforeCleanup = connection.diagnostics();
  } catch (error) { report.fatal = safeFailure(error); }
  finally {
    if (listener?.listening) { const stopped = once(listener, 'close'); listener.close(); listener.closeIdleConnections(); await stopped; }
    while (pendingTransactions.size) await Promise.allSettled([...pendingTransactions]);
    if (fixtureCommitConfirmed && !httpOutcomeUncertain) {
      try {
        await connection.transaction(async tx => {
          if (eventIds.size) {
            await tx.execute(sql`DELETE FROM audit_events WHERE event_id IN (${idsSql(eventIds)})`);
            await tx.execute(sql`DELETE FROM audit_outbox WHERE event_id IN (${idsSql(eventIds)})`);
          }
          await tx.execute(sql`DELETE FROM write_operation_receipts WHERE actor_user_id IN (${idsSql(actorIds)})`);
          await tx.execute(sql`DELETE FROM employees WHERE id IN (${idsSql(employeeIds)})`);
          await tx.execute(sql`DELETE FROM sessions WHERE id IN (${idsSql(sessionIds)})`);
          if (throttleKeys.size) await tx.execute(sql`DELETE FROM auth_throttles WHERE counter_key IN (${sql.join([...throttleKeys].map(key => sql`${Buffer.from(key, 'hex')}`), sql`, `)})`);
          await tx.execute(sql`DELETE FROM user_permission_overrides WHERE user_id IN (${idsSql(actorIds)})`);
          await tx.execute(sql`DELETE FROM departments WHERE id IN (${idsSql(departmentIds)})`);
          await tx.execute(sql`DELETE FROM branches WHERE id IN (${idsSql(branchIds)})`);
          await tx.execute(sql`DELETE FROM users WHERE id IN (${idsSql(actorIds)})`);
          await tx.execute(sql`DELETE FROM role_permissions WHERE role_id IN (${idsSql([adminRole, hrRole])})`);
          await tx.execute(sql`DELETE FROM roles WHERE id IN (${idsSql([adminRole, hrRole])})`);
          await tx.execute(sql`DELETE FROM permissions WHERE code IN (${idsSql(permissionCodes)})`);
        });
        const finalInventory = await inventory();
        report.cleanup = { ...finalInventory, passed: Object.values(finalInventory.counts).every(value => value === 0) };
      } catch (error) { report.cleanup = { passed: false, failure: safeFailure(error) }; }
    } else report.cleanup = { performed: false, fixtureCommitConfirmed, httpOutcomeUncertain,
      note: 'Cleanup is withheld without confirmed fixture ownership or after an uncertain HTTP outcome. Inspect this run before manual cleanup.' };
    await connection.close(); report.connectionClosed = true;
  }
}

try { await main(); } catch (error) { report.fatal = safeFailure(error); }
report.finishedAt = new Date().toISOString();
report.status = !report.fatal && cases.length === 15 && cases.every(value => value.passed)
  && (report.cleanup as { passed?: boolean } | undefined)?.passed === true && report.connectionClosed === true ? 'passed' : 'failed';
const serialized = JSON.stringify(report, null, 2) + '\n';
assert(!hasSecret(serialized), 'REPORT_PRIVATE_VALUE');
await writeFile(outputPath, serialized, { encoding: 'utf8', mode: 0o600 });
console.info(JSON.stringify({ status: report.status, cases: cases.length, passed: cases.filter(value => value.passed).length,
  cleanupPassed: (report.cleanup as { passed?: boolean } | undefined)?.passed === true }));
if (report.status !== 'passed') process.exitCode = 1;
