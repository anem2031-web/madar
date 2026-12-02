import { employeeDraftsTransaction } from './drafts-repository.ts';
import { and, asc, eq, gt, or, sql } from 'drizzle-orm';
import { employees } from '../../../database/schema/employees.ts';
import { branches, departments } from '../../../database/schema/organization.ts';
import type { EmployeeListInput } from '../../../shared/employees/contracts.ts';
import { employeeFieldKeys } from '../../../shared/employees/fields.ts';
import type { DatabaseConnection, DatabaseTransaction } from '../../core/database/connection.ts';
import { writeOperationsTransaction } from '../../core/write-operations/repository.ts';
import { authTransaction, sqlUtc } from '../auth/repository.ts';
import type { EmployeesStore, EmployeesTransaction } from './store.ts';

const summaryFields = {
  id: employees.id, version: employees.version, employeeNumber: employees.employeeNumber, fullName: employees.fullName, fullNameEn: employees.fullNameEn,
  branchId: employees.branchId, departmentId: employees.departmentId, branchName: branches.name, branchNameEn: branches.nameEn,
  departmentName: departments.name, departmentNameEn: departments.nameEn,
  jobTitle: employees.jobTitle, jobTitleEn: employees.jobTitleEn, joinedOn: employees.joinedOn, employmentStatus: employees.employmentStatus,
};
// Project the business-field catalog explicitly; generated keys and timestamps
// must never leak into the employee detail response.
const fullFields = { ...summaryFields, ...Object.fromEntries(employeeFieldKeys.map(key => [key, employees[key]])) };
function literalLike(value: string) { return value.replaceAll('!', '!!').replaceAll('%', '!%').replaceAll('_', '!_'); }

/** Exported for reviewing EXPLAIN against the exact production predicate. */
export function employeeListPredicate(input: EmployeeListInput) {
  return and(
    input.branchId ? eq(employees.branchId, input.branchId) : undefined,
    input.departmentId ? eq(employees.departmentId, input.departmentId) : undefined,
    input.employmentStatus ? eq(employees.employmentStatus, input.employmentStatus) : undefined,
    input.cursor ? gt(employees.employeeNumberKey, input.cursor) : undefined,
    input.q ? or(sql`${employees.employeeNumberKey} LIKE LOWER(${literalLike(input.q) + '%'}) ESCAPE '!'`,
      sql`${employees.fullName} LIKE ${'%' + literalLike(input.q) + '%'} ESCAPE '!'`,
      sql`${employees.fullNameEn} LIKE ${'%' + literalLike(input.q) + '%'} ESCAPE '!'`) : undefined,
  );
}
export function buildEmployeeListQuery(tx: Pick<DatabaseTransaction, 'select'>, input: EmployeeListInput, limit: number) {
  return tx.select({ ...summaryFields, cursorKey: employees.employeeNumberKey }).from(employees)
    .innerJoin(branches, eq(branches.id, employees.branchId))
    .innerJoin(departments, and(eq(departments.id, employees.departmentId), eq(departments.branchId, employees.branchId)))
    .where(employeeListPredicate(input)).orderBy(asc(employees.employeeNumberKey)).limit(limit);
}
function employeesTransaction(tx: DatabaseTransaction): EmployeesTransaction {
  return {
    ...authTransaction(tx), ...writeOperationsTransaction(tx), ...employeeDraftsTransaction(tx),
    async listEmployees(input, limit) {
      const rows = await buildEmployeeListQuery(tx, input, limit);
      return rows as Awaited<ReturnType<EmployeesTransaction['listEmployees']>>;
    },
    async getEmployee(id) {
      const [row] = await tx.select(fullFields).from(employees)
        .innerJoin(branches, eq(branches.id, employees.branchId))
        .innerJoin(departments, and(eq(departments.id, employees.departmentId), eq(departments.branchId, employees.branchId)))
        .where(eq(employees.id, id)).limit(1).for('update');
      return row as Awaited<ReturnType<EmployeesTransaction['getEmployee']>> ?? null;
    },
    async getBranch(id) {
      const [row] = await tx.select({ id: branches.id, nameEn: branches.nameEn }).from(branches).where(eq(branches.id, id)).limit(1).for('update');
      return row ?? null;
    },
    async getDepartment(branchId, id) {
      const [row] = await tx.select({ id: departments.id, branchId: departments.branchId, nameEn: departments.nameEn }).from(departments)
        .where(and(eq(departments.branchId, branchId), eq(departments.id, id))).limit(1).for('update');
      return row ?? null;
    },
    async insertEmployee(employee, now) {
      await tx.insert(employees).values({ ...employee, createdAt: sqlUtc(now), updatedAt: sqlUtc(now) });
    },
    async updateEmployee(id, expectedVersion, employee, now) {
      const [result] = await tx.update(employees).set({ ...employee, version: sql`${employees.version} + 1`, updatedAt: sqlUtc(now) })
        .where(and(eq(employees.id, id), eq(employees.version, expectedVersion)));
      return result.affectedRows === 1;
    },
    async changeEmployeeStatus(id, expectedVersion, employmentStatus, now) {
      const [result] = await tx.update(employees).set({ employmentStatus, version: sql`${employees.version} + 1`, updatedAt: sqlUtc(now) })
        .where(and(eq(employees.id, id), eq(employees.version, expectedVersion)));
      return result.affectedRows === 1;
    },
  };
}
export function createEmployeesStore(connection: DatabaseConnection): EmployeesStore {
  return { transaction: work => connection.transaction(tx => work(employeesTransaction(tx))) };
}
