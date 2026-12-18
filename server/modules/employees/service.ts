import { authorizeSection, confirmChange, initialSections, profile } from './leave-service.ts';
import { checkDates, previewLeaveInput, writeLeaveInput } from './leave-validation.ts';
import { createEmployeeDraftActions, checkFinalDraft, consumeFinalDraft } from './drafts-service.ts';
import { randomUUID } from 'node:crypto';
import type { Employee, EmployeeEditableFields, EmployeeMutationResult } from '../../../shared/employees/contracts.ts';
import type { AuthRequest, AuthService } from '../auth/service.ts';
import type { AuthAudit, AuthUser } from '../auth/store.ts';
import { AuthFault } from '../auth/errors.ts';
import { executeWriteOperation, WriteOperationConflict } from '../../core/write-operations/service.ts';
import { employeeDuplicateReason, EmployeesFault } from './errors.ts';
import type { EmployeeAccess, EmployeesStore, EmployeesTransaction } from './store.ts';
import { changeStatusInput, createInput, detailInput, employeeFieldNames, listInput, updateInput } from './validation.ts';
import { readEmployeeMutation } from './write-response.ts';

// Server-owned allowlist. Unrecognized actions always take the write locks.
const snapshotActions = new Set(['employees.list', 'employees.detail', 'employees.leave.preview', 'employees.drafts.list']);
const maximumVersion = 4_294_967_295;
const editableFields = employeeFieldNames.filter((key): key is keyof EmployeeEditableFields => key !== 'employmentStatus');
type Permission = 'employees.read' | 'employees.create' | 'employees.update' | 'employees.change_status';
type WriteAction = 'employees.leave.save' | 'employees.create' | 'employees.update' | 'employees.change_status';
type Options = { secret?: string; now?: () => Date };

export function createEmployeesService(store: EmployeesStore, auth: AuthService, options: Options = {}) {
  const secret = options.secret ?? randomUUID();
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
        const mode = snapshotActions.has(action) ? 'read' : 'write';
        actor = (await auth.authorizeInTransaction(tx, request, permission, clock(), current => { actor = current; }, mode)).user;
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
  async function references(tx: EmployeesTransaction, access: EmployeeAccess, branchId: string, departmentId?: string) {
    const branch = await tx.getBranch(branchId, access);
    if (!branch) throw new EmployeesFault('EMPLOYEES_BRANCH_NOT_FOUND');
    const department = departmentId ? await tx.getDepartment(branchId, departmentId, access) : null;
    if (departmentId && !department) throw new EmployeesFault('EMPLOYEES_DEPARTMENT_NOT_FOUND');
    if (access === 'write' && (!branch.nameEn?.trim() || !department?.nameEn?.trim())) throw new EmployeesFault('EMPLOYEES_REFERENCE_INCOMPLETE');
  }
  async function leaveEmployee(tx: EmployeesTransaction, id: string, access: EmployeeAccess) {
    const row = await tx.getLeaveEmployee(id, access);
    if (!row) throw new EmployeesFault('EMPLOYEES_NOT_FOUND');
    return row;
  }
  const safeValues = (row: Pick<Employee, 'branchId' | 'departmentId' | 'employmentStatus' | 'version'>) => ({
    branchId: row.branchId, departmentId: row.departmentId, employmentStatus: row.employmentStatus, version: row.version,
  });
  function checkVersion(row: Pick<Employee, 'version'>, expected: number, changed: boolean) {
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
      const rows = await tx.listEmployees(parsed, 26, (await tx.leaveClock(clock())).asOf);
      // A matching joined row proves the requested references exist. An empty list still needs validation.
      if (parsed.branchId && !rows.length) await references(tx, 'read', parsed.branchId, parsed.departmentId);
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
      const value = await tx.getEmployee(parsed.employeeId, undefined, 'read');
      if (!value) throw new EmployeesFault('EMPLOYEES_NOT_FOUND');
      value.leave = await profile(tx, actor, value, clock());
      await tx.appendAudit({ ...audit(request, 'employees.detail', actor, 'success', value.id), entityVersion: value.version });
      return { employee: value };
    }, parsed.employeeId);
  }
  async function create(request: AuthRequest, input: ReturnType<typeof createInput>): Promise<EmployeeMutationResult> {
    const parsed = createInput(input); await auth.checkMutation(request);
    return guarded(request, 'employees.create', 'employees.create', (tx, actor) => {
      const changes = initialSections(parsed.employee,parsed.initial,actor);
      return writeOperation(
      request, tx, actor, 'employees.create', parsed.operationId, { schemaVersion: parsed.schemaVersion, initial: JSON.stringify(parsed.initial), ...parsed.employee, ...(parsed.draft ?? {}) }, async () => {
        await checkFinalDraft(tx, actor, parsed.draft, null, null);
        await references(tx, 'write', parsed.employee.branchId, parsed.employee.departmentId);
        const value = { ...parsed.employee, id: randomUUID(), version: 1 };
        await tx.insertEmployee(value, clock());
        for (const change of changes) await tx.putSection(value.id,change,{ section:change.section,version:1,actorId:actor.id,
          before:null,after:change.value,createdAt:clock().toISOString(),reason:'' });
        await consumeFinalDraft(tx, actor.id, parsed.draft);
        if (parsed.draft) await tx.appendAudit({ ...audit(request, 'employees.drafts.complete', actor, 'success', parsed.draft.draftId), entityVersion: parsed.draft.draftVersion });
        await tx.appendAudit({ ...audit(request, 'employees.create', actor, 'success', value.id), entityVersion: value.version,
          afterValues: safeValues(value), metadata: { operationId: parsed.operationId, changedFields: [...employeeFieldNames] } });
        return { employeeId: value.id, version: value.version, changed: true };
      });
    });
  }
  async function update(request: AuthRequest, input: ReturnType<typeof updateInput>): Promise<EmployeeMutationResult> {
    const parsed = updateInput(input); await auth.checkMutation(request);
    return guarded(request, 'employees.update', 'employees.update', (tx, actor) => writeOperation(
      request, tx, actor, 'employees.update', parsed.operationId,
      { schemaVersion: parsed.schemaVersion, employeeId: parsed.employeeId, expectedVersion: parsed.expectedVersion, ...parsed.employee, ...(parsed.draft ?? {}) }, async () => {
        await checkFinalDraft(tx, actor, parsed.draft, parsed.employeeId, parsed.expectedVersion);
        const before = await tx.getEmployee(parsed.employeeId,(await tx.leaveClock(clock())).asOf);
        if(!before) throw new EmployeesFault('EMPLOYEES_NOT_FOUND');
        if (Object.hasOwn(parsed.employee,'annualLeaveOpeningBalance') && before.annualLeaveOpeningBalance !== parsed.employee.annualLeaveOpeningBalance) throw new EmployeesFault('EMPLOYEES_LEAVE_PROTECTED');
        if (before.joinedOn !== parsed.employee.joinedOn) checkDates(parsed.employee.joinedOn, await tx.leaveData(before.id,before.annualLeaveOpeningBalance));
        const changedFields = editableFields.filter(key => Object.hasOwn(parsed.employee,key) && before[key] !== parsed.employee[key]);
        const changed = changedFields.length > 0; checkVersion(before, parsed.expectedVersion, changed);
        await references(tx, 'write', parsed.employee.branchId, parsed.employee.departmentId);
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
        const today = await tx.leaveClock(clock());
        if (!today.day) throw new EmployeesFault('EMPLOYEES_LEAVE_CLOCK');
        const before = await tx.getEmployee(parsed.employeeId,today.day);
        if (!before) throw new EmployeesFault('EMPLOYEES_NOT_FOUND');
        const changed = before.employmentStatus !== parsed.employmentStatus;
        const {status} = await tx.leaveData(before.id,before.annualLeaveOpeningBalance);
        if (today.day < before.joinedOn) throw new EmployeesFault('EMPLOYEES_LEAVE_BEFORE_JOIN');
        if (changed && status.some(r=>r.start===today.day)) throw new EmployeesFault('EMPLOYEES_STATUS_DUPLICATE');
        checkVersion(before, parsed.expectedVersion, changed);
        if (changed && !await tx.changeEmployeeStatus(before.id, before.version, parsed.employmentStatus, clock())) throw new EmployeesFault('EMPLOYEES_CONFLICT');
        if (changed) {
          const value = [...status,{start:today.day,status:parsed.employmentStatus,reference:''}].sort((a,b)=>a.start.localeCompare(b.start));
          await tx.putSection(before.id,{section:'status',value},{section:'status',version:before.version+1,actorId:actor.id,
            before:status,after:value,createdAt:clock().toISOString(),reason:''});
        }
        const after = { ...before, employmentStatus: parsed.employmentStatus, version: before.version + Number(changed) };
        await tx.appendAudit({ ...audit(request, changed ? 'employees.change_status' : 'employees.change_status.no_change', actor, 'success', before.id),
          entityVersion: after.version, beforeValues: safeValues(before), afterValues: safeValues(after),
          metadata: { operationId: parsed.operationId, changed, changedFields: changed ? ['employmentStatus'] : [] } });
        return { employeeId: before.id, version: after.version, changed };
      }), parsed.employeeId);
  }
  async function previewLeaveData(request: AuthRequest, input: ReturnType<typeof previewLeaveInput>) {
    const parsed = previewLeaveInput(input); await auth.checkMutation(request);
    return guarded(request,'employees.read','employees.leave.preview',async (tx,actor)=>{
      authorizeSection(actor,parsed.change.section,parsed.correction);
      const row = await leaveEmployee(tx, parsed.employeeId, 'read');
      checkVersion(row,parsed.expectedVersion,true);
      const snapshot = await tx.leaveSnapshot(row.id, row.annualLeaveOpeningBalance, clock());
      const result = confirmChange(parsed, row, snapshot.data, snapshot.clock, actor, secret);
      await tx.appendAudit({ ...audit(request,'employees.leave.preview',actor,'success',row.id),entityVersion:row.version });
      return result;
    },parsed.employeeId);
  }
  async function saveLeaveData(request: AuthRequest, input: ReturnType<typeof writeLeaveInput>) {
    const parsed = writeLeaveInput(input); await auth.checkMutation(request);
    return guarded(request,'employees.read','employees.leave.save',async (tx,actor)=>{
      authorizeSection(actor,parsed.change.section,parsed.correction);
      const {operationId,change,...payload} = parsed;
      return writeOperation(request,tx,actor,'employees.leave.save',operationId,{...payload,change:JSON.stringify(change)},async ()=>{
        const row = await leaveEmployee(tx, parsed.employeeId, 'write');
        checkVersion(row,parsed.expectedVersion,true);
        const snapshot = await tx.leaveSnapshot(row.id, row.annualLeaveOpeningBalance, clock());
        const review = confirmChange(parsed, row, snapshot.data, snapshot.clock, actor, secret);
        if (!review.canSave) throw new EmployeesFault('EMPLOYEES_LEAVE_CLOCK');
        if (review.preview !== parsed.preview) throw new EmployeesFault('EMPLOYEES_LEAVE_REVIEW');
        const version = row.version+1, now = clock();
        const saved = await tx.saveLeaveChange(row.id, row.version, change, { version, actorId:actor.id,
          createdAt:now.toISOString(), section:change.section, before:review.before, after:review.after, reason:parsed.reason });
        if (!saved) throw new EmployeesFault('EMPLOYEES_CONFLICT');
        await tx.appendAudit({...audit(request,'employees.leave.save',actor,'success',row.id),entityVersion:version,
          metadata:{operationId,changed:true}});
        return {employeeId:row.id,version,changed:true};
      });
    },parsed.employeeId);
  }
  return { list, detail, create, update, changeStatus, previewLeaveData, saveLeaveData, ...createEmployeeDraftActions(guarded, auth, clock) };
}
export type EmployeesService = ReturnType<typeof createEmployeesService>;
