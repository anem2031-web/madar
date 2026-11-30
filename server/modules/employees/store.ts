import type { Employee, EmployeeEditableFields, EmployeeFields, EmployeeListInput, EmployeeStatus, EmployeeSummary } from '../../../shared/employees/contracts.ts';
import type { AuthStore, AuthTransaction } from '../auth/store.ts';
import type { WriteOperationsTransaction } from '../../core/write-operations/store.ts';

export type StoredEmployee = EmployeeFields & { id: string; version: number };
export type EmployeeListRow = EmployeeSummary & { cursorKey: string };
export interface EmployeesTransaction extends AuthTransaction, WriteOperationsTransaction {
  listEmployees(input: EmployeeListInput, limit: number): Promise<EmployeeListRow[]>;
  getEmployee(employeeId: string): Promise<Employee | null>;
  getBranch(branchId: string): Promise<{ id: string } | null>;
  getDepartment(branchId: string, departmentId: string): Promise<{ id: string; branchId: string } | null>;
  insertEmployee(employee: StoredEmployee, now: Date): Promise<void>;
  updateEmployee(employeeId: string, expectedVersion: number, employee: EmployeeEditableFields, now: Date): Promise<boolean>;
  changeEmployeeStatus(employeeId: string, expectedVersion: number, employmentStatus: EmployeeStatus, now: Date): Promise<boolean>;
}
export interface EmployeesStore extends AuthStore {
  transaction<T>(work: (tx: EmployeesTransaction) => Promise<T>): Promise<T>;
}
