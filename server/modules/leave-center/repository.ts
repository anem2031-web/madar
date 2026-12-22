import { and, asc, eq, gt, sql } from 'drizzle-orm';
import { leaveTypeDefinitions } from '../../../database/schema/leave-center.ts';
import type { DatabaseConnection, DatabaseTransaction } from '../../core/database/connection.ts';
import { leaveTypePermissions } from '../../../shared/permissions/catalog.ts';
import { authTransaction, permissionSetReader, sqlUtc } from '../auth/repository.ts';
import { writeOperationsTransaction } from '../../core/write-operations/repository.ts';
import type { LeaveCenterStore, LeaveCenterTransaction } from './store.ts';
import { readLeaveTypeDefinition } from './write-response.ts';

const fields = { id: leaveTypeDefinitions.id, name: leaveTypeDefinitions.name, nameEn: leaveTypeDefinitions.nameEn,
  state: leaveTypeDefinitions.state, policy: leaveTypeDefinitions.policyJson, version: leaveTypeDefinitions.version };
function leaveCenterTransaction(tx: DatabaseTransaction): LeaveCenterTransaction {
  return { ...authTransaction(tx), readAuthorization: permissionSetReader(tx, leaveTypePermissions), ...writeOperationsTransaction(tx),
    async listLeaveTypes(cursor, limit) {
      const rows = await tx.select(fields).from(leaveTypeDefinitions)
        .where(cursor ? gt(leaveTypeDefinitions.id, cursor) : undefined).orderBy(asc(leaveTypeDefinitions.id)).limit(limit);
      return rows.map(readLeaveTypeDefinition);
    },
    async getLeaveType(id) {
      const [row] = await tx.select(fields).from(leaveTypeDefinitions).where(eq(leaveTypeDefinitions.id, id)).limit(1).for('update');
      return row ? readLeaveTypeDefinition(row) : null;
    },
    async insertLeaveType(value, actorUserId, now) {
      const { policy, ...row } = value;
      await tx.insert(leaveTypeDefinitions).values({ ...row, policyJson: policy, createdAt: sqlUtc(now), updatedAt: sqlUtc(now), createdBy: actorUserId, updatedBy: actorUserId });
    },
    async updateLeaveType(id, expectedVersion, value, actorUserId, now) {
      const [result] = await tx.update(leaveTypeDefinitions).set({ name: value.name, nameEn: value.nameEn, policyJson: value.policy,
        updatedBy: actorUserId, updatedAt: sqlUtc(now), version: sql`${leaveTypeDefinitions.version} + 1` })
        .where(and(eq(leaveTypeDefinitions.id, id), eq(leaveTypeDefinitions.version, expectedVersion), eq(leaveTypeDefinitions.state, 'draft')));
      return result.affectedRows === 1;
    },
  };
}
export function createLeaveCenterStore(connection: DatabaseConnection): LeaveCenterStore {
  return { transaction: work => connection.transaction(tx => work(leaveCenterTransaction(tx))) };
}
