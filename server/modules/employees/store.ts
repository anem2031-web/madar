import type { LeaveTransaction } from './leave-repository.ts';
import type { LeaveSnapshot } from './leave-snapshot.ts';
import type { Section } from '../../../shared/employees/leave-data.ts';
import type { SavedEmployeeDraft, EmployeeDraftSummary } from '../../../shared/employees/drafts.ts';
import type { Employee, EmployeeEditableFields, EmployeeStoredFields, EmployeeListInput, EmployeeStatus, EmployeeSummary } from '../../../shared/employees/contracts.ts';
import type { AuthStore, AuthTransaction } from '../auth/store.ts';
import type { WriteOperationsTransaction } from '../../core/write-operations/store.ts';

export type StoredEmployee = EmployeeStoredFields & { id: string; version: number };
export type LeaveEmployee = Pick<Employee, 'id' | 'version' | 'joinedOn' | 'annualLeaveOpeningBalance'>;
export type EmployeeAccess = 'read' | 'write';
export type EmployeeListRow = EmployeeSummary & { cursorKey: string };
export interface EmployeesTransaction extends LeaveTransaction, AuthTransaction, WriteOperationsTransaction {
  employeeSnapshot(id: string, now: Date, sections: Section[]): Promise<{ employee: Employee; snapshot: LeaveSnapshot } | null>;
  listEmployeeDrafts(owner: string, cursor: string | undefined, create: boolean, update: boolean): Promise<EmployeeDraftSummary[]>;
  getEmployeeDraft(id: string, owner: string): Promise<SavedEmployeeDraft | null>;
  insertEmployeeDraft(row: SavedEmployeeDraft, now: Date): Promise<void>;
  updateEmployeeDraft(row: SavedEmployeeDraft, expected: number, now: Date): Promise<boolean>;
  consumeEmployeeDraft(id: string, owner: string, expected: number): Promise<boolean>;
  listEmployees(input: EmployeeListInput, limit: number, asOf?: string | null): Promise<EmployeeListRow[]>;
  getLeaveEmployee(employeeId: string, access: EmployeeAccess): Promise<LeaveEmployee | null>;
  getEmployee(employeeId: string, asOf?: string | null): Promise<Employee | null>;
  getBranch(branchId: string, access?: EmployeeAccess): Promise<{ id: string; nameEn: string | null } | null>;
  getDepartment(branchId: string, departmentId: string, access?: EmployeeAccess): Promise<{ id: string; branchId: string; nameEn: string | null } | null>;
  insertEmployee(employee: StoredEmployee, now: Date): Promise<void>;
  updateEmployee(employeeId: string, expectedVersion: number, employee: EmployeeEditableFields, now: Date): Promise<boolean>;
  changeEmployeeStatus(employeeId: string, expectedVersion: number, employmentStatus: EmployeeStatus, now: Date): Promise<boolean>;
}
export interface EmployeesStore extends AuthStore {
  transaction<T>(work: (tx: EmployeesTransaction) => Promise<T>, scope?: 'directory' | 'full'): Promise<T>;
}
