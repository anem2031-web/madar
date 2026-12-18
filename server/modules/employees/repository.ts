import { leaveTransaction, statusAt } from './leave-repository.ts';
import { employeeDraftsTransaction } from './drafts-repository.ts';
import { and, asc, eq, gt, lte, or, sql, type SQL } from 'drizzle-orm';
import { statusChanges } from '../../../database/schema/employee-leave.ts';
import { employees } from '../../../database/schema/employees.ts';
import { branches, departments } from '../../../database/schema/organization.ts';
import type { EmployeeListInput } from '../../../shared/employees/contracts.ts';
import { permissionCodes } from '../../../shared/permissions/catalog.ts';
import { employeeFieldKeys } from '../../../shared/employees/fields.ts';
import type { DatabaseConnection, DatabaseTransaction } from '../../core/database/connection.ts';
import { writeOperationsTransaction } from '../../core/write-operations/repository.ts';
import { authTransaction, permissionSetReader, sqlUtc } from '../auth/repository.ts';
import type { EmployeesStore, EmployeesTransaction } from './store.ts';

const employeePermissions = permissionCodes.filter(code => code.startsWith('employees.'));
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

function employeeListPredicate(input: EmployeeListInput, status: SQL | typeof employees.employmentStatus) {
  return and(
    input.branchId ? eq(employees.branchId, input.branchId) : undefined,
    input.departmentId ? eq(employees.departmentId, input.departmentId) : undefined,
    input.employmentStatus ? sql`${status} = ${input.employmentStatus}` : undefined,
    input.cursor ? gt(employees.employeeNumberKey, input.cursor) : undefined,
    input.q ? or(sql`${employees.employeeNumberKey} LIKE LOWER(${literalLike(input.q) + '%'}) ESCAPE '!'`,
      sql`${employees.fullName} LIKE ${'%' + literalLike(input.q) + '%'} ESCAPE '!'`,
      sql`${employees.fullNameEn} LIKE ${'%' + literalLike(input.q) + '%'} ESCAPE '!'`) : undefined,
  );
}
export function buildEmployeeListQuery(tx: Pick<DatabaseTransaction, 'select'>, input: EmployeeListInput, limit: number, asOf?: string | null) {
  // Compute one effective date per employee. Join the unique (employee_id, starts_on)
  // row once so the filter and displayed status agree before keyset pagination.
  const latest = asOf ? tx.select({ employeeId: statusChanges.employeeId,
    start: sql<string>`MAX(${statusChanges.start})`.as('last_start') }).from(statusChanges)
    .where(lte(statusChanges.start, asOf)).groupBy(statusChanges.employeeId).as('effective_status') : null;
  const status = latest
    ? sql<'active' | 'inactive'>`COALESCE(${statusChanges.status}, ${employees.employmentStatus})`
    : employees.employmentStatus;
  const base = tx.select({ ...summaryFields, employmentStatus: status, cursorKey: employees.employeeNumberKey }).from(employees)
    .innerJoin(branches, eq(branches.id, employees.branchId))
    .innerJoin(departments, and(eq(departments.id, employees.departmentId), eq(departments.branchId, employees.branchId)));
  const query = latest ? base.leftJoin(latest, eq(latest.employeeId, employees.id))
    .leftJoin(statusChanges, and(eq(statusChanges.employeeId, employees.id), eq(statusChanges.start, latest.start))) : base;
  return query.where(employeeListPredicate(input, status)).orderBy(asc(employees.employeeNumberKey)).limit(limit);
}
function employeesTransaction(tx: DatabaseTransaction): EmployeesTransaction {
  return {
    ...leaveTransaction(tx), ...authTransaction(tx), ...writeOperationsTransaction(tx), ...employeeDraftsTransaction(tx),
    readAuthorization: permissionSetReader(tx, employeePermissions),
    async listEmployees(input, limit, asOf) {
      const rows = await buildEmployeeListQuery(tx, input, limit, asOf);
      return rows as Awaited<ReturnType<EmployeesTransaction['listEmployees']>>;
    },
    async getLeaveEmployee(id, access) {
      // Protect the employee version on save without locking shared branch or department rows.
      const query = tx.select({ id: employees.id, version: employees.version, joinedOn: employees.joinedOn,
        annualLeaveOpeningBalance: employees.annualLeaveOpeningBalance }).from(employees)
        .where(eq(employees.id, id)).limit(1);
      const [row] = await (access === 'read' ? query : query.for('update'));
      return row ?? null;
    },
    async getEmployee(id, asOf, access = 'write') {
      const query = tx.select({ ...fullFields, employmentStatus: statusAt(asOf) }).from(employees)
        .innerJoin(branches, eq(branches.id, employees.branchId))
        .innerJoin(departments, and(eq(departments.id, employees.departmentId), eq(departments.branchId, employees.branchId)))
        .where(eq(employees.id, id)).limit(1);
      const [row] = await (access === 'read' ? query : query.for('update'));
      return row as Awaited<ReturnType<EmployeesTransaction['getEmployee']>> ?? null;
    },
    async getBranch(id, access = 'write') {
      const query = tx.select({ id: branches.id, nameEn: branches.nameEn }).from(branches).where(eq(branches.id, id)).limit(1);
      const [row] = await (access === 'read' ? query : query.for('update'));
      return row ?? null;
    },
    async getDepartment(branchId, id, access = 'write') {
      const query = tx.select({ id: departments.id, branchId: departments.branchId, nameEn: departments.nameEn }).from(departments)
        .where(and(eq(departments.branchId, branchId), eq(departments.id, id))).limit(1);
      const [row] = await (access === 'read' ? query : query.for('update'));
      return row ?? null;
    },
    async insertEmployee(employee, now) {
      await tx.insert(employees).values({ ...employee, createdAt: sqlUtc(now), updatedAt: sqlUtc(now) });
    },
    async updateEmployee(id, expectedVersion, employee, now) {
      const {annualLeaveOpeningBalance: _protected, ...general} = employee;
      const [result] = await tx.update(employees).set({ ...general, version: sql`${employees.version} + 1`, updatedAt: sqlUtc(now) })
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
