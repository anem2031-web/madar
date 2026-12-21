import { sql, type SQLWrapper } from 'drizzle-orm';

// A discriminated, two-column UNION ALL keeps independent one-to-many sets from multiplying.
// Text on every arm also gives mysql2 a single unambiguous decoder for nested JSON.
export function snapshotProjector<Row extends { kind: string; body: object }>() {
  return function project<K extends Row['kind']>(kind: K, fields: Record<keyof Extract<Row, {kind: K}>['body'], SQLWrapper>) {
    const pairs = Object.entries<SQLWrapper>(fields).map(([key, value]) => sql`${key}, ${value}`);
    return sql`SELECT ${kind} AS kind, CAST(JSON_OBJECT(${sql.join(pairs, sql`, `)}) AS CHAR CHARACTER SET utf8mb4) AS body`;
  };
}
