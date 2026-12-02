/** Explicit synthetic verification and migration on empty madartest only. Never run by application startup. */
import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { sql } from 'drizzle-orm';
import { format } from 'mysql2';
import { openDatabase } from '../server/core/database/connection.ts';
import { createEmployeesStore } from '../server/modules/employees/repository.ts';
import { createEmployeesService } from '../server/modules/employees/service.ts';
import { buildEmployeeDraftListQuery } from '../server/modules/employees/drafts-repository.ts';
import { createAuthService } from '../server/modules/auth/service.ts';
import { sqlUtc } from '../server/modules/auth/repository.ts';
import { employeeFields } from '../server/modules/employees/tests/fields.ts';
import { blankEmployeeDraft } from '../client/src/modules/employees/form-data.ts';

const report: Record<string, unknown> = { database: 'madartest', productionTouched: false, globalSettingsChanged: false, startedAt: new Date().toISOString() };
function check(condition: unknown, code: string): asserts condition { if (!condition) throw new Error(code); }
const cases: { name: string; passed: boolean; elapsedMs: number }[] = [];
async function main() {
  const url = process.env.MADAR_TEST_DATABASE_URL;
  if (!url || new URL(url).pathname !== '/madartest' || new URL(url).protocol !== 'mysql:') throw new Error('TEST_DATABASE_ONLY');
  const connection = openDatabase(url);
  const rows = async (q: Parameters<typeof connection.db.execute>[0]) => (await connection.db.execute(q))[0] as unknown as Record<string, unknown>[];
  const role = randomUUID(), owners = [randomUUID(), randomUUID()], sessionIds = [randomUUID(), randomUUID()];
  const tokens = [randomBytes(32).toString('base64url'), randomBytes(32).toString('base64url')], branch = randomUUID(), department = randomUUID();
  const permissions = ['employees.read', 'employees.create', 'employees.update'];
  let owned = false;
  async function run(name: string, work: () => Promise<void>) { const start = performance.now(); await work(); cases.push({ name, passed: true, elapsedMs: +(performance.now() - start).toFixed(3) }); }
  try {
    check((await rows(sql`SELECT DATABASE() AS db`))[0]?.db === 'madartest', 'DATABASE_GUARD');
    check((await rows(sql`SHOW STATUS LIKE 'Ssl_cipher'`)).some(r => r.Value), 'TLS_REQUIRED');
    const snapshot = JSON.parse(await readFile('database/migrations/meta/0002_snapshot.json', 'utf8'));
    const known = [...Object.keys(snapshot.tables), 'employee_drafts'];
    const tables = (await rows(sql`SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA='madartest' AND TABLE_TYPE='BASE TABLE'`)).map(r => String(r.name));
    check(tables.every(name => known.includes(name) || name === '__drizzle_migrations') && tables.length >= 17 && tables.length <= 18, 'UNKNOWN_TABLES');
    for (const name of tables.filter(n => n !== '__drizzle_migrations')) check(Number((await rows(sql.raw(`SELECT COUNT(*) AS n FROM \`madartest\`.\`${name}\``)))[0].n) === 0, 'TEST_NOT_EMPTY');
    const journal = JSON.parse(await readFile('database/migrations/meta/_journal.json', 'utf8')).entries;
    const expected = await Promise.all(journal.map(async (entry: { tag: string; when: number }) => ({ hash: createHash('sha256').update(await readFile(`database/migrations/${entry.tag}.sql`)).digest('hex'), created_at: entry.when })));
    const ledger = (await rows(sql`SELECT hash,created_at FROM __drizzle_migrations ORDER BY created_at`)).map(r => ({ hash: r.hash, created_at: Number(r.created_at) }));
    check(ledger.length >= 3 && ledger.length <= 5, 'LEDGER_COUNT');
    check(JSON.stringify(ledger) === JSON.stringify(expected.slice(0, ledger.length)), 'LEDGER_MISMATCH');
    if (ledger.length === 3) {
      check(!tables.includes('employee_drafts'), 'PARTIAL_MIGRATION_REQUIRES_REVIEW');
      const source = await readFile('database/migrations/0003_employee_drafts.sql', 'utf8');
      const statements = source.split('--> statement-breakpoint').map(s => s.trim()).filter(Boolean);
      check(statements.length === 5 && !/\bCHECK\b|\bGLOBAL\b|\bDROP\b/i.test(source), 'MIGRATION_SOURCE');
      for (const statement of statements) await connection.db.execute(sql.raw(statement));
      const columns = await rows(sql`SELECT COLUMN_NAME AS name FROM information_schema.COLUMNS WHERE TABLE_SCHEMA='madartest' AND TABLE_NAME='employee_drafts'`);
      check(columns.length === 9, 'DRAFT_COLUMNS');
      await connection.db.execute(sql`INSERT INTO __drizzle_migrations(hash,created_at) VALUES(${expected[3].hash},${expected[3].created_at})`);
      report.migration = { statements: 5, hash: expected[3].hash, when: expected[3].created_at, applied: true };
    } else report.migration = { applied: false, alreadyMatched: true };
    if (ledger.length < 5) {
      const keys = await rows(sql`SHOW INDEX FROM employee_drafts`);
      check(keys.some(r => r.Key_name === 'ix_employee_drafts_owner_id') && keys.some(r => r.Key_name === 'ix_employee_drafts_employee')
        && keys.some(r => r.Key_name === 'fk_employee_drafts_owner') && keys.some(r => r.Key_name === 'fk_employee_drafts_employee'), 'CLEANUP_INDEX_GUARD');
      const source = await readFile('database/migrations/0004_employee_draft_index_cleanup.sql', 'utf8');
      const steps = source.split('--> statement-breakpoint').map(s => s.trim()).filter(Boolean);
      check(steps.length === 2 && steps.every(s => /^DROP INDEX `fk_employee_drafts_(owner|employee)` ON `employee_drafts`;$/u.test(s)), 'CLEANUP_SOURCE');
      for (const statement of steps) await connection.db.execute(sql.raw(statement));
      const after = await rows(sql`SHOW INDEX FROM employee_drafts`);
      const constraints = await rows(sql`SELECT CONSTRAINT_NAME AS name,UPDATE_RULE,DELETE_RULE FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA='madartest' AND TABLE_NAME='employee_drafts'`);
      check(after.length === 4 && new Set(after.map(r => r.Key_name)).size === 3 && constraints.length === 2, 'FINAL_DRAFT_KEYS');
      await connection.db.execute(sql`INSERT INTO __drizzle_migrations(hash,created_at) VALUES(${expected[4].hash},${expected[4].created_at})`);
      report.indexCleanup = { applied: 2, keys: after.map(r => ({ name: r.Key_name, column: r.Column_name, sequence: Number(r.Seq_in_index), nonUnique: Number(r.Non_unique) })), constraints, hash: expected[4].hash, when: expected[4].created_at };
    }
    report.totalIndexes = Number((await rows(sql`SELECT COUNT(*) AS n FROM (SELECT TABLE_NAME,INDEX_NAME FROM information_schema.STATISTICS WHERE TABLE_SCHEMA='madartest' AND TABLE_NAME<>'__drizzle_migrations' GROUP BY TABLE_NAME,INDEX_NAME) i`))[0].n);
    check(report.totalIndexes === 45, 'FINAL_INDEX_COUNT');
    if (process.env.MADAR_DRAFT_MIGRATION_ONLY === 'true') { report.emptyDatabaseGuardPassed = true; return; }
    const now = new Date(), timestamp = sqlUtc(now);
    await connection.transaction(async tx => {
      await tx.execute(sql`INSERT INTO roles(id,code,name,version,created_at,updated_at) VALUES(${role},'hr','Synthetic drafts',1,${timestamp},${timestamp})`);
      for (const code of permissions) {
        await tx.execute(sql`INSERT INTO permissions(code) VALUES(${code})`);
        await tx.execute(sql`INSERT INTO role_permissions(role_id,permission_code) VALUES(${role},${code})`);
      }
      for (let i = 0; i < owners.length; i++) {
        await tx.execute(sql`INSERT INTO users(id,username,password_hash,role_id,account_status,must_change_password,auth_version,created_at,updated_at)
          VALUES(${owners[i]},${'DraftTest-' + i},'unused-synthetic-no-login',${role},'active',false,1,${timestamp},${timestamp})`);
        await tx.execute(sql`INSERT INTO sessions(id,token_hash,user_id,stage,auth_version,authenticated_at,absolute_expires_at,created_at,last_activity_at,expires_at,version)
          VALUES(${sessionIds[i]},${createHash('sha256').update(tokens[i]).digest()},${owners[i]},'authenticated',1,${timestamp},${sqlUtc(new Date(now.getTime() + 8 * 3600_000))},${timestamp},${timestamp},${sqlUtc(new Date(now.getTime() + 30 * 60_000))},1)`);
      }
      await tx.execute(sql`INSERT INTO branches(id,name,name_en,version,created_at,updated_at) VALUES(${branch},'اصطناعي','Synthetic',1,${timestamp},${timestamp})`);
      await tx.execute(sql`INSERT INTO departments(id,branch_id,name,name_en,version,created_at,updated_at) VALUES(${department},${branch},'اصطناعي','Synthetic',1,${timestamp},${timestamp})`);
    }); owned = true;
    const store = createEmployeesStore(connection), origin = 'http://localhost:3000';
    const auth = createAuthService(store, { origin, secret: randomBytes(48).toString('hex') }), service = createEmployeesService(store, auth);
    const requests = await Promise.all(tokens.map(async token => {
      const req = { token, origin, peer: '127.0.0.1', requestId: randomUUID() }; return { ...req, csrf: (await auth.session(req)).view.csrfToken };
    }));
    const input = () => ({ schemaVersion: 2 as const, operationId: randomUUID(), draftId: randomUUID(), expectedVersion: 0,
      employeeId: null as string | null, baseEmployeeVersion: null as number | null, step: 0, fields: { ...blankEmployeeDraft(), fullName: 'PRIVATE SYNTHETIC', email: 'partial@' } });
    if (process.env.MADAR_DRAFT_PERF_ONLY !== 'true') {
    const first = input();
    await run('partial_save_restore_and_owner_isolation', async () => {
      await service.saveDraft(requests[0], first);
      check((await service.openDraft(requests[0], { draftId: first.draftId })).draft.fields.email === 'partial@', 'RESTORE');
      check((await service.listDrafts(requests[1], {})).drafts.length === 0, 'OWN_LIST');
      try { await service.openDraft(requests[1], { draftId: first.draftId }); throw new Error('UNEXPECTED_OPEN'); }
      catch (e) { check((e as { reason?: string }).reason === 'EMPLOYEES_DRAFT_NOT_FOUND', 'OWNER_GUARD'); }
    });
    await run('ten_same_request_replays_one_receipt', async () => {
      const outputs = await Promise.all(Array.from({ length: 10 }, () => service.saveDraft({ ...requests[0], requestId: randomUUID() }, first)));
      check(outputs.every(o => o.version === 1), 'REPLAY_VERSION');
      check(Number((await rows(sql`SELECT COUNT(*) AS n FROM write_operation_receipts WHERE operation_id=${first.operationId}`))[0].n) === 1, 'ONE_RECEIPT');
    });
    await run('two_devices_draft_cas', async () => {
      const outputs = await Promise.allSettled([1, 2].map(step => service.saveDraft({ ...requests[0], requestId: randomUUID() }, { ...first, operationId: randomUUID(), expectedVersion: 1, step })));
      check(outputs.filter(o => o.status === 'fulfilled').length === 1, 'ONE_CAS_WINNER');
    });
    const finalDraft = input(); await service.saveDraft(requests[0], finalDraft);
    const fields = employeeFields(branch, department), final = { schemaVersion: 2 as const, operationId: randomUUID(), employee: fields, draft: { draftId: finalDraft.draftId, draftVersion: 1 } };
    let employeeId = '';
    await run('final_create_consumes_draft_and_lost_reply_replay', async () => {
      const value = await service.create(requests[0], final); employeeId = value.employeeId;
      check(JSON.stringify(await service.create(requests[0], final)) === JSON.stringify(value), 'FINAL_REPLAY');
      check(Number((await rows(sql`SELECT COUNT(*) AS n FROM employee_drafts WHERE id=${finalDraft.draftId}`))[0].n) === 0, 'CONSUMED');
    });
    await run('stale_employee_draft_conflict_preserves_actual_data', async () => {
      const draft = { ...input(), employeeId, baseEmployeeVersion: 1 }; await service.saveDraft(requests[0], draft);
      const { employmentStatus: _status, ...editable } = fields;
      await service.update(requests[1], { schemaVersion: 2, operationId: randomUUID(), employeeId, expectedVersion: 1, employee: { ...editable, fullName: 'Current synthetic' } });
      check((await service.openDraft(requests[0], { draftId: draft.draftId })).conflict, 'STALE_OPEN');
      try { await service.update(requests[0], { schemaVersion: 2, operationId: randomUUID(), employeeId, expectedVersion: 1, employee: editable, draft: { draftId: draft.draftId, draftVersion: 1 } }); throw new Error('UNEXPECTED_OVERWRITE'); }
      catch (e) { check((e as { reason?: string }).reason === 'EMPLOYEES_CONFLICT', 'STALE_REJECT'); }
    });
    }
    await run('representative_draft_paging_and_explain', async () => {
      await connection.transaction(async tx => { for (let i = 0; i < 200; i++) await tx.execute(sql`INSERT INTO employee_drafts(id,owner_user_id,step,fields_json,version,created_at,updated_at)
        VALUES(${randomUUID()},${owners[i % 2]},0,${JSON.stringify(blankEmployeeDraft())},1,${timestamp},${timestamp})`); });
      const start = performance.now();
      const page = await service.listDrafts(requests[0], {}); check(page.drafts.length === 25 && page.nextCursor, 'PAGING');
      const firstPageMs = performance.now() - start, nextStart = performance.now();
      const second = await service.listDrafts(requests[0], { cursor: page.nextCursor });
      const nextPageMs = performance.now() - nextStart;
      check(second.drafts.length === 25 && !second.drafts.some(row => page.drafts.some(prior => prior.id === row.id)), 'PAGING_OVERLAP');
      check(firstPageMs < 15_000 && nextPageMs < 15_000, 'PAGE_EXCEEDED_CLIENT_TIMEOUT');
      report.pageTiming = { firstPageMs, nextPageMs, draftRows: 200, owners: 2, clientTimeoutMs: 15_000, notProductionSla: true };
      const query = buildEmployeeDraftListQuery(connection.db, owners[0], page.nextCursor, true, true).toSQL();
      const parameters = query.params.map(value => { check(typeof value === 'string' || typeof value === 'number', 'UNEXPECTED_QUERY_PARAMETER'); return value; });
      const plan = await rows(sql.raw('EXPLAIN ' + format(query.sql, parameters)));
      check(JSON.stringify(plan).includes('ix_employee_drafts_owner_id'), 'OWNER_INDEX'); report.explain = plan;
    });
    const auditRows = await rows(sql`SELECT metadata,before_values,after_values FROM audit_outbox`);
    const receipts = await rows(sql`SELECT response_json FROM write_operation_receipts`);
    check(!JSON.stringify([auditRows, receipts]).includes('PRIVATE SYNTHETIC') && !JSON.stringify([auditRows, receipts]).includes('partial@'), 'PRIVACY');
    report.privacy = { checked: true, safe: true }; report.cases = cases;
  } finally {
    if (owned) {
      await connection.transaction(async tx => {
        await tx.execute(sql`DELETE FROM employee_drafts WHERE owner_user_id IN (${sql.join(owners.map(id => sql`${id}`), sql`,`)})`);
        await tx.execute(sql`DELETE FROM employees WHERE branch_id=${branch}`);
        for (const owner of owners) {
          await tx.execute(sql`DELETE FROM write_operation_receipts WHERE actor_user_id=${owner}`);
          await tx.execute(sql`DELETE FROM audit_outbox WHERE actor_user_id=${owner}`);
          await tx.execute(sql`DELETE FROM audit_events WHERE actor_user_id=${owner}`);
          await tx.execute(sql`DELETE FROM sessions WHERE user_id=${owner}`);
          await tx.execute(sql`DELETE FROM users WHERE id=${owner}`);
        }
        await tx.execute(sql`DELETE FROM departments WHERE id=${department}`); await tx.execute(sql`DELETE FROM branches WHERE id=${branch}`);
        await tx.execute(sql`DELETE FROM role_permissions WHERE role_id=${role}`); await tx.execute(sql`DELETE FROM roles WHERE id=${role}`);
        for (const code of permissions) await tx.execute(sql`DELETE FROM permissions WHERE code=${code}`);
      });
      const counts: Record<string, number> = {};
      const tables = await rows(sql`SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA='madartest' AND TABLE_NAME<>'__drizzle_migrations'`);
      for (const t of tables) counts[String(t.name)] = Number((await rows(sql.raw(`SELECT COUNT(*) AS n FROM \`madartest\`.\`${t.name}\``)))[0].n);
      report.cleanup = { counts, empty: Object.values(counts).every(n => n === 0) };
    }
    await connection.close(); report.connectionClosed = true;
  }
}
try { await main(); report.passed = true; }
catch (error) { report.passed = false; report.cases = cases; report.failure = error instanceof Error && /^[A-Z_]+$/.test(error.message) ? error.message : 'DRAFT_TEST_FAILED'; process.exitCode = 1; }
report.finishedAt = new Date().toISOString();
const output = process.env.MADAR_DRAFT_MIGRATION_ONLY === 'true' ? 'docs/EMPLOYEE_WIZARD_INDEX_CLEANUP_RESULTS.json'
  : process.env.MADAR_DRAFT_PERF_ONLY === 'true' ? 'docs/EMPLOYEE_WIZARD_FINAL_PERFORMANCE.json' : 'docs/EMPLOYEE_WIZARD_TIDB_RESULTS.json';
await writeFile(output, JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ passed: report.passed, cases: cases.length, failure: report.failure, connectionClosed: report.connectionClosed }));
