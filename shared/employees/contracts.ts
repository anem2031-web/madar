export const employeeStatuses = ['active', 'inactive'] as const;
export type EmployeeStatus = typeof employeeStatuses[number];

export type EmployeeFields = {
  employeeNumber: string; fullName: string; branchId: string; departmentId: string;
  jobTitle: string; joinedOn: string; employmentStatus: EmployeeStatus;
  mobile: string | null; email: string | null; biometricNumber: string | null;
  residencyNumber: string | null; passportNumber: string | null; nationality: string | null;
  residencyExpiresOn: string | null;
};
export type EmployeeEditableFields = Omit<EmployeeFields, 'employmentStatus'>;
export type Employee = EmployeeFields & { id: string; version: number; branchName: string; departmentName: string };
export type EmployeeSummary = Pick<Employee, 'id' | 'version' | 'employeeNumber' | 'fullName' | 'branchId' | 'departmentId'
  | 'branchName' | 'departmentName' | 'jobTitle' | 'joinedOn' | 'employmentStatus'>;
export type EmployeeListInput = { q?: string; branchId?: string; departmentId?: string; employmentStatus?: EmployeeStatus; cursor?: string };
export type EmployeeListResult = { employees: EmployeeSummary[]; nextCursor?: string };
export type CreateEmployeeInput = { operationId: string; employee: EmployeeFields };
export type UpdateEmployeeInput = { operationId: string; employeeId: string; expectedVersion: number; employee: EmployeeEditableFields };
export type ChangeEmployeeStatusInput = { operationId: string; employeeId: string; expectedVersion: number; employmentStatus: EmployeeStatus };
export type EmployeeMutationResult = { employeeId: string; version: number; changed: boolean };
