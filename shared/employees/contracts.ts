import type { InitialData, LeaveProfile } from './leave-data.ts';
import type { EmployeeDraftReference } from './drafts.ts';
import type { EmployeeFieldKey, employeeFieldDefinitions, employeeFieldSchemaVersion } from './fields.ts';

export const employeeStatuses = ['active', 'inactive'] as const;
export type EmployeeStatus = typeof employeeStatuses[number];

type Definitions = typeof employeeFieldDefinitions;
type FieldValue<K extends EmployeeFieldKey> = Definitions[K]['kind'] extends 'boolean' ? boolean
  : Definitions[K]['kind'] extends 'integer' ? number
  : Definitions[K]['kind'] extends 'status' ? EmployeeStatus : string;
export type EmployeeFields = {
  [K in EmployeeFieldKey]: Definitions[K]['required'] extends true ? FieldValue<K> : FieldValue<K> | null;
};
type ExistingRequiredField = 'employeeNumber' | 'fullName' | 'branchId' | 'departmentId' | 'jobTitle' | 'joinedOn' | 'employmentStatus';
export type EmployeeStoredFields = {
  [K in EmployeeFieldKey]: K extends ExistingRequiredField ? EmployeeFields[K] : EmployeeFields[K] | null;
};
export type EmployeeEditableFields = Omit<EmployeeFields, 'employmentStatus'>;
export type Employee = EmployeeStoredFields & { leave?: LeaveProfile; id: string; version: number; branchName: string; branchNameEn: string | null;
  departmentName: string; departmentNameEn: string | null };
export type EmployeeSummary = Pick<Employee, 'id' | 'version' | 'employeeNumber' | 'fullName' | 'fullNameEn' | 'branchId' | 'departmentId'
  | 'branchName' | 'branchNameEn' | 'departmentName' | 'departmentNameEn' | 'jobTitle' | 'jobTitleEn' | 'joinedOn' | 'employmentStatus'>;
export type EmployeeListInput = { q?: string; branchId?: string; departmentId?: string; employmentStatus?: EmployeeStatus; cursor?: string };
export type EmployeeListResult = { employees: EmployeeSummary[]; nextCursor?: string };
export type CreateEmployeeInput = { schemaVersion: typeof employeeFieldSchemaVersion; operationId: string; draft?: EmployeeDraftReference; employee: EmployeeFields; initial: InitialData };
export type UpdateEmployeeInput = { schemaVersion: typeof employeeFieldSchemaVersion; operationId: string; employeeId: string;
  expectedVersion: number; draft?: EmployeeDraftReference; employee: EmployeeEditableFields };
export type ChangeEmployeeStatusInput = { schemaVersion: typeof employeeFieldSchemaVersion; operationId: string; employeeId: string;
  expectedVersion: number; employmentStatus: EmployeeStatus };
export type EmployeeMutationResult = { employeeId: string; version: number; changed: boolean };
