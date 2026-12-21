import { inArray, sql, type SQL } from 'drizzle-orm';
import { statusChanges, restSchedules, servicePeriods, priorBookings, leaveOpenings, leaveHistory } from '../../../database/schema/employee-leave.ts';
import { snapshotProjector } from '../../core/database/snapshot-row.ts';
import { clockRows, type ClockRow } from '../time-settings/clock-rows.ts';
import { blankLeave, type Booking, type LeaveClock, type LeaveData, type Revision, type Section } from '../../../shared/employees/leave-data.ts';
import type { DatabaseTransaction } from '../../core/database/connection.ts';
import { riyadhNow, shiftDate } from '../../core/operational-day/index.ts';
import { currentSettings } from '../../core/operational-day/timeline.ts';
import { readVersion } from '../time-settings/repository.ts';

type VersionRow = Extract<ClockRow, { kind: 'clock' }>['body'];
type SnapshotRow =
  | ClockRow
  | { kind: 'status'; body: LeaveData['status'][number] }
  | { kind: 'service'; body: LeaveData['service'][number] }
  | { kind: 'rest'; body: LeaveData['rest'][number] }
  | { kind: 'opening'; body: Omit<LeaveData['opening'], 'amount' | 'bookings'> }
  | { kind: 'booking'; body: Booking & { referenceKey: string } }
  | { kind: 'history'; body: Revision };

export type LeaveSnapshot = { clock: LeaveClock; data: LeaveData; history: Revision[] };

const project = snapshotProjector<SnapshotRow>();

function employeeRows(id: string, sections: Section[]) {
  const queries: SQL[] = [
    sql`${project('status', { start: statusChanges.start, status: statusChanges.status, reference: statusChanges.reference })}
      FROM ${statusChanges} WHERE ${statusChanges.employeeId} = ${id}`,
    sql`${project('service', { start: servicePeriods.start, end: servicePeriods.end, reference: servicePeriods.reference })}
      FROM ${servicePeriods} WHERE ${servicePeriods.employeeId} = ${id}`,
    sql`${project('rest', { start: restSchedules.start, end: restSchedules.end, days: restSchedules.days, reason: restSchedules.reason })}
      FROM ${restSchedules} WHERE ${restSchedules.employeeId} = ${id}`,
    sql`${project('opening', { mode: leaveOpenings.mode, through: leaveOpenings.through, reference: leaveOpenings.reference,
      matched: leaveOpenings.matched, sources: leaveOpenings.sources })}
      FROM ${leaveOpenings} WHERE ${leaveOpenings.employeeId} = ${id}`,
    sql`${project('booking', { referenceKey: priorBookings.referenceKey, reference: priorBookings.reference, start: priorBookings.start,
      end: priorBookings.end, days: sql`CAST(${priorBookings.days} AS CHAR)`, included: priorBookings.included })}
      FROM ${priorBookings} WHERE ${priorBookings.employeeId} = ${id}`,
  ];
  if (sections.length) queries.push(sql`${project('history', { section: leaveHistory.section, version: leaveHistory.version,
    actorId: leaveHistory.actorId, createdAt: leaveHistory.createdAt, reason: leaveHistory.reason,
    before: leaveHistory.before, after: leaveHistory.after })}
    FROM ${leaveHistory} WHERE ${leaveHistory.employeeId} = ${id} AND ${inArray(leaveHistory.section, sections)}`);
  return queries;
}

export function buildSnapshotQuery(tx: Pick<DatabaseTransaction,'select'>, now: Date | null, id?: string, sections: Section[] = [], employee?: SQL) {
  const parts = now ? clockRows(now) : [];
  if (employee) parts.push(employee);
  if (id) parts.push(...employeeRows(id, sections));
  if (!parts.length) throw new Error('Missing leave query scope.');
  return tx.select({ kind: sql<string>`snapshot_rows.kind`, body: sql<string>`snapshot_rows.body` })
    .from(sql`(${sql.join(parts,sql` UNION ALL `)}) AS snapshot_rows`);
}

async function resolveClock(rows: VersionRow[], revision: number, now: Date): Promise<LeaveClock> {
  const sorted = rows.sort((a,b) => a.effectiveDate.localeCompare(b.effectiveDate));
  const state = await currentSettings({
    async getEffectiveVersion(date) {
      const row = sorted.findLast(item => item.effectiveDate <= date);
      return row ? readVersion(row) : null;
    },
    async getNextVersion(date) {
      const row = sorted.find(item => item.effectiveDate > date);
      return row ? readVersion(row) : null;
    },
  }, revision, now);
  const next = state.nextBoundaryAt;
  const asOf = state.outsideWorkday && next ? shiftDate(riyadhNow(new Date(next)).date, -1) : state.workday;
  return { day: state.workday, asOf, next, revision: state.revision };
}

type ResultRow = { kind: string; body: string };

export function decodeSnapshot(rows: ResultRow[], amount: string | null) {
  const data = blankLeave(amount), history: Revision[] = [], times: VersionRow[] = [];
  const bookings: (Booking & {referenceKey: string})[] = [];
  let revision = 0, hasOpening = false;
  for (const raw of rows) {
    const row = {kind: raw.kind, body: JSON.parse(raw.body)} as SnapshotRow;
    switch (row.kind) {
      case 'revision':
        revision = row.body.revision;
        if (!Number.isInteger(revision) || revision < 1 || revision > 0xffff_ffff) throw new Error('Invalid clock revision.');
        break;
      case 'clock': times.push(row.body); break;
      case 'status': data.status.push(row.body); break;
      case 'service': data.service.push(row.body); break;
      case 'rest': data.rest.push(row.body); break;
      case 'opening':
        hasOpening = true;
        data.opening = {...row.body, matched: Boolean(row.body.matched), amount, bookings: []};
        break;
      case 'booking': bookings.push(row.body); break;
      case 'history':
        history.push({...row.body, createdAt: new Date(row.body.createdAt.replace(' ', 'T') + 'Z').toISOString()});
        break;
      default: throw new Error('Unexpected leave snapshot row.');
    }
  }
  const byStart = (a: {start:string}, b: {start:string}) => a.start.localeCompare(b.start);
  data.status.sort(byStart);
  data.service.sort(byStart);
  data.rest.sort((a,b)=>byStart(a,b) || Number(!!a.end)-Number(!!b.end));
  history.sort((a,b)=>b.version-a.version || a.section.localeCompare(b.section));
  if (hasOpening) data.opening.bookings = bookings
    .sort((a,b)=>Buffer.compare(Buffer.from(a.referenceKey), Buffer.from(b.referenceKey)))
    .map(({referenceKey: _key, ...booking})=>({...booking,included:Boolean(booking.included)}));
  return { times, revision, data, history };
}

export async function readSnapshot(rows: ResultRow[], now: Date, amount: string | null): Promise<LeaveSnapshot> {
  const { times, revision, data, history } = decodeSnapshot(rows, amount);
  return { clock: await resolveClock(times, revision, now), data, history };
}
