/** Targeted draft deletion verification on empty madartest only. No DDL. Never run by application startup. */
import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { sql } from 'drizzle-orm';
import { openDatabase } from '../server/core/database/connection.ts';
import { createEmployeesStore } from '../server/modules/employees/repository.ts';
import { createEmployeesService } from '../server/modules/employees/service.ts';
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
    const snapshot = JSON.parse(await readFile('database/migrations/meta/0004_snapshot.json', 'utf8'));
    const tables = (await rows(sql`SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA='madartest' AND TABLE_TYPE='BASE TABLE'`)).map(r => String(r.name));
    check(tables.length === 18 && tables.every(name => Object.hasOwn(snapshot.tables, name) || name === '__drizzle_migrations'), 'UNKNOWN_TABLES');
    for (const name of tables.filter(n => n !== '__drizzle_migrations')) check(Number((await rows(sql.raw(`SELECT COUNT(*) AS n FROM \`madartest\`.\`${name}\``)))[0].n) === 0, 'TEST_NOT_EMPTY');
    const journal = JSON.parse(await readFile('database/migrations/meta/_journal.json', 'utf8')).entries;
    const expected = await Promise.all(journal.map(async (entry: { tag: string; when: number }) => ({
      hash: createHash('sha256').update(await readFile(`database/migrations/${entry.tag}.sql`)).digest('hex'), created_at: entry.when })));
    const ledger = (await rows(sql`SELECT hash,created_at FROM __drizzle_migrations ORDER BY created_at`)).map(r => ({ hash: r.hash, created_at: Number(r.created_at) }));
    check(ledger.length === 5 && JSON.stringify(ledger) === JSON.stringify(expected), 'LEDGER_MISMATCH');
    report.preflight = { tableCount: tables.length - 1, migrationCount: ledger.length, empty: true, tls: true };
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

    const attempt = (draft: ReturnType<typeof input>, version = 1, kind: 'create' | 'update' = 'create') => ({
      schemaVersion: 2 as const, operationId: randomUUID(), draftId: draft.draftId, expectedVersion: version, kind });
    async function reject(work: Promise<unknown>, reason: string) {
      try { await work; throw new Error('UNEXPECTED_SUCCESS'); }
      catch (error) { check((error as { reason?: string }).reason === reason, 'UNEXPECTED_REJECTION'); }
    }
    await run('owner_only_and_kind_binding', async () => {
      const draft = input(); await service.saveDraft(requests[0], draft);
      await reject(service.deleteDraft(requests[1], attempt(draft)), 'EMPLOYEES_DRAFT_NOT_FOUND');
      await reject(service.deleteDraft(requests[0], attempt(draft, 1, 'update')), 'EMPLOYEES_DRAFT_CONFLICT');
      check((await service.openDraft(requests[0], { draftId: draft.draftId })).draft.version === 1, 'DRAFT_RETAINED');
    });
    await run('ten_same_delete_requests_one_receipt_and_no_resurrection', async () => {
      const draft = input(); await service.saveDraft(requests[0], draft);
      const deletion = attempt(draft), values = await Promise.all(Array.from({ length: 10 }, () =>
        service.deleteDraft({ ...requests[0], requestId: randomUUID() }, deletion)));
      check(values.every(v => v.deleted && v.draftId === draft.draftId), 'REPLAY_RESULT');
      check(Number((await rows(sql`SELECT COUNT(*) AS n FROM employee_drafts WHERE id=${draft.draftId}`))[0].n) === 0, 'DELETED');
      check(Number((await rows(sql`SELECT COUNT(*) AS n FROM write_operation_receipts WHERE operation_id=${deletion.operationId}`))[0].n) === 1, 'ONE_RECEIPT');
      const other = input(); await service.saveDraft(requests[0], other);
      await reject(service.deleteDraft(requests[0], { ...deletion, draftId: other.draftId }), 'EMPLOYEES_OPERATION_CONFLICT');
      await reject(service.deleteDraft(requests[0], { ...deletion, operationId: randomUUID() }), 'EMPLOYEES_DRAFT_NOT_FOUND');
      check((await service.openDraft(requests[0], { draftId: other.draftId })).draft.version === 1, 'OTHER_UNCHANGED');
      // Ignore a committed response, then retry the exact operation: this models a lost reply at the service boundary.
      check((await service.deleteDraft(requests[0], deletion)).deleted, 'REPLAY_AFTER_IGNORED_REPLY');
      await connection.db.execute(sql`DELETE FROM role_permissions WHERE role_id=${role} AND permission_code='employees.create'`);
      await reject(service.deleteDraft(requests[0], deletion), 'AUTH_FORBIDDEN');
      await reject(service.deleteDraft(requests[0], { ...deletion, kind: 'update' }), 'EMPLOYEES_OPERATION_CONFLICT');
      await connection.db.execute(sql`INSERT INTO role_permissions(role_id,permission_code) VALUES(${role},'employees.create')`);
    });
    await run('stale_version_and_concurrent_save_delete', async () => {
      const draft = input(); await service.saveDraft(requests[0], draft);
      await service.saveDraft(requests[0], { ...draft, operationId: randomUUID(), expectedVersion: 1, step: 1 });
      await reject(service.deleteDraft(requests[0], attempt(draft)), 'EMPLOYEES_DRAFT_CONFLICT');
      const outcomes = await Promise.allSettled([
        service.saveDraft(requests[0], { ...draft, operationId: randomUUID(), expectedVersion: 2, step: 2 }),
        service.deleteDraft(requests[0], attempt(draft, 2)) ]);
      check(outcomes.filter(value => value.status === 'fulfilled').length === 1, 'ONE_RACE_WINNER');
    });
    const fields = employeeFields(branch, department);
    const created = await service.create(requests[0], { schemaVersion: 2, operationId: randomUUID(), employee: fields });
    await run('edit_draft_delete_never_changes_actual_employee', async () => {
      const draft = { ...input(), employeeId: created.employeeId, baseEmployeeVersion: created.version };
      await service.saveDraft(requests[0], draft);
      const before = (await service.detail(requests[0], { employeeId: created.employeeId })).employee;
      await service.deleteDraft(requests[0], attempt(draft, 1, 'update'));
      const after = (await service.detail(requests[0], { employeeId: created.employeeId })).employee;
      check(JSON.stringify(before) === JSON.stringify(after), 'EMPLOYEE_UNCHANGED');
    });
    await run('final_create_delete_race_has_exactly_one_winner', async () => {
      const draft = input(); await service.saveDraft(requests[0], draft);
      const outcomes = await Promise.allSettled([
        service.create(requests[0], { schemaVersion: 2, operationId: randomUUID(), employee: { ...fields, employeeNumber: 'RACE' },
          draft: { draftId: draft.draftId, draftVersion: 1 } }),
        service.deleteDraft(requests[0], attempt(draft)) ]);
      check(outcomes.filter(value => value.status === 'fulfilled').length === 1, 'ONE_FINAL_WINNER');
      check(Number((await rows(sql`SELECT COUNT(*) AS n FROM employee_drafts WHERE id=${draft.draftId}`))[0].n) === 0, 'FINAL_CONSUMED');
    });
    for (const fail of ['audit', 'receipt'] as const) await run(fail + '_failure_rolls_back_delete', async () => {
      const draft = input(); await service.saveDraft(requests[0], draft);
      const wrapped = { transaction: <T>(work: (tx: import('../server/modules/employees/store.ts').EmployeesTransaction) => Promise<T>) =>
        store.transaction(tx => work({ ...tx,
          appendAudit: async event => { if (fail === 'audit' && event.action === 'employees.drafts.delete') throw new Error('Synthetic audit failure'); return tx.appendAudit(event); },
          completeWriteOperation: async (...args) => fail === 'receipt' ? false : tx.completeWriteOperation(...args) })) };
      const isolated = createEmployeesService(wrapped, auth), deletion = attempt(draft);
      let failed = false; try { await isolated.deleteDraft(requests[0], deletion); } catch { failed = true; }
      check(failed, 'INJECTION_FAILED');
      check((await service.openDraft(requests[0], { draftId: draft.draftId })).draft.version === 1, 'ROLLBACK_DRAFT');
      check(Number((await rows(sql`SELECT COUNT(*) AS n FROM write_operation_receipts WHERE operation_id=${deletion.operationId}`))[0].n) === 0, 'ROLLBACK_RECEIPT');
      check((await service.deleteDraft(requests[0], deletion)).deleted, 'RETRY_SAME_KEY');
    });
    const auditRows = await rows(sql`SELECT metadata,before_values,after_values FROM audit_outbox`);
    const receipts = await rows(sql`SELECT response_json FROM write_operation_receipts`);
    check(!JSON.stringify([auditRows, receipts]).includes('PRIVATE SYNTHETIC') && !JSON.stringify([auditRows, receipts]).includes('partial@'), 'PRIVACY');
    report.privacy = { checked: true, safe: true }; report.cases = cases;
  } finally {
    try { if (owned) {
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
      check(Object.values(counts).every(n => n === 0), 'CLEANUP_INCOMPLETE');
    } } finally { await connection.close(); report.connectionClosed = true; }
  }
}
try { await main(); report.passed = true; }
catch (error) { report.passed = false; report.cases = cases; report.failure = error instanceof Error && /^[A-Z_]+$/.test(error.message) ? error.message : 'DRAFT_TEST_FAILED'; process.exitCode = 1; }
report.finishedAt = new Date().toISOString();
await writeFile('docs/EMPLOYEE_DRAFT_DELETE_TIDB_RESULTS.json', JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({passed:report.passed,cases:cases.length,failure:report.failure,connectionClosed:report.connectionClosed}));
