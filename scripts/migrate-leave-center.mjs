/** Explicit guarded migration0005 on madar only. Never invoked by application startup. */
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { sql } from 'drizzle-orm';
import { openDatabase } from '../server/core/database/connection.ts';

const apply = process.argv.includes('--apply');
const report = { database: 'madar', mode: apply ? 'apply' : 'preflight', startedAt: new Date().toISOString(),
  otherDatabasesTouched: false, globalSettingsChanged: false, checkSettingChanged: false, appliedStatements: [] };
class MigrationFailure extends Error {}
const check = (condition, reason) => { if (!condition) throw new MigrationFailure(reason); };
const digest = value => createHash('sha256').update(value).digest('hex');
const type = value => String(value).toLowerCase().replace(/ character set .*/, '').replace(/^boolean$/, 'tinyint(1)')
  .replace(/\b(int|tinyint|bigint|smallint)\(\d+\)/g, '$1');
const expression = value => String(value ?? '').toLowerCase().replace(/[\s`]/g, '');
const defaultValue = value => String(value).replace(/^'(.*)'$/s, '$1');
const migrationHash = '95b3b23f13854767771a4e5b20dc36b8434efe1bb2440dac6db66324251e715e';
const migrationWhen = 1796814307411;

async function main() {
  check(process.argv.slice(2).every(value => value === '--apply') && process.argv.slice(2).length <= 1, 'UNEXPECTED_ARGUMENT');
  const url = new URL(process.env.DATABASE_URL ?? '');
  check(url.protocol === 'mysql:' && url.pathname === '/madar' && !url.search && !url.hash, 'MADAR_DATABASE_REQUIRED');
  const base = JSON.parse(await readFile('database/migrations/meta/0004_snapshot.json', 'utf8'));
  const target = JSON.parse(await readFile('database/migrations/meta/0005_snapshot.json', 'utf8'));
  check(Object.keys(base.tables).length === 17 && !base.tables.leave_type_definitions
    && Object.keys(target.tables).length === 18 && !!target.tables.leave_type_definitions, 'UNEXPECTED_SNAPSHOTS');
  const journal = JSON.parse(await readFile('database/migrations/meta/_journal.json', 'utf8')).entries;
  check(journal.length === 6 && journal[5].tag === '0005_leave_type_definitions' && journal[5].when === migrationWhen, 'UNEXPECTED_JOURNAL');
  const expectedLedger = await Promise.all(journal.map(async entry => ({ hash: digest(await readFile(`database/migrations/${entry.tag}.sql`)), created_at: entry.when })));
  const source = await readFile('database/migrations/0005_leave_type_definitions.sql', 'utf8');
  check(digest(source) === migrationHash && expectedLedger[5].hash === migrationHash, 'MIGRATION_SOURCE_CHANGED');
  const statements = source.split('--> statement-breakpoint').map(value => value.trim()).filter(Boolean);
  check(statements.length === 5 && statements.every(value => (value.match(/;/g) ?? []).length === 1 && value.endsWith(';'))
    && statements[0].startsWith('CREATE TABLE `leave_type_definitions` (')
    && statements[1].startsWith('CREATE INDEX `ix_leave_types_created_by` ON `leave_type_definitions` ')
    && statements[2].startsWith('CREATE INDEX `ix_leave_types_updated_by` ON `leave_type_definitions` ')
    && statements[3].startsWith('ALTER TABLE `leave_type_definitions` ADD CONSTRAINT `fk_leave_types_created_by` ')
    && statements[4].startsWith('ALTER TABLE `leave_type_definitions` ADD CONSTRAINT `fk_leave_types_updated_by` ')
    && !/\bCHECK\s*\(|\bGLOBAL\b|(?:^|;)\s*(?:SET|USE|DROP|TRUNCATE|DELETE|UPDATE|INSERT)\b/im.test(source), 'UNEXPECTED_MIGRATION_SOURCE');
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
  function validate(actual, snapshot, tableCount, indexCount, foreignKeyCount) {
    check(JSON.stringify(actual.tables.map(row => row.name)) === JSON.stringify(Object.keys(snapshot.tables).sort()), 'TABLE_SET_MISMATCH');
    check(actual.tables.length === tableCount && new Set(actual.indexes.map(row => `${row.t}:${row.name}`)).size === indexCount
      && new Set(actual.foreignKeys.map(row => `${row.t}:${row.name}`)).size === foreignKeyCount, 'INVENTORY_MISMATCH');
    for (const [name, table] of Object.entries(snapshot.tables)) {
      const columns = actual.columns.filter(row => row.t === name);
      check(columns.length === Object.keys(table.columns).length, 'COLUMN_COUNT_MISMATCH');
      for (const column of Object.values(table.columns)) {
        const observed = columns.find(row => row.c === column.name);
        check(observed && type(observed.column_type) === type(column.type) && (observed.nullable === 'NO') === column.notNull, 'COLUMN_DEFINITION_MISMATCH');
        const collation = / collate (\w+)/i.exec(column.type)?.[1];
        if (collation) check(observed.collation_name === collation, 'COLLATION_MISMATCH');
        if (column.default !== undefined) check(defaultValue(observed.default_value) === defaultValue(column.default), 'COLUMN_DEFAULT_MISMATCH');
        if (column.generated) check(expression(observed.generated_expression) === expression(column.generated.as)
          && String(observed.extra).toLowerCase().includes(column.generated.type), 'GENERATED_COLUMN_MISMATCH');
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
    return { applicationTables: tableCount, indexesAndKeys: indexCount, foreignKeys: foreignKeyCount, matchedColumns: actual.columns.length };
  }
  const originalStructure = actual => JSON.stringify({
    tables: actual.tables.filter(row => Object.hasOwn(base.tables, row.name)),
    columns: actual.columns.filter(row => Object.hasOwn(base.tables, row.t)),
    indexes: actual.indexes.filter(row => Object.hasOwn(base.tables, row.t)),
    foreignKeys: actual.foreignKeys.filter(row => Object.hasOwn(base.tables, row.t)),
  });
  try {
    report.phase = 'database-and-tls-guard';
    check((await rows(sql`SELECT DATABASE() AS db`))[0]?.db === 'madar', 'DATABASE_GUARD');
    check((await rows(sql`SHOW STATUS LIKE 'Ssl_cipher'`)).some(row => row.Value), 'TLS_REQUIRED');
    report.phase = 'preflight';
    const beforeLedger = await ledgerRows(), before = await metadata();
    const alreadyApplied = matchesLedger(beforeLedger, expectedLedger);
    if (alreadyApplied) {
      report.before = validate(before, target, 18, 48, 17);
      report.status = 'already_applied'; report.ledger = beforeLedger; return;
    }
    check(matchesLedger(beforeLedger, expectedLedger.slice(0, 5)), 'PREVIOUS_LEDGER_MISMATCH');
    report.before = validate(before, base, 17, 45, 15);
    report.historicalLedger = beforeLedger;
    report.originalStructureHash = digest(originalStructure(before));
    report.migrationHash = migrationHash; report.migrationWhen = migrationWhen;
    report.tls = true;
    if (!apply) { report.status = 'ready'; return; }
    report.phase = 'apply-five-statements';
    check(JSON.stringify(await ledgerRows()) === JSON.stringify(beforeLedger), 'LEDGER_CHANGED_BEFORE_APPLY');
    for (const [position, statement] of statements.entries()) {
      report.currentStatement = position + 1;
      const scoped = statement.replaceAll('`leave_type_definitions`', '`madar`.`leave_type_definitions`')
        .replace('REFERENCES `users`', 'REFERENCES `madar`.`users`');
      await connection.db.execute(sql.raw(scoped));
      report.appliedStatements.push(position + 1);
    }
    report.phase = 'postflight-before-ledger';
    const after = await metadata();
    report.after = validate(after, target, 18, 48, 17);
    report.existingStructurePreserved = originalStructure(before) === originalStructure(after);
    check(report.existingStructurePreserved, 'EXISTING_STRUCTURE_CHANGED');
    check(Number((await rows(sql`SELECT COUNT(*) AS n FROM madar.leave_type_definitions`))[0]?.n) === 0, 'NEW_TABLE_NOT_EMPTY');
    check(JSON.stringify(await ledgerRows()) === JSON.stringify(beforeLedger), 'LEDGER_CHANGED_BEFORE_RECORD');
    report.phase = 'record-migration';
    await connection.transaction(async tx => {
      const observed = (await tx.execute(sql`SELECT id,hash,created_at FROM madar.__drizzle_migrations ORDER BY created_at,id FOR UPDATE`))[0]
        .map(row => ({ id: String(row.id), hash: String(row.hash), created_at: Number(row.created_at) }));
      check(JSON.stringify(observed) === JSON.stringify(beforeLedger), 'LEDGER_CHANGED_DURING_RECORD');
      await tx.execute(sql`INSERT INTO madar.__drizzle_migrations(hash,created_at) VALUES(${migrationHash},${migrationWhen})`);
    });
    report.phase = 'final-verification';
    const finalLedger = await ledgerRows();
    check(matchesLedger(finalLedger, expectedLedger) && JSON.stringify(finalLedger.slice(0, 5)) === JSON.stringify(beforeLedger), 'FINAL_LEDGER_MISMATCH');
    report.final = validate(await metadata(), target, 18, 48, 17);
    report.ledger = finalLedger; report.newTableEmpty = true; report.status = 'applied';
  } finally { await connection.close(); report.connectionClosed = true; }
}
try { await main(); }
catch (error) {
  report.status = 'failed'; report.failure = error instanceof MigrationFailure ? error.message : 'MIGRATION_OPERATION_FAILED';
  process.exitCode = 1;
}
report.finishedAt = new Date().toISOString();
await writeFile(apply ? 'docs/LEAVE_CENTER_PRODUCTION_APPLICATION.json' : 'docs/LEAVE_CENTER_PRODUCTION_PREFLIGHT.json', JSON.stringify(report, null, 2) + '\n');
console.info(JSON.stringify({ status: report.status, phase: report.phase, before: report.before, final: report.final,
  appliedStatements: report.appliedStatements, failure: report.failure, connectionClosed: report.connectionClosed }));
