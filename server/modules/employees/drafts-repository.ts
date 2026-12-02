import { and, asc, eq, gt, isNull, sql } from 'drizzle-orm';
import { employeeDrafts } from '../../../database/schema/employee-drafts.ts';
import type { SavedEmployeeDraft } from '../../../shared/employees/drafts.ts';
import type { DatabaseTransaction } from '../../core/database/connection.ts';
import { sqlUtc } from '../auth/repository.ts';

export function buildEmployeeDraftListQuery(tx: Pick<DatabaseTransaction, 'select'>, owner: string, cursor: string | undefined, create: boolean, update: boolean) {
  return tx.select({ id: employeeDrafts.id, employeeId: employeeDrafts.employeeId, baseEmployeeVersion: employeeDrafts.baseEmployeeVersion,
        step: employeeDrafts.step, version: employeeDrafts.version, updatedAt: employeeDrafts.updatedAt }).from(employeeDrafts)
        .where(and(eq(employeeDrafts.ownerUserId, owner), cursor ? gt(employeeDrafts.id, cursor) : undefined,
          create && update ? undefined : create ? isNull(employeeDrafts.employeeId) : sql`${employeeDrafts.employeeId} IS NOT NULL`))
        .orderBy(asc(employeeDrafts.id)).limit(26);
}

export function employeeDraftsTransaction(tx: DatabaseTransaction) {
  const owned = (id: string, owner: string) => and(eq(employeeDrafts.id, id), eq(employeeDrafts.ownerUserId, owner));
  return {
    async listEmployeeDrafts(owner: string, cursor: string | undefined, create: boolean, update: boolean) {
      return buildEmployeeDraftListQuery(tx, owner, cursor, create, update);
    },
    async getEmployeeDraft(id: string, owner: string): Promise<SavedEmployeeDraft | null> {
      const [row] = await tx.select().from(employeeDrafts).where(owned(id, owner)).limit(1).for('update');
      return row ?? null;
    },
    async insertEmployeeDraft(row: SavedEmployeeDraft, now: Date) {
      await tx.insert(employeeDrafts).values({ ...row, createdAt: sqlUtc(now), updatedAt: sqlUtc(now) });
    },
    async updateEmployeeDraft(row: SavedEmployeeDraft, expected: number, now: Date) {
      const [result] = await tx.update(employeeDrafts).set({ fields: row.fields, step: row.step,
        version: sql`${employeeDrafts.version} + 1`, updatedAt: sqlUtc(now) })
        .where(and(owned(row.id, row.ownerUserId), eq(employeeDrafts.version, expected)));
      return result.affectedRows === 1;
    },
    async consumeEmployeeDraft(id: string, owner: string, expected: number) {
      const [result] = await tx.delete(employeeDrafts).where(and(owned(id, owner), eq(employeeDrafts.version, expected)));
      return result.affectedRows === 1;
    },
  };
}
