import { blankLeave, onDay } from '../../../../shared/employees/leave-data.ts';
import type { LeaveData, Revision } from '../../../../shared/employees/leave-data.ts';
import type { SavedEmployeeDraft } from '../../../../shared/employees/drafts.ts';
import type { Employee } from '../../../../shared/employees/contracts.ts';
import type { AuthUser } from '../../auth/store.ts';
import type { Branch, Department } from '../../organization/store.ts';
import { createMemoryOrganizationStore } from '../../organization/tests/memory-store.ts';
import type { EmployeeListRow, EmployeesStore, EmployeesTransaction, StoredEmployee } from '../store.ts';

// Synthetic fixture only: serialization and snapshots model atomic commit, not
// TiDB locks, query plans, collation or connection capacity.
export function createMemoryEmployeesStore(initialUsers: AuthUser[] = [], initialBranches: Branch[] = [],
  initialDepartments: Department[] = [], initialEmployees: StoredEmployee[] = []) {
  const organizationStore = createMemoryOrganizationStore(initialUsers, initialBranches, initialDepartments);
  let leave = new Map<string,LeaveData>(), history = new Map<string,Revision[]>();
  const timing = { day:'2026-11-30' as string|null, asOf:'2026-11-30', next:null as string|null, revision:1 };
  let employees = new Map(initialEmployees.map(row => [row.id, structuredClone(row)]));
  let drafts = new Map<string, SavedEmployeeDraft>();
  let failWrite = false;
  const normalized = (value: string) => value.trim().toLowerCase();
  const duplicate = (key: string) => Object.assign(new Error(`Duplicate entry for key '${key}'`), { code: 'ER_DUP_ENTRY', errno: 1062 });
  function unique(rows: Map<string, StoredEmployee>, row: StoredEmployee) {
    for (const other of rows.values()) if (other.id !== row.id) {
      if (normalized(other.employeeNumber) === normalized(row.employeeNumber)) throw duplicate('uq_employees_employee_number');
      if (row.biometricNumber !== null && other.biometricNumber !== null
        && normalized(other.biometricNumber) === normalized(row.biometricNumber)) throw duplicate('uq_employees_biometric_number');
    }
  }
  const afterWrite = () => { if (failWrite) throw new Error('Synthetic employee write failure.'); };
  const store: EmployeesStore = {
    transaction: work => organizationStore.transaction(async base => {
      const copy = structuredClone(employees), draftCopy = structuredClone(drafts);
      const hydrate = async (row: StoredEmployee): Promise<Employee> => {
        const branch = await base.getBranch(row.branchId), department = await base.getDepartment(row.branchId, row.departmentId);
        if (!branch || !department) throw new Error('Synthetic employee references are invalid.');
        return { ...structuredClone(row), branchName: branch.name, branchNameEn: branch.nameEn,
          departmentName: department.name, departmentNameEn: department.nameEn };
      };
      const data = structuredClone(leave), log = structuredClone(history);
      const current = (row:StoredEmployee, day?:string|null) => ({ ...row, employmentStatus: onDay(data.get(row.id)?.status ?? [], day ?? null)?.status ?? row.employmentStatus });
      const tx: EmployeesTransaction = {
        async employeeSnapshot(id, now, sections) {
          const employee = await tx.getEmployee(id);
          if (!employee) return null;
          return { employee, snapshot: await tx.leaveSnapshot(id, employee.annualLeaveOpeningBalance, now, sections) };
        },
        async leaveClock() { return {...timing}; },
        async leaveData(id,amount) { return structuredClone(data.get(id) ?? blankLeave(amount)); },
        async leaveSnapshot(id,amount,_now,sections=[]) {
          return structuredClone({ data: data.get(id) ?? blankLeave(amount), clock: timing,
            history: (log.get(id)??[]).filter(r=>sections.includes(r.section)) });
        },
        async putSection(id,change,revision) {
          data.set(id,{...data.get(id)??blankLeave(copy.get(id)!.annualLeaveOpeningBalance),[change.section]:structuredClone(change.value)});
          log.set(id,[structuredClone(revision),...log.get(id)??[]]); afterWrite();
        },
        async saveLeaveChange(id, version, change, revision) {
          const row=copy.get(id); if (!row || row.version!==version) return false;
          const amount = change.section === 'opening' ? change.value.amount : row.annualLeaveOpeningBalance;
          copy.set(id,{...row,version:version+1,annualLeaveOpeningBalance:amount});
          await tx.putSection(id, change, revision);
          return true;
        },
        ...base,
        async listEmployeeDrafts(owner, cursor, create, update) { return [...draftCopy.values()].filter(r => r.ownerUserId === owner && (!cursor || r.id > cursor) && (r.employeeId ? update : create)).sort((a,b) => a.id.localeCompare(b.id)).slice(0,26).map(({fields: _fields, ownerUserId: _owner, ...r}) => r); },
        async getEmployeeDraft(id, owner) { const r = draftCopy.get(id); return r?.ownerUserId === owner ? structuredClone(r) : null; },
        async insertEmployeeDraft(row) { if (draftCopy.has(row.id)) throw new Error('Synthetic duplicate draft'); draftCopy.set(row.id, structuredClone(row)); afterWrite(); },
        async updateEmployeeDraft(row, expected) { const before=draftCopy.get(row.id); if (!before || before.ownerUserId!==row.ownerUserId || before.version!==expected) return false; draftCopy.set(row.id,structuredClone(row)); afterWrite(); return true; },
        async consumeEmployeeDraft(id, owner, expected) { const r=draftCopy.get(id); if (!r || r.ownerUserId!==owner || r.version!==expected) return false; draftCopy.delete(id); afterWrite(); return true; },
        async listEmployees(input, limit) {
          const day = timing.asOf;
          const rows = [...copy.values()].map(row=>current(row,day)).filter(row => (!input.branchId || row.branchId === input.branchId)
            && (!input.departmentId || row.departmentId === input.departmentId)
            && (!input.employmentStatus || row.employmentStatus === input.employmentStatus)
            && (!input.cursor || normalized(row.employeeNumber) > input.cursor)
            && (!input.q || row.jobTitle.includes(input.q) || row.jobTitleEn?.includes(input.q) || row.fullName.includes(input.q) || row.fullNameEn?.includes(input.q)
              || normalized(row.employeeNumber).startsWith(input.q.toLowerCase())))
            .sort((a, b) => normalized(a.employeeNumber) < normalized(b.employeeNumber) ? -1 : 1).slice(0, limit);
          return Promise.all(rows.map(async row => {
            const value = await hydrate(row);
            const { id, version, employeeNumber, fullName, fullNameEn, branchId, departmentId, branchName, branchNameEn,
              departmentName, departmentNameEn, jobTitle, jobTitleEn, joinedOn, employmentStatus } = value;
            return { id, version, employeeNumber, fullName, fullNameEn, branchId, departmentId, branchName, branchNameEn,
              departmentName, departmentNameEn, jobTitle, jobTitleEn, joinedOn,
              employmentStatus, cursorKey: normalized(employeeNumber) } satisfies EmployeeListRow;
          }));
        },
        async getLeaveEmployee(id) { return structuredClone(copy.get(id) ?? null); },
        async getEmployee(id,day) { const row = copy.get(id); return row ? hydrate(current(row,day)) : null; },
        async insertEmployee(row) {
          if (copy.has(row.id)) throw new Error('Synthetic duplicate employee identifier.');
          unique(copy, row); copy.set(row.id, structuredClone(row)); afterWrite();
        },
        async updateEmployee(id, version, changes) {
          const before = copy.get(id); if (!before || before.version !== version) return false;
          const row = { ...before, ...changes, version: before.version + 1 };
          unique(copy, row); copy.set(id, row); afterWrite(); return true;
        },
        async changeEmployeeStatus(id, version, employmentStatus) {
          const before = copy.get(id); if (!before || before.version !== version) return false;
          copy.set(id, { ...before, employmentStatus, version: before.version + 1 }); afterWrite(); return true;
        },
      };
      const result = await work(tx); employees = copy; drafts = draftCopy; leave=data; history=log; return result;
    }),
  };
  return { ...store, organizationStore, timing, get leave(){return leave;}, get history(){return history;},
    get users() { return organizationStore.users; }, get sessions() { return organizationStore.sessions; },
    get branches() { return organizationStore.branches; }, get departments() { return organizationStore.departments; },
    get events() { return organizationStore.events; }, get receipts() { return organizationStore.receipts; },
    get drafts() { return drafts; }, get employees() { return employees; }, setAuditFailure: organizationStore.setAuditFailure,
    setReceiptFailure: organizationStore.setReceiptFailure, setBeforeTransaction: organizationStore.setBeforeTransaction,
    setWriteFailure(value: boolean) { failWrite = value; },
  };
}
