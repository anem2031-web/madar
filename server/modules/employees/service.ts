import { createEmployeeDraftActions, checkFinalDraft, consumeFinalDraft } from './drafts-service.ts';
import { randomUUID } from 'node:crypto';
import type { Employee, EmployeeEditableFields, EmployeeMutationResult } from '../../../shared/employees/contracts.ts';
import type { AuthRequest, AuthService } from '../auth/service.ts';
import type { AuthAudit, AuthUser } from '../auth/store.ts';
import { AuthFault } from '../auth/errors.ts';
import { executeWriteOperation, WriteOperationConflict } from '../../core/write-operations/service.ts';
import { employeeDuplicateReason, EmployeesFault } from './errors.ts';
import type { EmployeesStore, EmployeesTransaction } from './store.ts';
import { changeStatusInput, createInput, detailInput, employeeFieldNames, listInput, updateInput } from './validation.ts';
import { readEmployeeMutation } from './write-response.ts';

const maximumVersion = 4_294_967_295;
const editableFields = employeeFieldNames.filter((key): key is keyof EmployeeEditableFields => key !== 'employmentStatus');
type Permission = 'employees.read' | 'employees.create' | 'employees.update' | 'employees.change_status';
type WriteAction = 'employees.create' | 'employees.update' | 'employees.change_status';
type Options = { now?: () => Date };

export function createEmployeesService(store: EmployeesStore, auth: AuthService, options: Options = {}) {
  const clock = options.now ?? (() => new Date());
  function audit(request: AuthRequest, action: string, actor: AuthUser | null, result: 'success' | 'denied',
    entityId: string | null = null, reasonCode: string | null = null): AuthAudit {
    return { eventId: randomUUID(), occurredAt: clock(), actorUserId: actor?.id ?? null, actorRoleId: actor?.roleId ?? null,
      actorRoleCode: actor?.roleCode ?? null, module: 'employees', action, entityId, requestId: request.requestId, result, reasonCode };
  }
  async function guarded<T>(request: AuthRequest, permission: Permission, action: string,
    work: (tx: EmployeesTransaction, actor: AuthUser) => Promise<T>, entityId: string | null = null): Promise<T> {
    const execute = (operation: typeof work) => store.transaction(async tx => {
      let actor: AuthUser | null = null;
      try {
        // The approved initial scope is all branches. It comes from server policy,
        // never from a client-supplied scope or an employee identifier.
        actor = (await auth.authorizeInTransaction(tx, request, permission, clock(), current => { actor = current; })).user;
        return { value: await operation(tx, actor) };
      } catch (error) {
        if (!(error instanceof AuthFault || error instanceof EmployeesFault)) throw error;
        await tx.appendAudit(audit(request, action, actor, 'denied', entityId, error.reason));
        return { error };
      }
    });
    let outcome;
    try { outcome = await execute(work); }
    catch (error) {
      const duplicate = employeeDuplicateReason(error);
      if (!duplicate) throw error;
      // An INSERT/UPDATE or COMMIT duplicate must roll back the receipt, business
      // and audit first. A fresh transaction rechecks current authorization.
      outcome = await execute(async () => { throw new EmployeesFault(duplicate); });
    }
    if ('error' in outcome) throw outcome.error;
    return outcome.value;
  }
  async function references(tx: EmployeesTransaction, branchId: string, departmentId?: string, complete = false) {
    const branch = await tx.getBranch(branchId);
    if (!branch) throw new EmployeesFault('EMPLOYEES_BRANCH_NOT_FOUND');
    const department = departmentId ? await tx.getDepartment(branchId, departmentId) : null;
    if (departmentId && !department) throw new EmployeesFault('EMPLOYEES_DEPARTMENT_NOT_FOUND');
    if (complete && (!branch.nameEn?.trim() || !department?.nameEn?.trim())) throw new EmployeesFault('EMPLOYEES_REFERENCE_INCOMPLETE');
  }
  async function employee(tx: EmployeesTransaction, id: string) {
    const row = await tx.getEmployee(id);
    if (!row) throw new EmployeesFault('EMPLOYEES_NOT_FOUND');
    return row;
  }
  const safeValues = (row: Pick<Employee, 'branchId' | 'departmentId' | 'employmentStatus' | 'version'>) => ({
    branchId: row.branchId, departmentId: row.departmentId, employmentStatus: row.employmentStatus, version: row.version,
  });
  function checkVersion(row: Employee, expected: number, changed: boolean) {
    if (row.version !== expected || (changed && row.version >= maximumVersion)) throw new EmployeesFault('EMPLOYEES_CONFLICT');
  }
  async function writeOperation(request: AuthRequest, tx: EmployeesTransaction, actor: AuthUser, action: WriteAction,
    operationId: string, input: Record<string, string | number | boolean | null>, execute: () => Promise<EmployeeMutationResult>) {
    try {
      if (input.draftId) await auth.authorizeInTransaction(tx, request, 'employees.read', clock());
      const result = await executeWriteOperation(tx, { operationId, actorUserId: actor.id, operationCode: action,
        input, now: clock(), readResponse: readEmployeeMutation, execute });
      if (result.replayed) await tx.appendAudit({ ...audit(request, `${action}.replay`, actor, 'success', result.value.employeeId),
        entityVersion: result.value.version, metadata: { operationId, replayed: true } });
      return result.value;
    } catch (error) {
      if (error instanceof WriteOperationConflict) throw new EmployeesFault('EMPLOYEES_OPERATION_CONFLICT');
      throw error;
    }
  }
  async function list(request: AuthRequest, input: ReturnType<typeof listInput> = {}) {
    const parsed = listInput(input);
    return guarded(request, 'employees.read', 'employees.list', async (tx, actor) => {
      if (parsed.branchId) await references(tx, parsed.branchId, parsed.departmentId);
      const rows = await tx.listEmployees(parsed, 26);
      const employees = rows.slice(0, 25).map(({ cursorKey: _cursorKey, ...value }) => value);
      await tx.appendAudit({ ...audit(request, 'employees.list', actor, 'success'), metadata: {
        count: employees.length, filterTypes: ['q', 'branchId', 'departmentId', 'employmentStatus'].filter(key => Object.hasOwn(parsed, key)),
      } });
      return { employees, ...(rows.length > 25 ? { nextCursor: rows[24].cursorKey } : {}) };
    });
  }
  async function detail(request: AuthRequest, input: ReturnType<typeof detailInput>) {
    const parsed = detailInput(input);
    return guarded(request, 'employees.read', 'employees.detail', async (tx, actor) => {
      const value = await employee(tx, parsed.employeeId);
      await tx.appendAudit({ ...audit(request, 'employees.detail', actor, 'success', value.id), entityVersion: value.version });
      return { employee: value };
    }, parsed.employeeId);
  }
  async function create(request: AuthRequest, input: ReturnType<typeof createInput>): Promise<EmployeeMutationResult> {
    const parsed = createInput(input); await auth.checkMutation(request);
    return guarded(request, 'employees.create', 'employees.create', (tx, actor) => writeOperation(
      request, tx, actor, 'employees.create', parsed.operationId, { schemaVersion: parsed.schemaVersion, ...parsed.employee, ...(parsed.draft ?? {}) }, async () => {
        await checkFinalDraft(tx, actor.id, parsed.draft, null, null);
        await references(tx, parsed.employee.branchId, parsed.employee.departmentId, true);
        const value = { ...parsed.employee, id: randomUUID(), version: 1 };
        await tx.insertEmployee(value, clock());
        await consumeFinalDraft(tx, actor.id, parsed.draft);
        if (parsed.draft) await tx.appendAudit({ ...audit(request, 'employees.drafts.complete', actor, 'success', parsed.draft.draftId), entityVersion: parsed.draft.draftVersion });
        await tx.appendAudit({ ...audit(request, 'employees.create', actor, 'success', value.id), entityVersion: value.version,
          afterValues: safeValues(value), metadata: { operationId: parsed.operationId, changedFields: [...employeeFieldNames] } });
        return { employeeId: value.id, version: value.version, changed: true };
      }));
  }
  async function update(request: AuthRequest, input: ReturnType<typeof updateInput>): Promise<EmployeeMutationResult> {
    const parsed = updateInput(input); await auth.checkMutation(request);
    return guarded(request, 'employees.update', 'employees.update', (tx, actor) => writeOperation(
      request, tx, actor, 'employees.update', parsed.operationId,
      { schemaVersion: parsed.schemaVersion, employeeId: parsed.employeeId, expectedVersion: parsed.expectedVersion, ...parsed.employee, ...(parsed.draft ?? {}) }, async () => {
        await checkFinalDraft(tx, actor.id, parsed.draft, parsed.employeeId, parsed.expectedVersion);
        const before = await employee(tx, parsed.employeeId);
        const changedFields = editableFields.filter(key => before[key] !== parsed.employee[key]);
        const changed = changedFields.length > 0; checkVersion(before, parsed.expectedVersion, changed);
        await references(tx, parsed.employee.branchId, parsed.employee.departmentId, true);
        if (changed && !await tx.updateEmployee(before.id, before.version, parsed.employee, clock())) throw new EmployeesFault('EMPLOYEES_CONFLICT');
        await consumeFinalDraft(tx, actor.id, parsed.draft);
        if (parsed.draft) await tx.appendAudit({ ...audit(request, 'employees.drafts.complete', actor, 'success', parsed.draft.draftId), entityVersion: parsed.draft.draftVersion });
        const after = { ...before, ...parsed.employee, version: before.version + Number(changed) };
        await tx.appendAudit({ ...audit(request, changed ? 'employees.update' : 'employees.update.no_change', actor, 'success', before.id),
          entityVersion: after.version, beforeValues: safeValues(before), afterValues: safeValues(after),
          metadata: { operationId: parsed.operationId, changed, changedFields } });
        return { employeeId: before.id, version: after.version, changed };
      }), parsed.employeeId);
  }
  async function changeStatus(request: AuthRequest, input: ReturnType<typeof changeStatusInput>): Promise<EmployeeMutationResult> {
    const parsed = changeStatusInput(input); await auth.checkMutation(request);
    return guarded(request, 'employees.change_status', 'employees.change_status', (tx, actor) => writeOperation(
      request, tx, actor, 'employees.change_status', parsed.operationId,
      { schemaVersion: parsed.schemaVersion, employeeId: parsed.employeeId, expectedVersion: parsed.expectedVersion, employmentStatus: parsed.employmentStatus }, async () => {
        const before = await employee(tx, parsed.employeeId), changed = before.employmentStatus !== parsed.employmentStatus;
        checkVersion(before, parsed.expectedVersion, changed);
        if (changed && !await tx.changeEmployeeStatus(before.id, before.version, parsed.employmentStatus, clock())) throw new EmployeesFault('EMPLOYEES_CONFLICT');
        const after = { ...before, employmentStatus: parsed.employmentStatus, version: before.version + Number(changed) };
        await tx.appendAudit({ ...audit(request, changed ? 'employees.change_status' : 'employees.change_status.no_change', actor, 'success', before.id),
          entityVersion: after.version, beforeValues: safeValues(before), afterValues: safeValues(after),
          metadata: { operationId: parsed.operationId, changed, changedFields: changed ? ['employmentStatus'] : [] } });
        return { employeeId: before.id, version: after.version, changed };
      }), parsed.employeeId);
  }
  return { list, detail, create, update, changeStatus, ...createEmployeeDraftActions(guarded, auth, clock) };
}
export type EmployeesService = ReturnType<typeof createEmployeesService>;
