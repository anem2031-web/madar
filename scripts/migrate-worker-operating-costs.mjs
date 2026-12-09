/** Explicit migration0006 on madar only. Default is read-only; never invoked at startup. */
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { sql } from 'drizzle-orm';
import { openDatabase } from '../server/core/database/connection.ts';

const apply = process.argv.includes('--apply');
const report = { database: 'madar', mode: apply ? 'apply' : 'preflight', startedAt: new Date().toISOString(),
  otherDatabasesTouched: false, globalSettingsChanged: false, checkSettingChanged: false,
  employeeDataRead: false, employeeDataWritten: false, appliedStatements: [] };
class MigrationFailure extends Error {}
const check = (condition, reason) => { if (!condition) throw new MigrationFailure(reason); };
const digest = value => createHash('sha256').update(value).digest('hex');
const type = value => String(value).toLowerCase().replace(/ character set .*/, '').replace(/^boolean$/, 'tinyint(1)')
  .replace(/\b(int|tinyint|bigint|smallint)\(\d+\)/g, '$1');
const expression = value => String(value ?? '').toLowerCase().replace(/[\s`]/g, '');
const defaultValue = value => String(value).replace(/^'(.*)'$/s, '$1');
const migrationHash = 'b9b9595deeaf6f7a6ba8fd524b8032660ebd98b3b849319679ca218b868e26e5';
const migrationWhen = 1796820080623;
const addedColumns = ['medical_insurance_annual_cost', 'end_of_service_annual_cost', 'residency_annual_cost',
  'housing_daily_cost', 'social_insurance_daily_cost'];

async function main() {
  report.phase = 'source-guards';
  check(process.argv.slice(2).every(value => value === '--apply') && process.argv.slice(2).length <= 1, 'UNEXPECTED_ARGUMENT');
  const url = new URL(process.env.DATABASE_URL ?? '');
  check(url.protocol === 'mysql:' && url.pathname === '/madar' && !url.search && !url.hash, 'MADAR_DATABASE_REQUIRED');
  const base = JSON.parse(await readFile('database/migrations/meta/0005_snapshot.json', 'utf8'));
  const target = JSON.parse(await readFile('database/migrations/meta/0006_snapshot.json', 'utf8'));
  const tableNames = Object.keys(base.tables).sort();
  check(tableNames.length === 18 && JSON.stringify(tableNames) === JSON.stringify(Object.keys(target.tables).sort()), 'UNEXPECTED_SNAPSHOTS');
  for (const name of tableNames) {
    const before = base.tables[name], after = target.tables[name];
    if (name !== 'employees') check(JSON.stringify(before) === JSON.stringify(after), 'UNRELATED_SNAPSHOT_CHANGED');
    else {
      check(Object.keys(before.columns).length === 48 && Object.keys(after.columns).length === 53, 'EMPLOYEE_SNAPSHOT_COUNT');
      check(JSON.stringify(before) === JSON.stringify({ ...after, columns: Object.fromEntries(
        Object.entries(after.columns).filter(([column]) => !addedColumns.includes(column))) }), 'EXISTING_EMPLOYEE_SNAPSHOT_CHANGED');
      for (const column of addedColumns) {
        const observed = after.columns[column];
        check(!before.columns[column] && observed?.type === 'decimal(12,2)' && observed.notNull === false
          && observed.default === undefined && observed.generated === undefined, 'COST_SNAPSHOT_MISMATCH');
      }
    }
  }
  const journal = JSON.parse(await readFile('database/migrations/meta/_journal.json', 'utf8')).entries;
  check(journal.length === 7 && journal[6].idx === 6 && journal[6].tag === '0006_employee_operating_costs'
    && journal[6].when === migrationWhen, 'UNEXPECTED_JOURNAL');
  const expectedLedger = await Promise.all(journal.map(async entry => ({ hash: digest(await readFile(`database/migrations/${entry.tag}.sql`)), created_at: entry.when })));
  const source = await readFile('database/migrations/0006_employee_operating_costs.sql', 'utf8');
  check(digest(source) === migrationHash && expectedLedger[6].hash === migrationHash, 'MIGRATION_SOURCE_CHANGED');
  const statements = source.split('--> statement-breakpoint').map(value => value.trim()).filter(Boolean);
  check(statements.length === 5 && statements.every((value, index) => value === `ALTER TABLE \`employees\` ADD \`${addedColumns[index]}\` decimal(12,2);`),
    'UNEXPECTED_MIGRATION_SOURCE');
  const connection = openDatabase(url.href);
  const rows = async query => (await connection.db.execute(query))[0];
  const ledgerRows = async () => (await rows(sql`SELECT id,hash,created_at FROM madar.__drizzle_migrations ORDER BY created_at,id`))
    .map(row => ({ id: String(row.id), hash: String(row.hash), created_at: Number(row.created_at) }));
  const matchesLedger = (actual, expected) => JSON.stringify(actual.map(({ hash, created_at }) => ({ hash, created_at }))) === JSON.stringify(expected);
  async function metadata() {
    return {
      tables: await rows(sql`SELECT TABLE_NAME AS name,ENGINE AS engine,TABLE_COLLATION AS table_collation
        FROM information_schema.TABLES WHERE TABLE_SCHEMA='madar' AND TABLE_TYPE='BASE TABLE' AND TABLE_NAME<>'__drizzle_migrations' ORDER BY TABLE_NAME`),
      columns: await rows(sql`SELECT TABLE_NAME AS t,COLUMN_NAME AS c,COLUMN_TYPE AS column_type,IS_NULLABLE AS nullable,
        COLLATION_NAME AS collation_name,COLUMN_DEFAULT AS default_value,GENERATION_EXPRESSION AS generated_expression,EXTRA AS extra
        FROM information_schema.COLUMNS WHERE TABLE_SCHEMA='madar' AND TABLE_NAME<>'__drizzle_migrations' ORDER BY TABLE_NAME,ORDINAL_POSITION`),
      indexes: await rows(sql`SELECT TABLE_NAME AS t,INDEX_NAME AS name,COLUMN_NAME AS c,SEQ_IN_INDEX AS seq,
        NON_UNIQUE AS non_unique,INDEX_TYPE AS kind,SUB_PART AS sub_part,IS_VISIBLE AS visible
        FROM information_schema.STATISTICS WHERE TABLE_SCHEMA='madar' AND TABLE_NAME<>'__drizzle_migrations' ORDER BY TABLE_NAME,INDEX_NAME,SEQ_IN_INDEX`),
      foreignKeys: await rows(sql`SELECT k.TABLE_NAME AS t,k.CONSTRAINT_NAME AS name,k.COLUMN_NAME AS c,k.ORDINAL_POSITION AS seq,
        k.REFERENCED_TABLE_SCHEMA AS target_schema,k.REFERENCED_TABLE_NAME AS target_table,k.REFERENCED_COLUMN_NAME AS target_column,
        r.UPDATE_RULE AS on_update,r.DELETE_RULE AS on_delete FROM information_schema.KEY_COLUMN_USAGE k
        JOIN information_schema.REFERENTIAL_CONSTRAINTS r ON r.CONSTRAINT_SCHEMA=k.CONSTRAINT_SCHEMA AND r.CONSTRAINT_NAME=k.CONSTRAINT_NAME AND r.TABLE_NAME=k.TABLE_NAME
        WHERE k.CONSTRAINT_SCHEMA='madar' AND k.REFERENCED_TABLE_NAME IS NOT NULL ORDER BY k.TABLE_NAME,k.CONSTRAINT_NAME,k.ORDINAL_POSITION`),
    };
  }
  function validate(actual, snapshot, matchedColumns) {
    check(JSON.stringify(actual.tables.map(row => row.name)) === JSON.stringify(Object.keys(snapshot.tables).sort()), 'TABLE_SET_MISMATCH');
    check(actual.tables.length === 18 && actual.columns.length === matchedColumns
      && new Set(actual.indexes.map(row => `${row.t}:${row.name}`)).size === 48
      && new Set(actual.foreignKeys.map(row => `${row.t}:${row.name}`)).size === 17, 'INVENTORY_MISMATCH');
    for (const [name, table] of Object.entries(snapshot.tables)) {
      const columns = actual.columns.filter(row => row.t === name);
      check(columns.length === Object.keys(table.columns).length, 'COLUMN_COUNT_MISMATCH');
      for (const column of Object.values(table.columns)) {
        const observed = columns.find(row => row.c === column.name);
        check(observed && type(observed.column_type) === type(column.type) && (observed.nullable === 'NO') === column.notNull, 'COLUMN_DEFINITION_MISMATCH');
        const collation = / collate (\w+)/i.exec(column.type)?.[1];
        if (collation) check(observed.collation_name === collation, 'COLLATION_MISMATCH');
        if (column.default !== undefined) check(defaultValue(observed.default_value) === defaultValue(column.default), 'COLUMN_DEFAULT_MISMATCH');
        else check(observed.default_value === null, 'UNEXPECTED_COLUMN_DEFAULT');
        if (column.generated) check(expression(observed.generated_expression) === expression(column.generated.as)
          && String(observed.extra).toLowerCase().includes(column.generated.type), 'GENERATED_COLUMN_MISMATCH');
        else check(!expression(observed.generated_expression), 'UNEXPECTED_GENERATED_EXPRESSION');
      }
      const indexes = Object.values(table.indexes).map(index => ({ name: index.name, columns: index.columns, unique: index.isUnique }));
      const primary = Object.values(table.compositePrimaryKeys)[0];
      if (primary) indexes.push({ name: 'PRIMARY', columns: primary.columns, unique: true });
      check(new Set(actual.indexes.filter(row => row.t === name).map(row => row.name)).size === indexes.length, 'TABLE_INDEX_COUNT_MISMATCH');
      for (const index of indexes) {
        const found = actual.indexes.filter(row => row.t === name && row.name === index.name);
        check(found.length === index.columns.length && found.every((row, position) => row.c === index.columns[position]
          && Number(row.seq) === position + 1 && Number(row.non_unique) === Number(!index.unique)
          && row.kind === 'BTREE' && row.sub_part === null && row.visible === 'YES'), 'INDEX_DEFINITION_MISMATCH');
      }
      check(new Set(actual.foreignKeys.filter(row => row.t === name).map(row => row.name)).size === Object.keys(table.foreignKeys).length, 'TABLE_FOREIGN_KEY_COUNT_MISMATCH');
      for (const key of Object.values(table.foreignKeys)) {
        const found = actual.foreignKeys.filter(row => row.t === name && row.name === key.name);
        check(found.length === key.columnsFrom.length && found.every((row, position) => row.c === key.columnsFrom[position]
          && Number(row.seq) === position + 1 && row.target_schema === 'madar' && row.target_table === key.tableTo
          && row.target_column === key.columnsTo[position] && String(row.on_update).toLowerCase() === key.onUpdate
          && String(row.on_delete).toLowerCase() === key.onDelete), 'FOREIGN_KEY_DEFINITION_MISMATCH');
      }
    }
    return { applicationTables: 18, indexesAndKeys: 48, foreignKeys: 17, matchedColumns };
  }
  const originalStructure = actual => JSON.stringify({ ...actual,
    columns: actual.columns.filter(row => row.t !== 'employees' || !addedColumns.includes(row.c)),
  });
  function validateCostColumns(actual) {
    const columns = actual.columns.filter(row => row.t === 'employees');
    check(JSON.stringify(columns.slice(-5).map(row => row.c)) === JSON.stringify(addedColumns), 'COST_COLUMNS_NOT_APPENDED');
    check(columns.slice(-5).every(row => type(row.column_type) === 'decimal(12,2)' && row.nullable === 'YES'
      && row.default_value === null && row.collation_name === null && !expression(row.generated_expression) && !row.extra), 'COST_COLUMN_DEFINITION_MISMATCH');
  }
  try {
    report.phase = 'database-and-tls-guard';
    check((await rows(sql`SELECT DATABASE() AS db`))[0]?.db === 'madar', 'DATABASE_GUARD');
    check((await rows(sql`SHOW STATUS LIKE 'Ssl_cipher'`)).some(row => row.Value), 'TLS_REQUIRED');
    report.tls = true; report.migrationHash = migrationHash; report.migrationWhen = migrationWhen;
    report.phase = 'preflight';
    const beforeLedger = await ledgerRows(), before = await metadata();
    if (matchesLedger(beforeLedger, expectedLedger)) {
      report.before = validate(before, target, 198); validateCostColumns(before);
      report.status = 'already_applied'; report.ledger = beforeLedger; return;
    }
    check(matchesLedger(beforeLedger, expectedLedger.slice(0, 6)), 'PREVIOUS_LEDGER_MISMATCH');
    report.before = validate(before, base, 193);
    report.historicalLedger = beforeLedger; report.originalStructureHash = digest(originalStructure(before));
    if (!apply) { report.status = 'ready'; return; }
    report.phase = 'apply-five-statements';
    check(JSON.stringify(await ledgerRows()) === JSON.stringify(beforeLedger), 'LEDGER_CHANGED_BEFORE_APPLY');
    check(JSON.stringify(await metadata()) === JSON.stringify(before), 'STRUCTURE_CHANGED_BEFORE_APPLY');
    for (const [position, statement] of statements.entries()) {
      report.currentStatement = position + 1;
      await connection.db.execute(sql.raw(statement.replace('ALTER TABLE `employees`', 'ALTER TABLE `madar`.`employees`')));
      report.appliedStatements.push(position + 1);
    }
    report.phase = 'postflight-before-ledger';
    const after = await metadata();
    report.after = validate(after, target, 198); validateCostColumns(after);
    report.existingStructurePreserved = originalStructure(before) === originalStructure(after);
    check(report.existingStructurePreserved, 'EXISTING_STRUCTURE_CHANGED');
    check(JSON.stringify(await ledgerRows()) === JSON.stringify(beforeLedger), 'LEDGER_CHANGED_BEFORE_RECORD');
    report.phase = 'record-migration';
    await connection.transaction(async tx => {
      const observed = (await tx.execute(sql`SELECT id,hash,created_at FROM madar.__drizzle_migrations ORDER BY created_at,id FOR UPDATE`))[0]
        .map(row => ({ id: String(row.id), hash: String(row.hash), created_at: Number(row.created_at) }));
      check(JSON.stringify(observed) === JSON.stringify(beforeLedger), 'LEDGER_CHANGED_DURING_RECORD');
      await tx.execute(sql`INSERT INTO madar.__drizzle_migrations(hash,created_at) VALUES(${migrationHash},${migrationWhen})`);
    });
    report.phase = 'final-verification';
    const finalLedger = await ledgerRows(), final = await metadata();
    check(matchesLedger(finalLedger, expectedLedger) && JSON.stringify(finalLedger.slice(0, 6)) === JSON.stringify(beforeLedger), 'FINAL_LEDGER_MISMATCH');
    report.final = validate(final, target, 198); validateCostColumns(final);
    check(originalStructure(final) === originalStructure(before), 'FINAL_EXISTING_STRUCTURE_CHANGED');
    report.ledger = finalLedger; report.status = 'applied';
  } finally { await connection.close(); report.connectionClosed = true; }
}
try { await main(); }
catch (error) {
  report.status = 'failed'; report.failure = error instanceof MigrationFailure ? error.message : 'MIGRATION_OPERATION_FAILED';
  process.exitCode = 1;
}
report.finishedAt = new Date().toISOString();
await writeFile(apply ? 'docs/WORKER_OPERATING_COST_PRODUCTION_APPLICATION.json' : 'docs/WORKER_OPERATING_COST_PRODUCTION_PREFLIGHT.json', JSON.stringify(report, null, 2) + '\n');
console.info(JSON.stringify({ status: report.status, phase: report.phase, before: report.before, final: report.final,
  appliedStatements: report.appliedStatements, failure: report.failure, connectionClosed: report.connectionClosed }));
