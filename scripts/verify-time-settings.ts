/** Optional, rollback-only probe for an empty madartest already migrated to 0008. Never run by startup or Vitest. */
import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import snapshot from '../database/migrations/meta/0008_snapshot.json' with { type: 'json' };
import journal from '../database/migrations/meta/_journal.json' with { type: 'json' };
import { operationalDayVersions, roles, users } from '../database/schema/index.ts';
import { openDatabase } from '../server/core/database/connection.ts';
import type { DatabaseConnection, DatabaseTransaction } from '../server/core/database/connection.ts';
import { conversionVersion, shiftDate } from '../server/core/operational-day/index.ts';
import { sqlUtc } from '../server/modules/auth/repository.ts';
import { createTimeSettingsStore, timeSettingsQueries } from '../server/modules/time-settings/repository.ts';
import type { TimeVersion } from '../shared/time-settings/contracts.ts';

type Row = Record<string, unknown>;
class ProbeFailure extends Error {}
function check(value: unknown, code: string): asserts value {
  if (!value) throw new ProbeFailure(code);
}
const tables = Object.keys(snapshot.tables).sort();
const rows = async (db: DatabaseTransaction | DatabaseConnection['db'], query: SQL) =>
  (await db.execute(query))[0] as unknown as Row[];

async function checkEmpty(db: DatabaseTransaction | DatabaseConnection['db']) {
  const counts = await rows(db, sql.join(tables.map(table =>
    sql`SELECT EXISTS(SELECT 1 FROM madartest.${sql.identifier(table)}) AS occupied`), sql` UNION ALL `));
  check(counts.length === tables.length && counts.every(row => Number(row.occupied) === 0), 'TEST_DATABASE_NOT_EMPTY');
}

async function preflight(tx: DatabaseTransaction) {
  check((await rows(tx, sql`SELECT DATABASE() AS db`))[0]?.db === 'madartest', 'TEST_DATABASE_ONLY');
  check((await rows(tx, sql`SHOW STATUS LIKE 'Ssl_cipher'`)).some(row => typeof row.Value === 'string' && row.Value), 'TLS_REQUIRED');
  const actual = await rows(tx, sql`SELECT hash, created_at FROM madartest.__drizzle_migrations ORDER BY created_at, id`);
  check(actual.length === 9 && journal.entries.length === 9, 'MIGRATION_COUNT');
  for (const [i, entry] of journal.entries.entries()) {
    check(entry.idx === i && /^\d{4}_[a-z_]+$/.test(entry.tag), 'MIGRATION_TAG');
    const bytes = await readFile(new URL('../database/migrations/' + entry.tag + '.sql', import.meta.url));
    const hash = createHash('sha256').update(bytes).digest('hex');
    check(actual[i].hash === hash && Number(actual[i].created_at) === entry.when, 'MIGRATION_MISMATCH');
  }
  const names = (await rows(tx, sql`SELECT TABLE_NAME AS name FROM information_schema.TABLES
    WHERE TABLE_SCHEMA='madartest' AND TABLE_TYPE='BASE TABLE' AND TABLE_NAME<>'__drizzle_migrations'`)).map(r => r.name).sort();
  check(tables.length === 19 && JSON.stringify(names) === JSON.stringify(tables), 'TABLE_SET_MISMATCH');
  const table = snapshot.tables.operational_day_versions;
  const columns = await rows(tx, sql`SELECT COLUMN_NAME AS col, COLUMN_TYPE AS kind, IS_NULLABLE AS nullable,
    COLLATION_NAME AS collation_name, COLUMN_DEFAULT AS value_default, EXTRA AS extra FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA='madartest' AND TABLE_NAME='operational_day_versions'`);
  check(columns.length === 14, 'COLUMN_COUNT');
  for (const col of Object.values(table.columns)) {
    const value = columns.find(r => r.col === col.name);
    const kind = String(value?.kind).toLowerCase().replace(/^(smallint|int)\(\d+\)/, '$1');
    check(value && kind === col.type.split(' character set ')[0] && value.collation_name === (col.type.split(' collate ')[1] ?? null)
      && value.nullable === (col.notNull ? 'NO' : 'YES') && value.value_default === null && value.extra === '', 'COLUMN_MISMATCH');
  }
  const indexes = await rows(tx, sql`SELECT INDEX_NAME AS idx, SEQ_IN_INDEX AS position_in_index, COLUMN_NAME AS col,
    NON_UNIQUE AS non_unique, SUB_PART AS prefix_size, IS_VISIBLE AS visible FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA='madartest' AND TABLE_NAME='operational_day_versions' ORDER BY INDEX_NAME, SEQ_IN_INDEX`);
  const primary = { name: 'PRIMARY', isUnique: true, columns: ['id'] };
  check(new Set(indexes.map(r => r.idx)).size === 5, 'INDEX_COUNT');
  for (const index of [primary, ...Object.values(table.indexes)]) {
    const parts = indexes.filter(r => r.idx === index.name);
    check(parts.length === index.columns.length && parts.every((r, i) => r.col === index.columns[i]
      && Number(r.position_in_index) === i + 1 && Number(r.non_unique) === Number(!index.isUnique)
      && r.prefix_size === null && r.visible === 'YES'), 'INDEX_MISMATCH');
  }
  const links = await rows(tx, sql`SELECT k.CONSTRAINT_NAME AS fk, k.COLUMN_NAME AS col, k.REFERENCED_TABLE_SCHEMA AS ref_schema,
    k.REFERENCED_TABLE_NAME AS ref_table, k.REFERENCED_COLUMN_NAME AS ref_col, r.UPDATE_RULE AS upd, r.DELETE_RULE AS del
    FROM information_schema.KEY_COLUMN_USAGE k INNER JOIN information_schema.REFERENTIAL_CONSTRAINTS r
      ON r.CONSTRAINT_SCHEMA=k.CONSTRAINT_SCHEMA AND r.TABLE_NAME=k.TABLE_NAME AND r.CONSTRAINT_NAME=k.CONSTRAINT_NAME
    WHERE k.CONSTRAINT_SCHEMA='madartest' AND k.TABLE_NAME='operational_day_versions'`);
  check(links.length === 2, 'FOREIGN_KEY_COUNT');
  for (const key of Object.values(table.foreignKeys)) {
    check(links.some(r => r.fk === key.name && r.col === key.columnsFrom[0] && r.ref_schema === 'madartest'
      && r.ref_table === key.tableTo && r.ref_col === key.columnsTo[0] && r.upd === 'RESTRICT' && r.del === 'RESTRICT'), 'FOREIGN_KEY_MISMATCH');
  }
  await checkEmpty(tx);
}

async function exercise(connection: DatabaseConnection, tx: DatabaseTransaction) {
  const roleId = randomUUID(), createdBy = randomUUID(), now = new Date(), stamp = sqlUtc(now);
  const username = 'probe-' + randomUUID();
  await tx.insert(roles).values({ id: roleId, name: 'Synthetic', code: 'probe', createdAt: stamp, updatedAt: stamp });
  await tx.insert(users).values({ id: createdBy, roleId, username, passwordHash: 'invalid', accountStatus: 'disabled',
    mustChangePassword: true, createdAt: stamp, updatedAt: stamp });
  const originals: TimeVersion[] = Array.from({ length: 900 }, (_, i) => {
    const date = shiftDate('2025-01-01', i);
    return { id: randomUUID(), revision: i + 1, effectiveDate: date, startMinute: 270, endMinute: null, timeZone: 'Asia/Riyadh',
      calendarKind: 'hijri', inputCalendar: 'gregorian', inputDate: date, conversionVersion,
      basisRef: null, supersedesId: null, createdBy, createdAt: now.toISOString() };
  });
  const corrections = originals.slice(0, 100).map((row, i) =>
    ({ ...row, id: randomUUID(), revision: 901 + i, supersedesId: row.id, startMinute: 300, endMinute: 120 }));
  const fixture = [...originals, ...corrections.slice(0, 99)].map(v => ({ ...v, createdAt: stamp }));
  for (let i = 0; i < fixture.length; i += 100) await tx.insert(operationalDayVersions).values(fixture.slice(i, i + 100));

  // Every write including the store's insert uses this one uncommitted transaction.
  const store = createTimeSettingsStore({ ...connection, transaction: async work => work(tx) });
  const date = originals[99].effectiveDate, previous = originals[98].effectiveDate;
  await store.transaction(async repo => {
    check(await repo.insertVersion(corrections[99]) && await repo.getLatestRevision() === 1000, 'APPEND');
    for (const rev of [999, 1000]) {
      const expected = rev === 999 ? originals[99] : corrections[99];
      const current = await repo.getEffectiveVersion(date, rev);
      check(current?.id === expected.id && current.createdAt === expected.createdAt
        && current.endMinute === expected.endMinute, 'EFFECTIVE_VERSION');
      const next = await repo.getNextVersion(previous, rev);
      check(next?.id === expected.id && next.endMinute === expected.endMinute, 'NEXT_VERSION');
      const entries = await repo.listVersions(101, 26, rev);
      check(entries.length === 26 && entries[0].id === originals[99].id && entries[0].createdByName === username
        && entries[0].endMinute === null && entries[0].superseded === (rev === 1000), 'HISTORY');
    }
  });
  const queries = timeSettingsQueries(tx);
  const plans: Record<string, unknown> = {};
  for (const [name, query] of Object.entries({ latest: queries.latest(), effective: queries.effective(date, 1000),
    next: queries.next(previous, 1000), history: queries.history(101, 26, 1000) })) {
    const plan = await rows(tx, sql`EXPLAIN ${query.getSQL()}`);
    check(plan.length > 0, 'EXPLAIN_EMPTY');
    plans[name] = plan.map(row => ({ operator: row.id, access: row['access object'] }));
  }
  return plans;
}

async function main() {
  const source = process.env.MADAR_TEST_DATABASE_URL;
  check(source && process.argv.length === 2, 'EXPLICIT_TEST_DATABASE_REQUIRED');
  const url = new URL(source);
  check(url.protocol === 'mysql:' && url.pathname === '/madartest' && !url.search && !url.hash, 'TEST_DATABASE_ONLY');
  const connection = openDatabase(source, process.env.MADAR_TEST_DATABASE_TLS_CA_PEM);
  const rollback = new Error('Expected rollback');
  let plans;
  try {
    try {
      await connection.transaction(async tx => {
        await preflight(tx);
        plans = await exercise(connection, tx);
        throw rollback;
      });
    } catch (error) {
      if (error !== rollback) throw error;
    }
    check(plans, 'PROBE_INCOMPLETE');
    await checkEmpty(connection.db);
    console.log(JSON.stringify({ passed: true, syntheticVersions: 1000, corrections: 100, rolledBack: true, plans }));
  } finally { await connection.close(); }
}

main().catch(error => {
  console.error(error instanceof ProbeFailure ? error.message : 'TIME_SETTINGS_PROBE_FAILED');
  process.exitCode = 1;
});
