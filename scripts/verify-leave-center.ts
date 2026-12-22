/** Explicit isolated verification. Only empty madartest; --migrate permits migration0005 only. Never startup. */
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { sql } from 'drizzle-orm';
import { emptyLeavePolicy } from '../shared/leave-center/contracts.ts';
import { openDatabase } from '../server/core/database/connection.ts';
import { sqlUtc } from '../server/modules/auth/repository.ts';
import { createAuthService } from '../server/modules/auth/service.ts';
import { createLeaveCenterStore } from '../server/modules/leave-center/repository.ts';
import { createLeaveCenterService } from '../server/modules/leave-center/service.ts';
import type { LeaveCenterStore, LeaveCenterTransaction } from '../server/modules/leave-center/store.ts';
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
const safeFailure = (error: unknown) => error instanceof VerificationFailure ? error.code : 'LEAVE_CENTER_TEST_FAILED';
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
const migrationHash = '95b3b23f13854767771a4e5b20dc36b8434efe1bb2440dac6db66324251e715e';
const migrationWhen = 1796814307411;
const report: Record<string, unknown> = { database: 'madartest', productionTouched: false, globalSettingsChanged: false,
  startedAt: new Date().toISOString(), appliedStatements: 0, migrationHash, migrationWhen };
const cases: { name: string; passed: boolean; elapsedMs: number }[] = [];
const elapsed = (start: number) => +(performance.now() - start).toFixed(3);
const normalizeType = (value: string) => value.toLowerCase().replace(/ character set .*/, '').replace(/^boolean$/, 'tinyint(1)')
  .replace(/\b(int|tinyint|bigint|smallint)\(\d+\)/g, '$1');
const normalizeExpression = (value: unknown) => String(value ?? '').toLowerCase().replace(/[\s`]/g, '');
const normalizeDefault = (value: unknown) => String(value).replace(/^'(.*)'$/s, '$1');

async function main() {
  const configuration = process.env.MADAR_TEST_DATABASE_URL;
  check(configuration, 'MISSING_TEST_CONNECTION');
  const url = new URL(configuration);
  check(url.protocol === 'mysql:' && url.pathname === '/madartest' && !url.search && !url.hash, 'TEST_DATABASE_ONLY');
  check(process.argv.slice(2).every(value => value === '--migrate') && process.argv.slice(2).length <= 1, 'UNEXPECTED_ARGUMENT');
  const migrate = process.argv.includes('--migrate');
  const base = JSON.parse(await readFile(new URL('../database/migrations/meta/0004_snapshot.json', import.meta.url), 'utf8')) as Snapshot;
  const target = JSON.parse(await readFile(new URL('../database/migrations/meta/0005_snapshot.json', import.meta.url), 'utf8')) as Snapshot;
  check(Object.keys(base.tables).length === 17 && Object.keys(target.tables).length === 18
    && !base.tables.leave_type_definitions && !!target.tables.leave_type_definitions, 'UNEXPECTED_SNAPSHOTS');
  const source = await readFile(new URL('../database/migrations/0005_leave_type_definitions.sql', import.meta.url));
  check(createHash('sha256').update(source).digest('hex') === migrationHash, 'MIGRATION_SOURCE_CHANGED');
  const statements = source.toString('utf8').split('--> statement-breakpoint').map(value => value.trim()).filter(Boolean);
  check(statements.length === 5 && statements.every(value => (value.match(/;/g) ?? []).length === 1 && value.endsWith(';'))
    && /^CREATE TABLE `leave_type_definitions` \(/.test(statements[0])
    && /^CREATE INDEX `ix_leave_types_created_by` ON `leave_type_definitions` \(`created_by`\);$/i.test(statements[1])
    && /^CREATE INDEX `ix_leave_types_updated_by` ON `leave_type_definitions` \(`updated_by`\);$/i.test(statements[2])
    && /^ALTER TABLE `leave_type_definitions` ADD CONSTRAINT `fk_leave_types_created_by` FOREIGN KEY \(`created_by`\) REFERENCES `users`\(`id`\) ON DELETE restrict ON UPDATE restrict;$/i.test(statements[3])
    && /^ALTER TABLE `leave_type_definitions` ADD CONSTRAINT `fk_leave_types_updated_by` FOREIGN KEY \(`updated_by`\) REFERENCES `users`\(`id`\) ON DELETE restrict ON UPDATE restrict;$/i.test(statements[4])
    && !/\bCHECK\s*\(|\bGLOBAL\b|(?:^|;)\s*(?:SET|USE|DROP|TRUNCATE)\b/im.test(source.toString('utf8')), 'UNEXPECTED_MIGRATION_SOURCE');
  const journal = JSON.parse(await readFile(new URL('../database/migrations/meta/_journal.json', import.meta.url), 'utf8')).entries as { tag: string; when: number }[];
  check(journal.length === 6 && journal[5].tag === '0005_leave_type_definitions' && journal[5].when === migrationWhen, 'UNEXPECTED_JOURNAL');
  const expectedLedger = await Promise.all(journal.map(async entry => ({ hash: createHash('sha256')
    .update(await readFile(new URL(`../database/migrations/${entry.tag}.sql`, import.meta.url))).digest('hex'), created_at: entry.when })));
  check(expectedLedger[5].hash === migrationHash, 'JOURNAL_HASH_MISMATCH');
  const connection = openDatabase(configuration);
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
  const marker = `LeaveTest-${randomUUID()}`, permission = 'leave.types.read';
  let owned = false;
  const run = async (name: string, work: () => Promise<void>) => { const start = performance.now(); await work(); cases.push({ name, passed: true, elapsedMs: elapsed(start) }); };
  async function reject(work: Promise<unknown>, reason: string) {
    try { await work; throw new VerificationFailure('UNEXPECTED_SUCCESS'); }
    catch (error) { check((error as { reason?: string }).reason === reason, 'UNEXPECTED_REJECTION'); }
  }
  try {
    report.phase = 'database-guard';
    check((await rows(sql`SELECT DATABASE() AS db`))[0]?.db === 'madartest', 'DATABASE_GUARD');
    report.phase = 'tls-check';
    check((await rows(sql`SHOW STATUS LIKE 'Ssl_cipher'`)).some(row => typeof row.Value === 'string' && row.Value.length > 0), 'TLS_REQUIRED');
    report.phase = 'schema-preflight';
    const names = await tableNames(), baseline = !names.includes('leave_type_definitions'), expected = baseline ? base : target;
    const preflight = await matchSchema(expected, baseline ? 17 : 18, baseline ? 45 : 48, baseline ? 15 : 17);
    const counts = await emptyCounts(expected); check(Object.values(counts).every(value => value === 0), 'TEST_DATABASE_NOT_EMPTY');
    check(sameLedger(await ledger(), expectedLedger.slice(0, baseline ? 5 : 6)), 'LEDGER_MISMATCH');
    report.preflight = { ...preflight, tls: true, empty: true, migrationCount: baseline ? 5 : 6, baseline };
    if (baseline) {
      report.phase = 'apply-test-migration';
      check(migrate, 'MIGRATION_FLAG_REQUIRED');
      for (const statement of statements) {
        const scoped = statement.replaceAll('`leave_type_definitions`', '`madartest`.`leave_type_definitions`').replace('REFERENCES `users`', 'REFERENCES `madartest`.`users`');
        await connection.db.execute(sql.raw(scoped)); report.appliedStatements = Number(report.appliedStatements) + 1;
      }
      report.schema = await matchSchema(target, 18, 48, 17);
      check(Object.keys(target.tables.leave_type_definitions.columns).length === 10, 'LEAVE_TYPE_COLUMN_COUNT');
      await connection.transaction(async tx => {
        const actual = (await tx.execute(sql`SELECT hash,created_at FROM madartest.__drizzle_migrations ORDER BY created_at,id FOR UPDATE`))[0] as unknown as Row[];
        check(sameLedger(actual.map(row => ({ hash: String(row.hash), created_at: Number(row.created_at) })), expectedLedger.slice(0, 5)), 'LEDGER_CHANGED_DURING_MIGRATION');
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
      for (const code of [permission, 'leave.types.create', 'leave.types.update']) {
        await tx.execute(sql`INSERT INTO madartest.permissions(code) VALUES(${code})`);
        await tx.execute(sql`INSERT INTO madartest.role_permissions(role_id,permission_code) VALUES(${role},${code})`);
      }
      await tx.execute(sql`INSERT INTO madartest.users(id,username,password_hash,role_id,account_status,must_change_password,auth_version,created_at,updated_at)
        VALUES(${owner},${marker},'unused-synthetic-no-login',${role},'active',false,1,${timestamp},${timestamp})`);
      await tx.execute(sql`INSERT INTO madartest.sessions(id,token_hash,user_id,stage,auth_version,authenticated_at,absolute_expires_at,created_at,last_activity_at,expires_at,version)
        VALUES(${sessionId},${createHash('sha256').update(token).digest()},${owner},'authenticated',1,${timestamp},${sqlUtc(new Date(now.getTime() + 8 * 3600_000))},${timestamp},${timestamp},${sqlUtc(new Date(now.getTime() + 30 * 60_000))},1)`);
    });
    owned = true;
    const store = createLeaveCenterStore(connection), origin = 'http://localhost:3000';
    const auth = createAuthService(store, { origin, secret: randomBytes(48).toString('hex') }), service = createLeaveCenterService(store, auth);
    const initial = { token, origin, peer: '127.0.0.1', requestId: randomUUID() };
    const request = { ...initial, csrf: (await auth.session(initial)).view.csrfToken };
    const nextRequest = () => ({ ...request, requestId: randomUUID() });
    const fields = () => ({ name: 'إجازة اصطناعية', nameEn: marker, policy: emptyLeavePolicy() });
    const creation = { operationId: randomUUID(), ...fields() };
    let savedId = '';
    await run('ten_duplicate_creates_one_definition_and_receipt', async () => {
      const results = await Promise.all(Array.from({ length: 10 }, () => service.create(nextRequest(), creation)));
      savedId = results[0].leaveType.id;
      check(results.every(value => value.leaveType.id === savedId && value.leaveType.state === 'draft' && value.leaveType.version === 1), 'CREATE_REPLAY_RESULT');
      check(await count(sql`SELECT COUNT(*) AS n FROM madartest.leave_type_definitions WHERE created_by=${owner}`) === 1, 'ONE_DEFINITION');
      check(await count(sql`SELECT COUNT(*) AS n FROM madartest.write_operation_receipts WHERE operation_id=${creation.operationId} AND actor_user_id=${owner}`) === 1, 'ONE_RECEIPT');
      check(await count(sql`SELECT COUNT(*) AS n FROM madartest.audit_outbox WHERE actor_user_id=${owner} AND action='leave_center.create' AND result='success'`) === 1, 'ONE_CREATE_AUDIT');
      check(await count(sql`SELECT COUNT(*) AS n FROM madartest.audit_outbox WHERE actor_user_id=${owner} AND action='leave_center.create.replay' AND result='success'`) === 9, 'NINE_REPLAY_AUDITS');
    });
    await run('ten_versioned_updates_have_one_winner', async () => {
      const results = await Promise.allSettled(Array.from({ length: 10 }, (_, index) => service.update(nextRequest(), {
        operationId: randomUUID(), leaveTypeId: savedId, expectedVersion: 1, ...fields(), nameEn: `${marker}-${index}`,
      })));
      check(results.filter(value => value.status === 'fulfilled').length === 1, 'ONE_UPDATE_WINNER');
      check(results.filter(value => value.status === 'rejected').every(value => value.status === 'rejected'
        && (value.reason as { reason?: string }).reason === 'LEAVE_CENTER_CONFLICT'), 'NINE_EXPECTED_CONFLICTS');
      check((await service.detail(nextRequest(), { leaveTypeId: savedId })).leaveType.version === 2, 'ONE_VERSION_INCREMENT');
    });
    await run('no_op_update_and_permission_checked_before_replay', async () => {
      const row = (await service.detail(nextRequest(), { leaveTypeId: savedId })).leaveType;
      const result = await service.update(nextRequest(), { operationId: randomUUID(), leaveTypeId: savedId, expectedVersion: row.version,
        name: row.name, nameEn: row.nameEn, policy: row.policy });
      check(!result.changed && result.leaveType.version === row.version, 'NO_OP_VERSION_UNCHANGED');
      await connection.db.execute(sql`DELETE FROM madartest.role_permissions WHERE role_id=${role} AND permission_code=${permission}`);
      try {
        await reject(service.create(nextRequest(), creation), 'AUTH_FORBIDDEN');
        await reject(service.detail(nextRequest(), { leaveTypeId: savedId }), 'AUTH_FORBIDDEN');
      } finally { await connection.db.execute(sql`INSERT INTO madartest.role_permissions(role_id,permission_code) VALUES(${role},${permission})`); }
      const replay = await service.create(nextRequest(), creation);
      check(replay.leaveType.id === savedId && replay.leaveType.version === 1, 'ORIGINAL_RECEIPT_SNAPSHOT');
    });
    for (const failure of ['audit', 'receipt'] as const) await run(`${failure}_failure_rolls_back_business_and_receipt`, async () => {
      const input = { operationId: randomUUID(), ...fields() };
      const beforeRows = await count(sql`SELECT COUNT(*) AS n FROM madartest.leave_type_definitions WHERE created_by=${owner}`);
      const beforeAudits = await count(sql`SELECT COUNT(*) AS n FROM madartest.audit_outbox WHERE actor_user_id=${owner}`);
      const injected: LeaveCenterStore = { transaction: <T>(work: (tx: LeaveCenterTransaction) => Promise<T>) => store.transaction(tx => work({ ...tx,
        appendAudit: async event => { if (failure === 'audit' && event.action === 'leave_center.create') throw new VerificationFailure('SYNTHETIC_AUDIT_FAILURE'); await tx.appendAudit(event); },
        completeWriteOperation: async (...args) => failure === 'receipt' ? false : tx.completeWriteOperation(...args),
      })) };
      const isolated = createLeaveCenterService(injected, auth);
      let failed = false; try { await isolated.create(nextRequest(), input); } catch { failed = true; }
      check(failed, 'INJECTION_MUST_FAIL');
      check(await count(sql`SELECT COUNT(*) AS n FROM madartest.leave_type_definitions WHERE created_by=${owner}`) === beforeRows, 'ROLLBACK_DEFINITION');
      check(await count(sql`SELECT COUNT(*) AS n FROM madartest.write_operation_receipts WHERE operation_id=${input.operationId}`) === 0, 'ROLLBACK_RECEIPT');
      check(await count(sql`SELECT COUNT(*) AS n FROM madartest.audit_outbox WHERE actor_user_id=${owner}`) === beforeAudits, 'ROLLBACK_AUDIT');
      check((await service.create(nextRequest(), input)).leaveType.state === 'draft', 'SAME_OPERATION_RETRY');
    });
    await run('gross_wage_double_deduction_is_saved_only_as_draft_configuration', async () => {
      const policy = { ...emptyLeavePolicy(), payMode: 'deduction' as const, payPercentage: '200', repeatDeductionPercentage: '200',
        includeWorkerCosts: true, repeatIncludeWorkerCosts: false, repetitionNotes: 'Synthetic pending repetition window; no payroll execution' };
      const created = await service.create(nextRequest(), { operationId: randomUUID(), ...fields(), policy });
      const saved = (await service.detail(nextRequest(), { leaveTypeId: created.leaveType.id })).leaveType;
      check(saved.state === 'draft' && saved.policy.wageBasis === 'gross' && Number(saved.policy.payPercentage) === 200
        && Number(saved.policy.repeatDeductionPercentage) === 200 && saved.policy.includeWorkerCosts && !saved.policy.repeatIncludeWorkerCosts,
      'GROSS_DOUBLE_CONFIGURATION_ROUND_TRIP');
      check(await count(sql`SELECT COUNT(*) AS n FROM madartest.employees`) === 0
        && await count(sql`SELECT COUNT(*) AS n FROM madartest.numbering_issuances`) === 0, 'UNRELATED_BUSINESS_UNCHANGED');
    });
    await run('list_cursor_has_twenty_five_rows_and_primary_range_access', async () => {
      let total = await count(sql`SELECT COUNT(*) AS n FROM madartest.leave_type_definitions WHERE created_by=${owner}`);
      while (total < 32) {
        const size = Math.min(10, 32 - total);
        await Promise.all(Array.from({ length: size }, () => service.create(nextRequest(), { operationId: randomUUID(), ...fields() })));
        total += size;
      }
      const firstStart = performance.now(), first = await service.list(nextRequest(), {}), firstMs = elapsed(firstStart);
      check(first.leaveTypes.length === 25 && !!first.nextCursor, 'FIRST_PAGE_AND_CURSOR');
      const secondStart = performance.now(), second = await service.list(nextRequest(), { cursor: first.nextCursor }), secondMs = elapsed(secondStart);
      const expectedIds = (await rows(sql`SELECT id FROM madartest.leave_type_definitions WHERE created_by=${owner} ORDER BY id`)).map(row => String(row.id));
      const actualIds = [...first.leaveTypes, ...second.leaveTypes].map(row => row.id);
      check(second.leaveTypes.length === 7 && !second.nextCursor && new Set(actualIds).size === 32
        && JSON.stringify(actualIds) === JSON.stringify(expectedIds), 'CURSOR_NO_DUPLICATES_OR_OMISSIONS');
      const plan = await rows(sql`EXPLAIN SELECT id,name,name_en,state,policy_json,version FROM madartest.leave_type_definitions WHERE id>${first.nextCursor} ORDER BY id LIMIT 26`);
      const planText = JSON.stringify(plan);
      check(/TableRangeScan|IndexRangeScan|PRIMARY/.test(planText), 'PRIMARY_RANGE_PLAN_REQUIRED');
      report.performance = { sampleDefinitions: 32, firstPageMs: firstMs, secondPageMs: secondMs, slaClaimed: false,
        explain: { primaryRangeAccess: true, operators: plan.map(row => String(row.id ?? row.ID ?? '').replace(/_\d+/g, '')),
          pseudoStatistics: /stats:pseudo/i.test(planText) } };
    });
    report.cases = cases;
  } finally {
    try {
      if (owned) {
        await connection.transaction(async tx => {
          await tx.execute(sql`DELETE FROM madartest.leave_type_definitions WHERE created_by=${owner} AND updated_by=${owner}`);
          await tx.execute(sql`DELETE FROM madartest.write_operation_receipts WHERE actor_user_id=${owner}`);
          await tx.execute(sql`DELETE FROM madartest.audit_outbox WHERE actor_user_id=${owner}`);
          await tx.execute(sql`DELETE FROM madartest.audit_events WHERE actor_user_id=${owner}`);
          await tx.execute(sql`DELETE FROM madartest.sessions WHERE user_id=${owner}`);
          await tx.execute(sql`DELETE FROM madartest.users WHERE id=${owner} AND role_id=${role}`);
          await tx.execute(sql`DELETE FROM madartest.role_permissions WHERE role_id=${role}`);
          await tx.execute(sql`DELETE FROM madartest.roles WHERE id=${role}`);
          for (const code of [permission, 'leave.types.create', 'leave.types.update']) {
            await tx.execute(sql`DELETE FROM madartest.permissions WHERE code=${code}
              AND NOT EXISTS (SELECT 1 FROM madartest.role_permissions WHERE permission_code=${code})
              AND NOT EXISTS (SELECT 1 FROM madartest.user_permission_overrides WHERE permission_code=${code})`);
          }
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
await writeFile(new URL('../docs/LEAVE_CENTER_TIDB_RESULTS.json', import.meta.url), JSON.stringify(report, null, 2) + '\n');
console.info(JSON.stringify({ passed: report.passed, cases: cases.length, failure: report.failure,
  appliedStatements: report.appliedStatements, connectionClosed: report.connectionClosed,
  cleanupEmpty: (report.cleanup as { empty?: boolean } | undefined)?.empty }));
