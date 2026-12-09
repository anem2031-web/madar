/** Explicit worker-cost verification on empty madartest only. --migrate permits migration0006 only. Never startup. */
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { sql } from 'drizzle-orm';
import { emptyLeavePolicy } from '../shared/leave-center/contracts.ts';
import { openDatabase } from '../server/core/database/connection.ts';
import { sqlUtc } from '../server/modules/auth/repository.ts';
import { createAuthService } from '../server/modules/auth/service.ts';
import { createEmployeesStore } from '../server/modules/employees/repository.ts';
import { employeeFields } from '../server/modules/employees/tests/fields.ts';
import { employeeFieldKeys, employeeFieldSchemaVersion } from '../shared/employees/fields.ts';
import { calculateEmployeeDailyOperatingCost, workerOperatingCostFields } from '../shared/employees/operating-costs.ts';
import { calculateLeaveWorkerDailyCost } from '../shared/leave-center/worker-costs.ts';
import { createEmployeesService } from '../server/modules/employees/service.ts';
import type { EmployeesStore, EmployeesTransaction } from '../server/modules/employees/store.ts';
import { classifyTechnicalFailure } from '../server/core/errors/technical-log.ts';

type Column = { name: string; type: string; notNull: boolean; default?: unknown; generated?: { as: string; type: string } };
type Snapshot = { tables: Record<string, { columns: Record<string, Column>;
  indexes: Record<string, { name: string; columns: string[]; isUnique: boolean }>;
  compositePrimaryKeys: Record<string, { columns: string[] }>;
  foreignKeys: Record<string, { name: string; tableTo: string; columnsFrom: string[]; columnsTo: string[]; onDelete: string; onUpdate: string }> }> };
type Row = Record<string, unknown>;
type LedgerEntry = { hash: string; created_at: number };
class VerificationFailure extends Error {
  readonly code: string;
  constructor(code: string) { super(code); this.code = code; }
}
function check(value: unknown, code: string): asserts value { if (!value) throw new VerificationFailure(code); }
const safeFailure = (error: unknown) => error instanceof VerificationFailure ? error.code : 'WORKER_COST_TEST_FAILED';
function safeDriverCode(error: unknown): string | null {
  let item: unknown = error;
  for (let depth = 0; depth < 5 && item && typeof item === 'object'; depth++) {
    const descriptor = Object.getOwnPropertyDescriptor(item, 'code');
    const code = descriptor && Object.hasOwn(descriptor, 'value') ? descriptor.value : null;
    if (typeof code === 'string' && /^[A-Z][A-Z0-9_]{1,79}$/.test(code)) return code;
    const cause = Object.getOwnPropertyDescriptor(item, 'cause');
    item = cause && Object.hasOwn(cause, 'value') ? cause.value : null;
  }
  return null;
}
const migrationHash = 'b9b9595deeaf6f7a6ba8fd524b8032660ebd98b3b849319679ca218b868e26e5';
const migrationWhen = 1796820080623;
const report: Record<string, unknown> = { database: 'madartest', productionTouched: false, globalSettingsChanged: false,
  startedAt: new Date().toISOString(), appliedStatements: 0, migrationHash, migrationWhen };
const cases: { name: string; passed: boolean; elapsedMs: number }[] = [];
const elapsed = (start: number) => +(performance.now() - start).toFixed(3);
const normalizeType = (value: string) => value.toLowerCase().replace(/ character set .*/, '').replace(/^boolean$/, 'tinyint(1)')
  .replace(/\b(int|tinyint|bigint|smallint)\(\d+\)/g, '$1');
const normalizeExpression = (value: unknown) => String(value ?? '').toLowerCase().replace(/[\s`]/g, '');
const normalizeDefault = (value: unknown) => String(value).replace(/^'(.*)'$/s, '$1');

async function main() {
  let configuration = process.env.MADAR_TEST_DATABASE_URL;
  if (!configuration) {
    check(process.env.DATABASE_URL, 'MISSING_TEST_CONNECTION');
    const sourceUrl = new URL(process.env.DATABASE_URL);
    check(sourceUrl.protocol === 'mysql:' && sourceUrl.pathname === '/madar' && !sourceUrl.search && !sourceUrl.hash, 'TEST_URL_DERIVATION_GUARD');
    sourceUrl.pathname = '/madartest';
    configuration = sourceUrl.toString();
    report.testUrlDerivedBeforeConnection = true;
  }
  const url = new URL(configuration);
  check(url.protocol === 'mysql:' && url.pathname === '/madartest' && !url.search && !url.hash, 'TEST_DATABASE_ONLY');
  check(process.argv.slice(2).every(value => value === '--migrate') && process.argv.slice(2).length <= 1, 'UNEXPECTED_ARGUMENT');
  const migrate = process.argv.includes('--migrate');
  const base = JSON.parse(await readFile(new URL('../database/migrations/meta/0005_snapshot.json', import.meta.url), 'utf8')) as Snapshot;
  const target = JSON.parse(await readFile(new URL('../database/migrations/meta/0006_snapshot.json', import.meta.url), 'utf8')) as Snapshot;
  check(Object.keys(base.tables).length === 18 && Object.keys(target.tables).length === 18
    && Object.keys(base.tables.employees.columns).length === 48 && Object.keys(target.tables.employees.columns).length === 53, 'UNEXPECTED_SNAPSHOTS');
  const source = await readFile(new URL('../database/migrations/0006_employee_operating_costs.sql', import.meta.url));
  check(createHash('sha256').update(source).digest('hex') === migrationHash, 'MIGRATION_SOURCE_CHANGED');
  const statements = source.toString('utf8').split('--> statement-breakpoint').map(value => value.trim()).filter(Boolean);
  const addedColumns = ['medical_insurance_annual_cost', 'end_of_service_annual_cost', 'residency_annual_cost', 'housing_daily_cost', 'social_insurance_daily_cost'];
  check(statements.length === 5 && statements.every((value, i) => value === 'ALTER TABLE `employees` ADD `' + addedColumns[i] + '` decimal(12,2);')
    && !/\bCHECK\s*\(|\bGLOBAL\b|(?:^|;)\s*(?:SET|USE|DROP|TRUNCATE)\b/im.test(source.toString('utf8')), 'UNEXPECTED_MIGRATION_SOURCE');
  const journal = JSON.parse(await readFile(new URL('../database/migrations/meta/_journal.json', import.meta.url), 'utf8')).entries as { tag: string; when: number }[];
  check(journal.length === 7 && journal[6].tag === '0006_employee_operating_costs' && journal[6].when === migrationWhen, 'UNEXPECTED_JOURNAL');
  const expectedLedger = await Promise.all(journal.map(async entry => ({ hash: createHash('sha256')
    .update(await readFile(new URL(`../database/migrations/${entry.tag}.sql`, import.meta.url))).digest('hex'), created_at: entry.when })));
  check(expectedLedger[6].hash === migrationHash, 'JOURNAL_HASH_MISMATCH');
  const connection = openDatabase(configuration, process.env.MADAR_TEST_DATABASE_TLS_CA_PEM);
  const rows = async (query: Parameters<typeof connection.db.execute>[0]) => (await connection.db.execute(query))[0] as unknown as Row[];
  const count = async (query: Parameters<typeof connection.db.execute>[0]) => Number((await rows(query))[0]?.n);
  const ledger = async (): Promise<LedgerEntry[]> => (await rows(sql`SELECT hash,created_at FROM madartest.__drizzle_migrations ORDER BY created_at,id`))
    .map(row => ({ hash: String(row.hash), created_at: Number(row.created_at) }));
  const tableNames = async () => (await rows(sql`SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA='madartest' AND TABLE_TYPE='BASE TABLE'`))
    .map(row => String(row.name)).sort();
  const sameLedger = (actual: LedgerEntry[], expected: LedgerEntry[]) => JSON.stringify(actual) === JSON.stringify(expected);
  async function emptyCounts(snapshot: Snapshot) {
    const counts: Record<string, number> = {};
    for (const name of Object.keys(snapshot.tables)) {
      check(/^[a-z][a-z0-9_]*$/.test(name), 'UNEXPECTED_SNAPSHOT_IDENTIFIER');
      counts[name] = await count(sql.raw(`SELECT COUNT(*) AS n FROM \`madartest\`.\`${name}\``));
    }
    return counts;
  }
  async function matchSchema(snapshot: Snapshot, tableCount: number, indexCount: number, foreignKeyCount: number) {
    const names = await tableNames();
    check(names.length === tableCount + 1 && JSON.stringify(names) === JSON.stringify([...Object.keys(snapshot.tables), '__drizzle_migrations'].sort()), 'TABLE_SET_MISMATCH');
    const columns = await rows(sql`SELECT TABLE_NAME AS t,COLUMN_NAME AS c,COLUMN_TYPE AS type,IS_NULLABLE AS nullable,
      COLLATION_NAME AS collation_name,COLUMN_DEFAULT AS default_value,GENERATION_EXPRESSION AS generated_expression,EXTRA AS extra
      FROM information_schema.COLUMNS WHERE TABLE_SCHEMA='madartest' AND TABLE_NAME<>'__drizzle_migrations'`);
    const indexRows = await rows(sql`SELECT TABLE_NAME AS t,INDEX_NAME AS name,COLUMN_NAME AS c,SEQ_IN_INDEX AS seq,
      NON_UNIQUE AS non_unique,INDEX_TYPE AS kind,SUB_PART AS sub_part,IS_VISIBLE AS visible
      FROM information_schema.STATISTICS WHERE TABLE_SCHEMA='madartest' AND TABLE_NAME<>'__drizzle_migrations' ORDER BY TABLE_NAME,INDEX_NAME,SEQ_IN_INDEX`);
    const foreignRows = await rows(sql`SELECT k.TABLE_NAME AS t,k.CONSTRAINT_NAME AS name,k.COLUMN_NAME AS c,k.ORDINAL_POSITION AS seq,
      k.REFERENCED_TABLE_SCHEMA AS target_schema,k.REFERENCED_TABLE_NAME AS target_table,k.REFERENCED_COLUMN_NAME AS target_column,
      r.UPDATE_RULE AS on_update,r.DELETE_RULE AS on_delete FROM information_schema.KEY_COLUMN_USAGE k
      JOIN information_schema.REFERENTIAL_CONSTRAINTS r ON r.CONSTRAINT_SCHEMA=k.CONSTRAINT_SCHEMA AND r.CONSTRAINT_NAME=k.CONSTRAINT_NAME AND r.TABLE_NAME=k.TABLE_NAME
      WHERE k.CONSTRAINT_SCHEMA='madartest' AND k.REFERENCED_TABLE_NAME IS NOT NULL ORDER BY k.TABLE_NAME,k.CONSTRAINT_NAME,k.ORDINAL_POSITION`);
    const indexKeys = new Set(indexRows.map(row => `${row.t}:${row.name}`));
    const foreignKeys = new Set(foreignRows.map(row => `${row.t}:${row.name}`));
    check(indexKeys.size === indexCount && foreignKeys.size === foreignKeyCount, 'KEY_INVENTORY_MISMATCH');
    for (const [name, table] of Object.entries(snapshot.tables)) {
      const actualColumns = columns.filter(row => row.t === name);
      check(actualColumns.length === Object.keys(table.columns).length, 'COLUMN_COUNT_MISMATCH');
      for (const column of Object.values(table.columns)) {
        const actual = actualColumns.find(row => row.c === column.name);
        check(actual && normalizeType(String(actual.type)) === normalizeType(column.type) && (actual.nullable === 'NO') === column.notNull, 'COLUMN_DEFINITION_MISMATCH');
        const collation = / collate (\w+)/i.exec(column.type)?.[1];
        if (collation) check(actual.collation_name === collation, 'COLLATION_MISMATCH');
        if (column.default !== undefined) check(normalizeDefault(actual.default_value) === normalizeDefault(column.default), 'COLUMN_DEFAULT_MISMATCH');
        if (column.generated) check(normalizeExpression(actual.generated_expression) === normalizeExpression(column.generated.as)
          && String(actual.extra).toLowerCase().includes(column.generated.type), 'GENERATED_COLUMN_MISMATCH');
      }
      const expectedIndexes = Object.values(table.indexes).map(index => ({ name: index.name, columns: index.columns, unique: index.isUnique }));
      const primary = Object.values(table.compositePrimaryKeys)[0];
      if (primary) expectedIndexes.push({ name: 'PRIMARY', columns: primary.columns, unique: true });
      check(new Set(indexRows.filter(row => row.t === name).map(row => row.name)).size === expectedIndexes.length, 'TABLE_INDEX_COUNT_MISMATCH');
      for (const index of expectedIndexes) {
        const actual = indexRows.filter(row => row.t === name && row.name === index.name);
        check(actual.length === index.columns.length && actual.every((row, position) => row.c === index.columns[position]
          && Number(row.seq) === position + 1 && Number(row.non_unique) === Number(!index.unique)
          && String(row.kind).toUpperCase() === 'BTREE' && row.sub_part === null && String(row.visible).toUpperCase() === 'YES'), 'INDEX_DEFINITION_MISMATCH');
      }
      check(new Set(foreignRows.filter(row => row.t === name).map(row => row.name)).size === Object.keys(table.foreignKeys).length, 'TABLE_FOREIGN_KEY_COUNT_MISMATCH');
      for (const key of Object.values(table.foreignKeys)) {
        const actual = foreignRows.filter(row => row.t === name && row.name === key.name);
        check(actual.length === key.columnsFrom.length && actual.every((row, position) => row.c === key.columnsFrom[position]
          && Number(row.seq) === position + 1 && row.target_schema === 'madartest' && row.target_table === key.tableTo
          && row.target_column === key.columnsTo[position] && String(row.on_update).toLowerCase() === key.onUpdate
          && String(row.on_delete).toLowerCase() === key.onDelete), 'FOREIGN_KEY_DEFINITION_MISMATCH');
      }
    }
    return { applicationTables: tableCount, indexesAndKeys: indexCount, foreignKeys: foreignKeyCount, matchedColumns: columns.length };
  }

  const role = randomUUID(), owner = randomUUID(), sessionId = randomUUID(), token = randomBytes(32).toString('base64url');
  const branch = randomUUID(), department = randomUUID(), marker = `WorkerCost-${randomUUID()}`;
  const permissions = ['employees.read', 'employees.create', 'employees.update'];
  let owned = false;
  const run = async (name: string, work: () => Promise<void>) => { const start = performance.now(); await work(); cases.push({ name, passed: true, elapsedMs: elapsed(start) }); };
  async function reject(work: Promise<unknown>, reason: string) {
    try { await work; throw new VerificationFailure('UNEXPECTED_SUCCESS'); }
    catch (error) { check((error as { reason?: string }).reason === reason, 'UNEXPECTED_REJECTION'); }
  }
  try {
    report.phase = 'database-and-tls-guard';
    check((await rows(sql`SELECT DATABASE() AS db`))[0]?.db === 'madartest', 'DATABASE_GUARD');
    check((await rows(sql`SHOW STATUS LIKE 'Ssl_cipher'`)).some(row => typeof row.Value === 'string' && row.Value.length > 0), 'TLS_REQUIRED');
    report.phase = 'schema-preflight';
    const initialLedger = await ledger();
    check(initialLedger.length === 6 || initialLedger.length === 7, 'LEDGER_COUNT');
    const baseline = initialLedger.length === 6, expected = baseline ? base : target;
    check(sameLedger(initialLedger, expectedLedger.slice(0, baseline ? 6 : 7)), 'LEDGER_MISMATCH');
    const preflight = await matchSchema(expected, 18, 48, 17);
    check(preflight.matchedColumns === (baseline ? 193 : 198), 'TOTAL_COLUMN_INVENTORY');
    check(Object.values(await emptyCounts(expected)).every(value => value === 0), 'TEST_DATABASE_NOT_EMPTY');
    report.preflight = { ...preflight, tls: true, empty: true, migrationCount: initialLedger.length, baseline };
    if (baseline) {
      report.phase = 'apply-test-migration';
      check(migrate, 'MIGRATION_FLAG_REQUIRED');
      for (const statement of statements) {
        await connection.db.execute(sql.raw(statement.replace('`employees`', '`madartest`.`employees`')));
        report.appliedStatements = Number(report.appliedStatements) + 1;
      }
      report.schema = await matchSchema(target, 18, 48, 17);
      check((report.schema as { matchedColumns: number }).matchedColumns === 198, 'TARGET_COLUMNS');
      await connection.transaction(async tx => {
        const actual = (await tx.execute(sql`SELECT hash,created_at FROM madartest.__drizzle_migrations ORDER BY created_at,id FOR UPDATE`))[0] as unknown as Row[];
        check(sameLedger(actual.map(row => ({ hash: String(row.hash), created_at: Number(row.created_at) })), expectedLedger.slice(0, 6)), 'LEDGER_CHANGED_DURING_MIGRATION');
        await tx.execute(sql`INSERT INTO madartest.__drizzle_migrations(hash,created_at) VALUES(${migrationHash},${migrationWhen})`);
      });
      report.migrationApplied = true;
    } else report.schema = preflight;
    check(sameLedger(await ledger(), expectedLedger), 'FINAL_LEDGER_MISMATCH');
    check(Object.values(await emptyCounts(target)).every(value => value === 0), 'POST_MIGRATION_NOT_EMPTY');
    report.historicalMigrationsPreserved = true;
    report.phase = 'synthetic-fixture-and-cases';
    const now = new Date(), timestamp = sqlUtc(now);
    await connection.transaction(async tx => {
      await tx.execute(sql`INSERT INTO madartest.roles(id,code,name,version,created_at,updated_at) VALUES(${role},'hr',${marker},1,${timestamp},${timestamp})`);
      for (const permission of permissions) {
        await tx.execute(sql`INSERT INTO madartest.permissions(code) VALUES(${permission})`);
        await tx.execute(sql`INSERT INTO madartest.role_permissions(role_id,permission_code) VALUES(${role},${permission})`);
      }
      await tx.execute(sql`INSERT INTO madartest.users(id,username,password_hash,role_id,account_status,must_change_password,auth_version,created_at,updated_at)
        VALUES(${owner},${marker},'unused-synthetic-no-login',${role},'active',false,1,${timestamp},${timestamp})`);
      await tx.execute(sql`INSERT INTO madartest.sessions(id,token_hash,user_id,stage,auth_version,authenticated_at,absolute_expires_at,created_at,last_activity_at,expires_at,version)
        VALUES(${sessionId},${createHash('sha256').update(token).digest()},${owner},'authenticated',1,${timestamp},${sqlUtc(new Date(now.getTime() + 8 * 3600_000))},${timestamp},${timestamp},${sqlUtc(new Date(now.getTime() + 30 * 60_000))},1)`);
      await tx.execute(sql`INSERT INTO madartest.branches(id,name,name_en,version,created_at,updated_at) VALUES(${branch},'اصطناعي','Synthetic',1,${timestamp},${timestamp})`);
      await tx.execute(sql`INSERT INTO madartest.departments(id,branch_id,name,name_en,version,created_at,updated_at) VALUES(${department},${branch},'اصطناعي','Synthetic',1,${timestamp},${timestamp})`);
    });
    owned = true;
    const store = createEmployeesStore(connection), origin = 'http://localhost:3000';
    const auth = createAuthService(store, { origin, secret: randomBytes(48).toString('hex') }), service = createEmployeesService(store, auth);
    const initial = { token, origin, peer: '127.0.0.1', requestId: randomUUID() };
    const request = { ...initial, csrf: (await auth.session(initial)).view.csrfToken };
    const nextRequest = () => ({ ...request, requestId: randomUUID() });
    const amounts = { medicalInsuranceAnnualCost: '3650.00', endOfServiceAnnualCost: '7300.00', residencyAnnualCost: '365.00',
      housingDailyCost: '12.50', socialInsuranceDailyCost: '7.25' };
    const fields = employeeFields(branch, department, { employeeNumber: marker, fullName: 'PRIVATE WORKER COST SYNTHETIC', ...amounts });
    const creation = { schemaVersion: employeeFieldSchemaVersion, operationId: randomUUID(), employee: fields };
    let savedId = '';
    await run('money_round_trip_and_ten_duplicate_creates', async () => {
      const results = await Promise.all(Array.from({ length: 10 }, () => service.create(nextRequest(), creation)));
      savedId = results[0].employeeId;
      check(results.every(result => result.employeeId === savedId && result.version === 1), 'CREATE_REPLAY_RESULT');
      const saved = (await service.detail(nextRequest(), { employeeId: savedId })).employee;
      check(workerOperatingCostFields.every(field => saved[field] === amounts[field]), 'DECIMAL_ROUND_TRIP');
      check(JSON.stringify(calculateEmployeeDailyOperatingCost(saved)) === JSON.stringify({ status: 'complete', dailyCost: '50.75' }), 'DAILY_COST');
      check(await count(sql`SELECT COUNT(*) AS n FROM madartest.employees WHERE branch_id=${branch}`) === 1, 'ONE_EMPLOYEE');
      check(await count(sql`SELECT COUNT(*) AS n FROM madartest.write_operation_receipts WHERE operation_id=${creation.operationId}`) === 1, 'ONE_RECEIPT');
    });
    await run('nullable_costs_are_unknown_and_zero_is_explicit', async () => {
      const created = await service.create(nextRequest(), { ...creation, operationId: randomUUID(), employee: employeeFields(branch, department,
        { employeeNumber: `${marker}-nullable`, medicalInsuranceAnnualCost: '0.00' }) });
      const saved = (await service.detail(nextRequest(), { employeeId: created.employeeId })).employee;
      check(saved.medicalInsuranceAnnualCost === '0.00' && saved.housingDailyCost === null && saved.socialInsuranceDailyCost === null, 'NULL_AND_ZERO_ROUND_TRIP');
      const result = calculateEmployeeDailyOperatingCost(saved);
      check(result.status === 'incomplete' && result.missingFields.length === 4, 'NO_IMPLICIT_ZERO');
    });
    await run('cost_update_compare_and_swap_replay_and_no_op', async () => {
      const { employmentStatus: _status, ...editable } = fields;
      const updatedFields = { ...editable, housingDailyCost: '13.50' };
      const update = { schemaVersion: employeeFieldSchemaVersion, operationId: randomUUID(), employeeId: savedId, expectedVersion: 1, employee: updatedFields };
      const first = await service.update(nextRequest(), update), replay = await service.update(nextRequest(), update);
      check(first.version === 2 && first.changed && JSON.stringify(first) === JSON.stringify(replay), 'UPDATE_REPLAY');
      await reject(service.update(nextRequest(), { ...update, employee: { ...updatedFields, housingDailyCost: '14.50' } }), 'EMPLOYEES_OPERATION_CONFLICT');
      await reject(service.update(nextRequest(), { ...update, operationId: randomUUID() }), 'EMPLOYEES_CONFLICT');
      const noOp = await service.update(nextRequest(), { ...update, operationId: randomUUID(), expectedVersion: 2 });
      check(!noOp.changed && noOp.version === 2, 'NO_OP_VERSION');
    });
    await run('legacy_draft_opens_with_five_empty_cost_fields_without_rewrite', async () => {
      const draftId = randomUUID(), legacyFields = Object.fromEntries(employeeFieldKeys.filter(key => !workerOperatingCostFields.includes(key as typeof workerOperatingCostFields[number]))
        .map(key => [key, key === 'fullName' ? 'PRIVATE LEGACY DRAFT' : '']));
      check(Object.keys(legacyFields).length === 42, 'LEGACY_DRAFT_FIELD_COUNT');
      await connection.db.execute(sql`INSERT INTO madartest.employee_drafts(id,owner_user_id,step,fields_json,version,created_at,updated_at)
        VALUES(${draftId},${owner},2,${JSON.stringify(legacyFields)},1,${timestamp},${timestamp})`);
      const opened = (await service.openDraft(nextRequest(), { draftId })).draft;
      check(Object.keys(opened.fields).length === 47 && opened.fields.fullName === 'PRIVATE LEGACY DRAFT'
        && workerOperatingCostFields.every(field => opened.fields[field] === ''), 'LEGACY_DRAFT_EXPANSION');
      const stored = (await rows(sql`SELECT fields_json AS fields FROM madartest.employee_drafts WHERE id=${draftId}`))[0].fields;
      const storedFields = typeof stored === 'string' ? JSON.parse(stored) : stored;
      check(Object.keys(storedFields as object).length === 42, 'LEGACY_DRAFT_NOT_REWRITTEN');
      const saved = await service.saveDraft(nextRequest(), { schemaVersion: employeeFieldSchemaVersion, operationId: randomUUID(), draftId,
        expectedVersion: 1, employeeId: null, baseEmployeeVersion: null, step: 2, fields: { ...opened.fields, ...amounts } });
      const restored = (await service.openDraft(nextRequest(), { draftId })).draft;
      check(saved.version === 2 && workerOperatingCostFields.every(field => restored.fields[field] === amounts[field]), 'DRAFT_COST_RESTORATION');
      const policy = { ...emptyLeavePolicy(), payMode: 'deduction' as const, payPercentage: '200', includeWorkerCosts: true, repeatIncludeWorkerCosts: false };
      check(JSON.stringify(calculateLeaveWorkerDailyCost(policy, restored.fields, 'initial')) === JSON.stringify({ status: 'complete', dailyCost: '50.75' }), 'POLICY_INITIAL_COST');
      check(calculateLeaveWorkerDailyCost(policy, restored.fields, 'repeat').status === 'excluded', 'POLICY_REPEAT_INDEPENDENT');
    });
    await run('current_permission_is_checked_before_read_and_receipt_replay', async () => {
      await connection.db.execute(sql`DELETE FROM madartest.role_permissions WHERE role_id=${role} AND permission_code IN ('employees.read','employees.create')`);
      try {
        await reject(service.detail(nextRequest(), { employeeId: savedId }), 'AUTH_FORBIDDEN');
        await reject(service.create(nextRequest(), creation), 'AUTH_FORBIDDEN');
      } finally {
        for (const permission of ['employees.read', 'employees.create']) await connection.db.execute(sql`INSERT INTO madartest.role_permissions(role_id,permission_code) VALUES(${role},${permission})`);
      }
    });
    for (const failure of ['audit', 'receipt'] as const) await run(`${failure}_failure_rolls_back_cost_update_and_receipt`, async () => {
      const before = (await service.detail(nextRequest(), { employeeId: savedId })).employee;
      const { employmentStatus: _status, ...editable } = fields;
      const input = { schemaVersion: employeeFieldSchemaVersion, operationId: randomUUID(), employeeId: savedId,
        expectedVersion: before.version, employee: { ...editable, housingDailyCost: '99.99' } };
      const beforeAudits = await count(sql`SELECT COUNT(*) AS n FROM madartest.audit_outbox WHERE actor_user_id=${owner}`);
      const injected: EmployeesStore = { transaction: <T>(work: (tx: EmployeesTransaction) => Promise<T>) => store.transaction(tx => work({ ...tx,
        appendAudit: async event => { if (failure === 'audit' && event.action === 'employees.update') throw new VerificationFailure('SYNTHETIC_AUDIT_FAILURE'); await tx.appendAudit(event); },
        completeWriteOperation: async (...args) => failure === 'receipt' ? false : tx.completeWriteOperation(...args),
      })) };
      let failed = false;
      try { await createEmployeesService(injected, auth).update(nextRequest(), input); } catch { failed = true; }
      check(failed, 'INJECTION_MUST_FAIL');
      const after = await store.transaction(tx => tx.getEmployee(savedId));
      check(after?.version === before.version && after.housingDailyCost === before.housingDailyCost, 'ROLLBACK_EMPLOYEE');
      check(await count(sql`SELECT COUNT(*) AS n FROM madartest.write_operation_receipts WHERE operation_id=${input.operationId}`) === 0, 'ROLLBACK_RECEIPT');
      check(await count(sql`SELECT COUNT(*) AS n FROM madartest.audit_outbox WHERE actor_user_id=${owner}`) === beforeAudits, 'ROLLBACK_AUDIT');
    });
    await run('audit_and_receipts_do_not_copy_employee_financial_or_personal_values', async () => {
      const audits = await rows(sql`SELECT before_values,after_values,metadata FROM madartest.audit_outbox WHERE actor_user_id=${owner}`);
      const receipts = await rows(sql`SELECT response_json FROM madartest.write_operation_receipts WHERE actor_user_id=${owner}`);
      const text = JSON.stringify([audits, receipts]);
      check(!text.includes('PRIVATE WORKER COST SYNTHETIC') && !text.includes('PRIVATE LEGACY DRAFT')
        && !text.includes('"3650.00"') && !text.includes('"7300.00"') && !text.includes('"12.50"'), 'NO_PRIVATE_VALUES');
      check(text.includes('housingDailyCost'), 'AUDIT_CHANGED_FIELD_NAME');
    });
  } finally {
    try {
      if (owned) {
        await connection.transaction(async tx => {
          await tx.execute(sql`DELETE FROM madartest.employee_drafts WHERE owner_user_id=${owner}`);
          await tx.execute(sql`DELETE FROM madartest.employees WHERE branch_id=${branch}`);
          await tx.execute(sql`DELETE FROM madartest.departments WHERE id=${department} AND branch_id=${branch}`);
          await tx.execute(sql`DELETE FROM madartest.branches WHERE id=${branch}`);
          await tx.execute(sql`DELETE FROM madartest.write_operation_receipts WHERE actor_user_id=${owner}`);
          await tx.execute(sql`DELETE FROM madartest.audit_outbox WHERE actor_user_id=${owner}`);
          await tx.execute(sql`DELETE FROM madartest.audit_events WHERE actor_user_id=${owner}`);
          await tx.execute(sql`DELETE FROM madartest.sessions WHERE user_id=${owner}`);
          await tx.execute(sql`DELETE FROM madartest.users WHERE id=${owner} AND role_id=${role}`);
          await tx.execute(sql`DELETE FROM madartest.role_permissions WHERE role_id=${role}`);
          await tx.execute(sql`DELETE FROM madartest.roles WHERE id=${role}`);
          for (const permission of permissions) await tx.execute(sql`DELETE FROM madartest.permissions WHERE code=${permission}
            AND NOT EXISTS (SELECT 1 FROM madartest.role_permissions WHERE permission_code=${permission})
            AND NOT EXISTS (SELECT 1 FROM madartest.user_permission_overrides WHERE permission_code=${permission})`);
        });
        const finalSchema = await matchSchema(target, 18, 48, 17), counts = await emptyCounts(target);
        const empty = Object.values(counts).every(value => value === 0);
        report.cleanup = { ...finalSchema, counts, empty, migrationCount: (await ledger()).length };
        check(empty && sameLedger(await ledger(), expectedLedger), 'CLEANUP_INCOMPLETE');
      }
    } catch (error) { report.cleanupFailure = safeFailure(error); throw error; }
    finally { await connection.close(); report.connectionClosed = true; }
  }
}

try { await main(); report.passed = true; }
catch (error) { report.passed = false; report.failure = safeFailure(error); report.failureCategory = classifyTechnicalFailure(error); report.driverCode = safeDriverCode(error); process.exitCode = 1; }
report.cases = cases;
report.finishedAt = new Date().toISOString();
await writeFile(new URL('../docs/WORKER_OPERATING_COST_TIDB_RESULTS.json', import.meta.url), JSON.stringify(report, null, 2) + '\n');
console.info(JSON.stringify({ passed: report.passed, cases: cases.length, failure: report.failure,
  appliedStatements: report.appliedStatements, connectionClosed: report.connectionClosed,
  cleanupEmpty: (report.cleanup as { empty?: boolean } | undefined)?.empty }));

