import type { LeaveTypeDefinition, LeaveTypeFields } from '../../../shared/leave-center/contracts.ts';
import type { AuthStore, AuthTransaction } from '../auth/store.ts';
import type { WriteOperationsTransaction } from '../../core/write-operations/store.ts';
export interface LeaveCenterTransaction extends AuthTransaction, WriteOperationsTransaction {
  listLeaveTypes(cursor: string | undefined, limit: number): Promise<LeaveTypeDefinition[]>;
  getLeaveType(id: string): Promise<LeaveTypeDefinition | null>;
  insertLeaveType(value: LeaveTypeDefinition, actorUserId: string, now: Date): Promise<void>;
  updateLeaveType(id: string, expectedVersion: number, fields: LeaveTypeFields, actorUserId: string, now: Date): Promise<boolean>;
}
export interface LeaveCenterStore extends AuthStore {
  transaction<T>(work: (tx: LeaveCenterTransaction) => Promise<T>): Promise<T>;
}
