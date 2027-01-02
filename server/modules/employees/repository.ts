import {touchSources} from '../payroll/source-guard.ts';
import { leaveTransaction, statusAt } from './leave-repository.ts';
import { buildSnapshotQuery, readSnapshot } from './leave-snapshot.ts';
import { snapshotProjector } from '../../core/database/snapshot-row.ts';
import { riyadhNow, shiftDate } from '../../core/operational-day/index.ts';
import { employeeDraftsTransaction } from './drafts-repository.ts';
import { and, asc, eq, gt, lte, or, sql, type SQL, type SQLWrapper } from 'drizzle-orm';
import { statusChanges } from '../../../database/schema/employee-leave.ts';
import { employees } from '../../../database/schema/employees.ts';
import { branches, departments } from '../../../database/schema/organization.ts';
import type { Employee, EmployeeListInput } from '../../../shared/employees/contracts.ts';
import { permissionCodes } from '../../../shared/permissions/catalog.ts';
import { employeeFieldDefinitions, employeeFieldKeys } from '../../../shared/employees/fields.ts';
import type { DatabaseConnection, DatabaseTransaction } from '../../core/database/connection.ts';
import { writeOperationsTransaction } from '../../core/write-operations/repository.ts';
import { authTransaction, permissionReader, permissionSetReader, sqlUtc } from '../auth/repository.ts';
import type { EmployeeListRow, EmployeesStore, EmployeesTransaction } from './store.ts';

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
// Keep the same explicit projection as the write-side read. JSON numbers lose
// decimal scale, so money and leave balances must travel as strings.
const detailFields: Record<string, SQLWrapper> = { ...fullFields };
for (const key of employeeFieldKeys) {
  const { kind } = employeeFieldDefinitions[key];
  if (kind === 'decimal' || kind === 'money') detailFields[key] = sql`CAST(${employees[key]} AS CHAR)`;
}
const detailProjection = snapshotProjector<{ kind: 'employee'; body: typeof detailFields }>()('employee', detailFields);
function literalLike(value: string) { return value.replaceAll('!', '!!').replaceAll('%', '!%').replaceAll('_', '!_'); }

function employeeListPredicate(input: EmployeeListInput, status: SQL | typeof employees.employmentStatus) {
  return and(
    input.branchId ? eq(employees.branchId, input.branchId) : undefined,
    input.departmentId ? eq(employees.departmentId, input.departmentId) : undefined,
    input.employmentStatus ? sql`${status} = ${input.employmentStatus}` : undefined,
    input.cursor ? gt(employees.employeeNumberKey, input.cursor) : undefined,
    input.q ? or(sql`${employees.employeeNumberKey} LIKE LOWER(${literalLike(input.q) + '%'}) ESCAPE '!'`,
      sql`${employees.fullName} LIKE ${'%' + literalLike(input.q) + '%'} ESCAPE '!'`,
      sql`${employees.jobTitle} LIKE ${'%' + literalLike(input.q) + '%'} ESCAPE '!'`,
      sql`${employees.jobTitleEn} LIKE ${'%' + literalLike(input.q) + '%'} ESCAPE '!'`,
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
type DirectoryEntry = EmployeeListRow & {
  previousStatus: EmployeeListRow['employmentStatus'] | null;
  todayStatus: EmployeeListRow['employmentStatus'] | null;
};
const directoryProject = snapshotProjector<{ kind: 'directory'; body: DirectoryEntry }>();

// Without a status filter, page membership does not depend on the clock. Read the
// bounded page and clock together. The operational-day engine still decides which
// boundary applies, including gaps, scheduled changes and the first effective day.
async function directoryPage(tx: DatabaseTransaction, input: EmployeeListInput, limit: number, now: Date) {
  const today = riyadhNow(now).date, previous = shiftDate(today, -1);
  const fields = directoryProject('directory', { ...summaryFields, cursorKey: employees.employeeNumberKey,
    previousStatus: sql`prior_change.status`, todayStatus: sql`today_change.status` });
  const where = employeeListPredicate(input, employees.employmentStatus);
  const page = sql`(${fields} FROM ${employees}
    INNER JOIN ${branches} ON ${branches.id} = ${employees.branchId}
    INNER JOIN ${departments} ON ${departments.id} = ${employees.departmentId} AND ${departments.branchId} = ${employees.branchId}
    LEFT JOIN (SELECT employee_id, MAX(starts_on) AS last_start FROM ${statusChanges}
      WHERE starts_on <= ${previous} GROUP BY employee_id) AS latest ON latest.employee_id = ${employees.id}
    LEFT JOIN ${statusChanges} AS prior_change ON prior_change.employee_id = ${employees.id} AND prior_change.starts_on = latest.last_start
    LEFT JOIN ${statusChanges} AS today_change ON today_change.employee_id = ${employees.id} AND today_change.starts_on = ${today}
    ${where ? sql`WHERE ${where}` : sql.empty()}
    ORDER BY ${employees.employeeNumberKey} ASC LIMIT ${limit})`;
  const rows = await buildSnapshotQuery(tx, now, undefined, [], page);
  const { clock } = await readSnapshot(rows.filter(row => row.kind !== 'directory'), now, null);
  if (clock.asOf !== null && clock.asOf !== today && clock.asOf !== previous) {
    throw new Error('Unexpected directory date.');
  }
  return rows.filter(row => row.kind === 'directory').map(row => {
    const { todayStatus, previousStatus, ...employee } = JSON.parse(row.body) as DirectoryEntry;
    if (clock.asOf === previous) employee.employmentStatus = previousStatus ?? employee.employmentStatus;
    if (clock.asOf === today) employee.employmentStatus = todayStatus ?? previousStatus ?? employee.employmentStatus;
    return employee;
  }).sort((a, b) => Buffer.compare(Buffer.from(a.cursorKey), Buffer.from(b.cursorKey)));
}

function employeesTransaction(tx: DatabaseTransaction, scope: 'directory' | 'full'): EmployeesTransaction {
  const directory = permissionReader(tx);
  return {
    ...leaveTransaction(tx), ...authTransaction(tx), ...writeOperationsTransaction(tx), ...employeeDraftsTransaction(tx),
    // Only listing needs a single grant. Detail, drafts and writes retain the full section scope.
    readAuthorization: scope === 'directory'
      ? (hash, code, lock) => code === 'employees.read' && !lock ? directory(hash, code, false) : Promise.resolve(null)
      : permissionSetReader(tx, employeePermissions),
    async employeeSnapshot(id, now, sections) {
      const detail = sql`${detailProjection} FROM ${employees}
        INNER JOIN ${branches} ON ${branches.id} = ${employees.branchId}
        INNER JOIN ${departments} ON ${departments.id} = ${employees.departmentId} AND ${departments.branchId} = ${employees.branchId}
        WHERE ${employees.id} = ${id}`;
      const rows = await buildSnapshotQuery(tx, now, id, sections, detail);
      const row = rows.find(item => item.kind === 'employee');
      if (!row) return null;
      const employee = JSON.parse(row.body) as Employee;
      if (employee.id !== id) throw new Error('Employee snapshot mismatch.');
      if (employee.allowRedirection !== null) employee.allowRedirection = Boolean(employee.allowRedirection);
      const snapshot = await readSnapshot(rows.filter(item => item.kind !== 'employee'), now, employee.annualLeaveOpeningBalance);
      return { employee, snapshot };
    },
    async listEmployees(input, limit, now) {
      if (!input.employmentStatus) return directoryPage(tx, input, limit, now);
      // A status filter must run before LIMIT, so resolve the date first.
      const { asOf } = await this.leaveClock(now);
      const rows = await buildEmployeeListQuery(tx, input, limit, asOf);
      return rows as EmployeeListRow[];
    },
    async getLeaveEmployee(id, access) {
      // Protect the employee version on save without locking shared branch or department rows.
      const query = tx.select({ id: employees.id, version: employees.version, joinedOn: employees.joinedOn,
        annualLeaveOpeningBalance: employees.annualLeaveOpeningBalance }).from(employees)
        .where(eq(employees.id, id)).limit(1);
      const [row] = await (access === 'read' ? query : query.for('update'));
      return row ?? null;
    },
    async getEmployee(id, asOf) {
      const query = tx.select({ ...fullFields, employmentStatus: statusAt(asOf) }).from(employees)
        .innerJoin(branches, eq(branches.id, employees.branchId))
        .innerJoin(departments, and(eq(departments.id, employees.departmentId), eq(departments.branchId, employees.branchId)))
        .where(eq(employees.id, id)).limit(1);
      const [row] = await query.for('update');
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
      await touchSources(tx);
      await tx.insert(employees).values({ ...employee, createdAt: sqlUtc(now), updatedAt: sqlUtc(now) });
    },
    async updateEmployee(id, expectedVersion, employee, now) {
      await touchSources(tx);
      const {annualLeaveOpeningBalance: _protected, ...general} = employee;
      const [result] = await tx.update(employees).set({ ...general, version: sql`${employees.version} + 1`, updatedAt: sqlUtc(now) })
        .where(and(eq(employees.id, id), eq(employees.version, expectedVersion)));
      return result.affectedRows === 1;
    },
    async changeEmployeeStatus(id, expectedVersion, employmentStatus, now) {
      await touchSources(tx);
      const [result] = await tx.update(employees).set({ employmentStatus, version: sql`${employees.version} + 1`, updatedAt: sqlUtc(now) })
        .where(and(eq(employees.id, id), eq(employees.version, expectedVersion)));
      return result.affectedRows === 1;
    },
  };
}
export function createEmployeesStore(connection: DatabaseConnection): EmployeesStore {
  return { transaction: (work, scope = 'full') => connection.transaction(tx => work(employeesTransaction(tx, scope))) };
}
