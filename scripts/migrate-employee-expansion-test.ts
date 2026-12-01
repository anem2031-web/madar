/** Explicit migration test on an empty madartest only. Never called by startup. */
import { createHash, randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { sql } from 'drizzle-orm';
import { openDatabase } from '../server/core/database/connection.ts';
import { sqlUtc } from '../server/modules/auth/repository.ts';

const migrationUrl = new URL('../database/migrations/0002_employee_fields_expansion.sql', import.meta.url);
const source = await readFile(migrationUrl, 'utf8');
const hash = createHash('sha256').update(source).digest('hex');
const when = 1796119294893;
const previous = [
  { hash: '28613c7d87709947e45105ac0489c2ff99d1e5beae4009dca9cb7b0c3f4541c8', created_at: 1795360011508 },
  { hash: '0c6666805e703a5b659f642ae1b1fc1bc294f68b36aa77b58e20e171ce70b927', created_at: 1795605194621 },
];
const tables = ['audit_events', 'audit_outbox', 'auth_throttles', 'branches', 'departments', 'employees',
  'numbering_counters', 'numbering_issuances', 'numbering_series', 'permissions', 'role_permissions', 'roles',
  'sessions', 'user_permission_overrides', 'users', 'write_operation_receipts'];
type Column = { name: string; type: string; notNull: boolean };
const target = JSON.parse(await readFile(new URL('../database/migrations/meta/0002_snapshot.json', import.meta.url), 'utf8')) as {
  tables: Record<string, { columns: Record<string, Column> }>; };
const report: Record<string, unknown> = { startedAt: new Date().toISOString(), database: 'madartest',
  productionTouched: false, globalSettingsChanged: false, migrationHash: hash, migrationWhen: when,
  schemaChanges: true, appliedStatements: 0 };
class CheckFailure extends Error { readonly code: string; constructor(code: string) { super(code); this.code = code; } }
function assert(value: unknown, code: string): asserts value { if (!value) throw new CheckFailure(code); }
const safe = (error: unknown) => error instanceof CheckFailure ? error.code : 'MIGRATION_TEST_FAILURE';
const normalizeType = (value: string) => value.toLowerCase().replace(/ character set .*/, '')
  .replace(/^boolean$/, 'tinyint(1)').replace(/\b(int|tinyint|bigint|smallint)\(\d+\)/g, '$1');

async function main() {
  const connectionString = process.env.MADAR_TEST_DATABASE_URL;
  assert(connectionString, 'MISSING_TEST_CONNECTION');
  const url = new URL(connectionString);
  assert(url.protocol === 'mysql:' && decodeURIComponent(url.pathname) === '/madartest', 'TEST_DATABASE_ONLY');
  const statements = source.split('--> statement-breakpoint').map(value => value.trim()).filter(Boolean);
  assert(statements.length === 32 && statements.every(value => /^ALTER TABLE `(employees|branches|departments)` (ADD|RENAME COLUMN) /u.test(value)
    && (value.match(/;/g) ?? []).length === 1 && value.endsWith(';'))
    && !/\bCHECK\s*\(/i.test(source), 'UNEXPECTED_MIGRATION_SOURCE');
  const connection = openDatabase(connectionString, process.env.MADAR_TEST_DATABASE_TLS_CA_PEM);
  const rows = async (query: Parameters<typeof connection.db.execute>[0]) =>
    (await connection.db.execute(query))[0] as unknown as Record<string, unknown>[];
  async function inventory() {
    assert((await rows(sql`SELECT DATABASE() AS db`))[0]?.db === 'madartest', 'DATABASE_GUARD');
    const observed = await rows(sql`SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA='madartest' AND TABLE_TYPE='BASE TABLE'`);
    assert(observed.length === 17 && observed.every(row => [...tables, '__drizzle_migrations'].includes(String(row.name))), 'TABLE_SET_MISMATCH');
    const counts: Record<string, number> = {};
    for (const table of tables) counts[table] = Number((await rows(sql.raw(`SELECT COUNT(*) AS n FROM \`madartest\`.\`${table}\``)))[0]?.n);
    const migrations = (await rows(sql`SELECT hash,created_at FROM __drizzle_migrations ORDER BY created_at`))
      .map(row => ({ hash: row.hash, created_at: Number(row.created_at) }));
    const indexes = Number((await rows(sql`SELECT COUNT(*) AS n FROM (SELECT TABLE_NAME,INDEX_NAME FROM information_schema.STATISTICS
      WHERE TABLE_SCHEMA='madartest' AND TABLE_NAME<>'__drizzle_migrations' GROUP BY TABLE_NAME,INDEX_NAME) AS found_indexes`))[0]?.n);
    const foreignKeys = Number((await rows(sql`SELECT COUNT(*) AS n FROM information_schema.TABLE_CONSTRAINTS
      WHERE CONSTRAINT_SCHEMA='madartest' AND CONSTRAINT_TYPE='FOREIGN KEY'`))[0]?.n);
    assert(indexes === 42 && foreignKeys === 13, 'KEYS_MISMATCH');
    return { counts, migrations, indexes, foreignKeys };
  }
  const branchId = randomUUID(), departmentId = randomUUID(), employeeId = randomUUID();
  const marker = `Migration-${randomUUID()}`, now = sqlUtc(new Date());
  let fixtureOwned = false;
  try {
    const cipher = await rows(sql`SHOW STATUS LIKE 'Ssl_cipher'`);
    assert(cipher.some(row => typeof row.Value === 'string' && row.Value.length), 'TLS_REQUIRED');
    const before = await inventory(); report.preflight = before;
    assert(Object.values(before.counts).every(value => value === 0), 'TEST_DATABASE_NOT_EMPTY');
    assert(JSON.stringify(before.migrations) === JSON.stringify(previous), 'EXPECTED_TWO_MIGRATIONS');
    const oldColumns = await rows(sql`SELECT COLUMN_NAME AS name FROM information_schema.COLUMNS WHERE TABLE_SCHEMA='madartest' AND TABLE_NAME='employees'`);
    assert(oldColumns.length === 20 && oldColumns.some(row => row.name === 'residency_number')
      && oldColumns.some(row => row.name === 'residency_expires_on') && !oldColumns.some(row => row.name === 'identity_number'), 'EXPECTED_PRE_EXPANSION_SCHEMA');
    await connection.transaction(async tx => {
      await tx.execute(sql`INSERT INTO branches(id,name,created_at,updated_at,version) VALUES(${branchId},${marker},${now},${now},1)`);
      await tx.execute(sql`INSERT INTO departments(id,branch_id,name,created_at,updated_at,version) VALUES(${departmentId},${branchId},${marker},${now},${now},1)`);
      await tx.execute(sql`INSERT INTO employees(id,employee_number,full_name,branch_id,department_id,job_title,joined_on,employment_status,
        residency_number,residency_expires_on,created_at,updated_at,version)
        VALUES(${employeeId},${marker},${marker},${branchId},${departmentId},${marker},'2024-01-01','active',${marker},'2028-02-29',${now},${now},1)`);
    });
    fixtureOwned = true;
    for (const statement of statements) {
      await connection.db.execute(sql.raw(statement));
      report.appliedStatements = Number(report.appliedStatements) + 1;
    }
    const observedColumns = await rows(sql`SELECT TABLE_NAME AS table_name,COLUMN_NAME AS column_name,COLUMN_TYPE AS column_type,
      IS_NULLABLE AS is_nullable,COLLATION_NAME AS collation_name FROM information_schema.COLUMNS WHERE TABLE_SCHEMA='madartest' AND TABLE_NAME<>'__drizzle_migrations'`);
    for (const [table, definition] of Object.entries(target.tables)) {
      const observed = observedColumns.filter(row => row.table_name === table);
      assert(observed.length === Object.keys(definition.columns).length, 'COLUMN_COUNT_MISMATCH');
      for (const expected of Object.values(definition.columns)) {
        const actual = observed.find(row => row.column_name === expected.name);
        assert(actual && normalizeType(String(actual.column_type)) === normalizeType(expected.type)
          && (actual.is_nullable === 'NO') === expected.notNull, 'COLUMN_DEFINITION_MISMATCH');
        const collation = / collate (\w+)/i.exec(expected.type)?.[1];
        if (collation) assert(actual.collation_name === collation, 'COLLATION_MISMATCH');
      }
    }
    const legacy = (await rows(sql`SELECT employee_number,identity_number,DATE_FORMAT(identity_expires_on,'%Y-%m-%d') AS identity_expires_on,full_name_en,annual_leave_opening_balance
      FROM employees WHERE id=${employeeId}`))[0];
    assert(legacy?.employee_number === marker && legacy.identity_number === marker && String(legacy.identity_expires_on) === '2028-02-29'
      && legacy.full_name_en === null && legacy.annual_leave_opening_balance === null, 'LEGACY_DATA_NOT_PRESERVED');
    report.preservation = { identityAndExpiryPreserved: true, missingEnglishAndBalanceRemainNull: true, syntheticEmployee: 1 };
    const oldNames = observedColumns.filter(row => row.table_name === 'employees' && ['residency_number', 'residency_expires_on'].includes(String(row.column_name)));
    assert(oldNames.length === 0, 'OLD_COLUMNS_REMAIN');
    const after = await inventory();
    assert(JSON.stringify(after.migrations) === JSON.stringify(previous), 'MIGRATION_HISTORY_CHANGED_EARLY');
    await connection.db.execute(sql`INSERT INTO __drizzle_migrations(hash,created_at) VALUES(${hash},${when})`);
    const completed = await inventory();
    assert(JSON.stringify(completed.migrations) === JSON.stringify([...previous, { hash, created_at: when }]), 'MIGRATION_RECORD_MISMATCH');
    report.appliedAndVerified = true;
    report.schema = { tables: 16, indexes: 42, foreignKeys: 13, employeeColumns: 48, branchColumns: 6, departmentColumns: 7,
      snapshotColumnsMatched: observedColumns.length, migrationRecords: 3 };
  } catch (error) { report.failure = safe(error); }
  finally {
    if (fixtureOwned) {
      try {
        await connection.transaction(async tx => {
          await tx.execute(sql`DELETE FROM employees WHERE id=${employeeId}`);
          await tx.execute(sql`DELETE FROM departments WHERE id=${departmentId}`);
          await tx.execute(sql`DELETE FROM branches WHERE id=${branchId}`);
        });
        const cleanup = await inventory();
        report.cleanup = { ...cleanup, passed: Object.values(cleanup.counts).every(value => value === 0) };
      } catch (error) { report.cleanup = { passed: false, failure: safe(error) }; }
    }
    await connection.close(); report.connectionClosed = true;
  }
}
try { await main(); } catch (error) { report.failure = safe(error); }
report.finishedAt = new Date().toISOString();
report.status = report.appliedAndVerified && (report.cleanup as { passed?: boolean } | undefined)?.passed && report.connectionClosed ? 'passed' : 'failed';
await writeFile(new URL('../docs/EMPLOYEE_EXPANSION_MIGRATION_TEST.json', import.meta.url), JSON.stringify(report, null, 2) + '\n');
console.info(JSON.stringify({ status: report.status, appliedStatements: report.appliedStatements,
  failure: report.failure, cleanup: (report.cleanup as { passed?: boolean } | undefined)?.passed }));
if (report.status !== 'passed') process.exitCode = 1;
