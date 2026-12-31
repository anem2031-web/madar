import {touchSources} from '../payroll/source-guard.ts';
import { and, eq, sql } from 'drizzle-orm';
import { employees } from '../../../database/schema/employees.ts';
import { statusChanges, restSchedules, servicePeriods, priorBookings, leaveOpenings, leaveHistory } from '../../../database/schema/employee-leave.ts';
import { buildSnapshotQuery, decodeSnapshot, readSnapshot, type LeaveSnapshot } from './leave-snapshot.ts';
import type { Change, LeaveClock, LeaveData, Revision, Section } from '../../../shared/employees/leave-data.ts';
import type { DatabaseTransaction } from '../../core/database/connection.ts';
import { sqlUtc } from '../auth/repository.ts';

export interface LeaveTransaction {
  leaveClock(now: Date): Promise<LeaveClock>;
  leaveData(id: string, amount: string | null): Promise<LeaveData>;
  leaveSnapshot(id: string, amount: string | null, now: Date, sections?: Section[]): Promise<LeaveSnapshot>;
  putSection(id: string, change: Change, revision: Revision): Promise<void>;
  saveLeaveChange(id: string, expected: number, change: Change, revision: Revision): Promise<boolean>;
}

export function statusAt(asOf?: string | null) {
  return asOf ? sql<'active' | 'inactive'>`COALESCE((SELECT s.status FROM ${statusChanges} s
    WHERE s.employee_id = ${employees.id} AND s.starts_on <= ${asOf} ORDER BY s.starts_on DESC LIMIT 1), ${employees.employmentStatus})` : employees.employmentStatus;
}

export function leaveTransaction(tx: DatabaseTransaction): LeaveTransaction {
  async function appendRevision(employeeId: string, revision: Revision) {
    await tx.insert(leaveHistory).values({ ...revision, employeeId, createdAt: sqlUtc(new Date(revision.createdAt)) });
  }

  // Creation and status changes already own the employee version. A section edit
  // below first has to advance it under the expected-version condition.
  async function putSection(employeeId: string, change: Change, revision: Revision) {
    await appendRevision(employeeId, revision);
    switch (change.section) {
      case 'status':
        await tx.delete(statusChanges).where(eq(statusChanges.employeeId,employeeId));
        if (change.value.length) await tx.insert(statusChanges).values(change.value.map(v => ({ ...v, employeeId })));
        break;
      case 'service':
        await tx.delete(servicePeriods).where(eq(servicePeriods.employeeId,employeeId));
        if (change.value.length) await tx.insert(servicePeriods).values(change.value.map(v => ({ ...v, employeeId })));
        break;
      case 'rest': {
        await tx.delete(restSchedules).where(eq(restSchedules.employeeId,employeeId));
        if (change.value.length) await tx.insert(restSchedules).values(change.value.map(v => ({ ...v, employeeId, temporary: !!v.end })));
        break;
      }
      case 'opening': {
        const { amount: _amount, bookings, ...values } = change.value;
        await tx.delete(priorBookings).where(eq(priorBookings.employeeId,employeeId));
        await tx.delete(leaveOpenings).where(eq(leaveOpenings.employeeId,employeeId));
        await tx.insert(leaveOpenings).values({ ...values, employeeId });
        if (bookings.length) await tx.insert(priorBookings).values(bookings.map(v => ({ ...v, employeeId, referenceKey: v.reference.toLowerCase() })));
      }
    }
  }

  return {
    async leaveClock(now) {
      return (await readSnapshot(await buildSnapshotQuery(tx, now), now, null)).clock;
    },
    async leaveData(id, amount) {
      return decodeSnapshot(await buildSnapshotQuery(tx, null, id), amount).data;
    },
    async leaveSnapshot(id, amount, now, sections) {
      return readSnapshot(await buildSnapshotQuery(tx, now, id, sections), now, amount);
    },
    putSection,
    async saveLeaveChange(id, expected, change, revision) {
      const updatedAt = sqlUtc(new Date(revision.createdAt));
      if (revision.version !== expected + 1 || revision.section !== change.section) throw new Error('Invalid leave revision.');
      if (change.section === 'rest' && change.value.length === 1 && Array.isArray(revision.before)
          && revision.before.length === 1 && 'days' in revision.before[0]) {
        const previous = revision.before[0], next = change.value[0];
        // A one-to-one join on the full unchanged key. Any unexpected partial result
        // must abort the entire transaction, including the receipt and audit.
        if (next.start === previous.start && !!next.end === !!previous.end) {
          const [result] = await tx.execute(sql`UPDATE ${employees}
            INNER JOIN ${restSchedules} ON ${restSchedules.employeeId} = ${employees.id}
            SET ${employees.version} = ${revision.version}, ${employees.updatedAt} = ${updatedAt},
                ${restSchedules.end} = ${next.end}, ${restSchedules.days} = ${JSON.stringify(next.days)},
                ${restSchedules.reason} = ${next.reason}
            WHERE ${employees.id} = ${id} AND ${employees.version} = ${expected}
              AND ${restSchedules.temporary} = ${!!next.end} AND ${restSchedules.start} = ${next.start}`);
          if (!result.affectedRows) return false;
          if (result.affectedRows !== 2) throw new Error('Incomplete rest schedule update.');
          await appendRevision(id, revision);
          return true;
        }
      }
      await touchSources(tx);
      const [result] = await tx.update(employees).set({ version: revision.version, updatedAt,
        ...(change.section === 'opening' ? { annualLeaveOpeningBalance: change.value.amount } : {}) })
        .where(and(eq(employees.id, id), eq(employees.version, expected)));
      if (result.affectedRows !== 1) return false;
      await putSection(id, change, revision);
      return true;
    },
  };
}
