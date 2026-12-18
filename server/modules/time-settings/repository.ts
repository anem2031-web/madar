import { and, asc, desc, eq, getTableColumns, gt, lt, lte } from 'drizzle-orm';
import { alias } from 'drizzle-orm/mysql-core';
import { users } from '../../../database/schema/auth.ts';
import { operationalDayVersions as versions } from '../../../database/schema/time-settings.ts';
import { isRequestId } from '../../../shared/errors/contracts.ts';
import type { TimeVersion } from '../../../shared/time-settings/contracts.ts';
import type { DatabaseConnection, DatabaseTransaction } from '../../core/database/connection.ts';
import { calendarDates, conversionVersion, maxEffectiveDate, minEffectiveDate } from '../../core/operational-day/index.ts';
import { writeOperationsTransaction } from '../../core/write-operations/repository.ts';
import { appendAuditEvents, authTransaction, permissionReader, sqlUtc } from '../auth/repository.ts';
import type { TimeSettingsStore, TimeSettingsTransaction } from './store.ts';
import { previewInput } from './validation.ts';

const successor = alias(versions, 'successor');

function validRevision(revision: number) {
  return Number.isInteger(revision) && revision > 0 && revision <= 0xffff_ffff;
}

export function readVersion(row: typeof versions.$inferSelect): TimeVersion {
  try {
    const { calendarKind, inputCalendar, inputDate, startMinute, endMinute, basisRef } = row;
    // Only a stored NULL is legacy. Validate its implicit end but preserve the marker for historical calculations.
    const fields = previewInput({ calendarKind, inputCalendar, inputDate, startMinute,
      endMinute: endMinute === null ? startMinute : endMinute, basisRef, basisVerified: false });
    if (!validRevision(row.revision) || !isRequestId(row.id) || !isRequestId(row.createdBy)
        || (row.supersedesId !== null && (!isRequestId(row.supersedesId) || row.id === row.supersedesId))
        || row.timeZone !== 'Asia/Riyadh' || basisRef !== fields.basisRef || (calendarKind === 'gregorian' && !basisRef)
        || row.effectiveDate < minEffectiveDate || row.effectiveDate > maxEffectiveDate
        || row.conversionVersion !== conversionVersion
        || calendarDates(inputCalendar, inputDate).gregorian !== row.effectiveDate) throw new Error();
    return { ...row, createdAt: new Date(row.createdAt.replace(' ', 'T') + 'Z').toISOString() };
  } catch {
    // A corrupt stored row is a server fault, never an invalid user-supplied preview.
    throw new Error('Stored operational day version is invalid.');
  }
}

// TiDB may report a concurrent insert at statement or commit time.
export function isTimeVersionConflict(error: unknown): boolean {
  const seen = new Set<object>();
  let current = error;
  for (let depth = 0; depth < 8 && current && typeof current === 'object' && !seen.has(current); depth++) {
    seen.add(current);
    const value = current as { code?: unknown; errno?: unknown; sqlMessage?: unknown; message?: unknown; cause?: unknown };
    if (value.code === 'ER_DUP_ENTRY' || value.errno === 1062) {
      const message = value.sqlMessage ?? value.message;
      if (typeof message === 'string'
          && /for key ['`](?:[^'`]+\.)?uq_operational_day_versions_(revision|supersedes)['`]/i.test(message)) return true;
    }
    current = value.cause;
  }
  return false;
}

/** Use the same query builders for the store and the isolated EXPLAIN probe. */
export function timeSettingsQueries(tx: DatabaseTransaction) {
  return {
    latest: () => tx.select({ revision: versions.revision }).from(versions).orderBy(desc(versions.revision)).limit(1),
    effective(date: string, atRevision: number) {
      return tx.select().from(versions)
        .where(and(lte(versions.effectiveDate, date), lte(versions.revision, atRevision)))
        .orderBy(desc(versions.effectiveDate), desc(versions.revision)).limit(1);
    },
    next(date: string, atRevision: number) {
      // Keep both index scans ordered. A date first created after the snapshot must not hide its successor.
      const nextDate = tx.select({ date: versions.effectiveDate }).from(versions)
        .where(and(gt(versions.effectiveDate, date), lte(versions.revision, atRevision)))
        .orderBy(asc(versions.effectiveDate)).limit(1);
      return tx.select().from(versions)
        .where(and(eq(versions.effectiveDate, nextDate), lte(versions.revision, atRevision)))
        .orderBy(desc(versions.revision)).limit(1);
    },
    history(beforeRevision: number | undefined, limit: number, atRevision: number) {
      return tx.select({ ...getTableColumns(versions), createdByName: users.username, successorId: successor.id })
        .from(versions).innerJoin(users, eq(users.id, versions.createdBy))
        .leftJoin(successor, and(eq(successor.supersedesId, versions.id), lte(successor.revision, atRevision)))
        .where(and(lte(versions.revision, atRevision), beforeRevision === undefined ? undefined : lt(versions.revision, beforeRevision)))
        .orderBy(desc(versions.revision)).limit(limit);
    },
  };
}

export function timeSettingsTransaction(tx: DatabaseTransaction): TimeSettingsTransaction {
  const queries = timeSettingsQueries(tx);
  return {
    ...authTransaction(tx), readAuthorization: permissionReader(tx), ...writeOperationsTransaction(tx, { readCompletedFirst: true }),
    appendAudits: events => appendAuditEvents(tx, events),
    async getLatestRevision() {
      const [row] = await queries.latest();
      if (!row) return 0;
      if (!validRevision(row.revision)) throw new Error('Stored operational day revision is invalid.');
      return row.revision;
    },
    async getEffectiveVersion(date, atRevision) {
      const [row] = await queries.effective(date, atRevision);
      return row ? readVersion(row) : null;
    },
    async getNextVersion(date, atRevision) {
      const [row] = await queries.next(date, atRevision);
      return row ? readVersion(row) : null;
    },
    async listVersions(beforeRevision, limit, atRevision) {
      const rows = await queries.history(beforeRevision, limit, atRevision);
      return rows.map(({ createdByName, successorId, ...row }) =>
        ({ ...readVersion(row), createdByName, superseded: successorId !== null }));
    },
    async insertVersion(value) {
      if (value.endMinute === null || !Number.isInteger(value.endMinute) || value.endMinute < 0 || value.endMinute >= 1440) {
        throw new Error('An explicit operational day end is required.');
      }
      try {
        await tx.insert(versions).values({ ...value, createdAt: sqlUtc(new Date(value.createdAt)) });
        return true;
      } catch (error) {
        if (isTimeVersionConflict(error)) return false;
        throw error;
      }
    },
  };
}

export function createTimeSettingsStore(connection: DatabaseConnection): TimeSettingsStore {
  return { transaction: work => connection.transaction(tx => work(timeSettingsTransaction(tx))) };
}
