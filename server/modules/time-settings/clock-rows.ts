import { getTableColumns, sql } from 'drizzle-orm';
import { operationalDayVersions as versions } from '../../../database/schema/time-settings.ts';
import { snapshotProjector } from '../../core/database/snapshot-row.ts';
import { riyadhNow, shiftDate } from '../../core/operational-day/index.ts';

export type ClockRow =
  | { kind: 'clock'; body: typeof versions.$inferSelect }
  | { kind: 'revision'; body: { revision: number } };

const project = snapshotProjector<ClockRow>();

export function clockRows(now: Date, includeNext = true) {
  const date = riyadhNow(now).date;
  const previous = shiftDate(date, -1);
  const fields = project('clock', getTableColumns(versions));
  // At most three applicable dates: today, yesterday, and the predecessor used by a legacy boundary.
  // The global revision is independent of the effective date, including future changes.
  const parts = [
    sql`(${project('revision', { revision: versions.revision })} FROM ${versions} ORDER BY ${versions.revision} DESC LIMIT 1)`,
    ...[date, previous].map(day => sql`(${fields} FROM ${versions}
      WHERE ${versions.effectiveDate} = ${day} ORDER BY ${versions.revision} DESC LIMIT 1)`),
    sql`(${fields} FROM ${versions} WHERE ${versions.effectiveDate} < ${previous}
      ORDER BY ${versions.effectiveDate} DESC, ${versions.revision} DESC LIMIT 1)`,
  ];
  if (includeNext) parts.push(
    sql`(${fields} FROM ${versions} WHERE ${versions.effectiveDate} =
      (SELECT MIN(${versions.effectiveDate}) FROM ${versions} WHERE ${versions.effectiveDate} > ${date})
      ORDER BY ${versions.revision} DESC LIMIT 1)`,
  );
  return parts;
}
