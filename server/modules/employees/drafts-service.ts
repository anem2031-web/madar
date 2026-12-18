import { profile } from './leave-service.ts';
import type { EmployeeDraftFields } from '../../../shared/employees/drafts.ts';
import { randomUUID } from 'node:crypto';
import type { EmployeeDraftReference, SavedEmployeeDraft } from '../../../shared/employees/drafts.ts';
import type { AuthRequest, AuthService } from '../auth/service.ts';
import type { AuthUser } from '../auth/store.ts';
import { AuthFault } from '../auth/errors.ts';
import { hasPermission } from '../../core/permissions/guard.ts';
import { executeWriteOperation, WriteOperationConflict } from '../../core/write-operations/service.ts';
import type { EmployeesTransaction } from './store.ts';
import { EmployeesFault } from './errors.ts';
import { deleteDraftInput, draftDetailInput, draftListInput, readDeleteDraftReceipt, readDraftReceipt, readStoredDraftFields, saveDraftInput } from './drafts-validation.ts';

function authorizeDraftSections(actor:AuthUser,fields:EmployeeDraftFields) {
  if ((fields.restDays || fields.restStart) && !hasPermission(actor,'employees.rest.manage')) throw new AuthFault('AUTH_FORBIDDEN');
  if ((fields.openingRef || fields.openingMatched || fields.openingThrough || (fields.openingMode && fields.openingMode !== 'pending'))
      && !hasPermission(actor,'employees.opening.document')) throw new AuthFault('AUTH_FORBIDDEN');
}

export type DraftGuard = <T>(request: AuthRequest, permission: 'employees.read', action: string,
  work: (tx: EmployeesTransaction, actor: AuthUser) => Promise<T>, entityId?: string | null) => Promise<T>;

export async function checkFinalDraft(tx: EmployeesTransaction, owner: AuthUser, ref: EmployeeDraftReference | undefined,
  employeeId: string | null, baseVersion: number | null) {
  if (!ref) return;
  const row = await tx.getEmployeeDraft(ref.draftId, owner.id);
  if (!row) throw new EmployeesFault('EMPLOYEES_DRAFT_NOT_FOUND');
  authorizeDraftSections(owner,row.fields);
  if (row.version !== ref.draftVersion || row.employeeId !== employeeId || row.baseEmployeeVersion !== baseVersion)
    throw new EmployeesFault('EMPLOYEES_DRAFT_CONFLICT');
}
export async function consumeFinalDraft(tx: EmployeesTransaction, owner: string, ref: EmployeeDraftReference | undefined) {
  if (ref && !await tx.consumeEmployeeDraft(ref.draftId, owner, ref.draftVersion)) throw new Error('Draft consumption could not complete.');
}
export function createEmployeeDraftActions(guarded: DraftGuard, auth: AuthService, clock: () => Date) {
  function event(request: AuthRequest, actor: AuthUser, action: string, row?: Pick<SavedEmployeeDraft, 'id' | 'version'>) {
    return { eventId: randomUUID(), occurredAt: clock(), actorUserId: actor.id, actorRoleId: actor.roleId, actorRoleCode: actor.roleCode,
      module: 'employees' as const, action, entityId: row?.id ?? null, entityVersion: row?.version,
      requestId: request.requestId, result: 'success' as const, reasonCode: null };
  }
  const permission = (employeeId: string | null) => employeeId ? 'employees.update' as const : 'employees.create' as const;
  async function authorize(tx: EmployeesTransaction, request: AuthRequest, employeeId: string | null) {
    await auth.authorizeInTransaction(tx, request, permission(employeeId), clock());
  }
  return {
    async deleteDraft(request: AuthRequest, input: unknown) {
      const parsed = deleteDraftInput(input); await auth.checkMutation(request);
      return guarded(request, 'employees.read', 'employees.drafts.delete', async (tx, actor) => {
        // The kind is bound to the receipt input, then checked against the owned
        // row on first execution. This permits authorization after deletion too.
        await auth.authorizeInTransaction(tx, request, parsed.kind === 'create' ? 'employees.create' : 'employees.update', clock());
        try {
          const result = await executeWriteOperation(tx, { operationId: parsed.operationId, actorUserId: actor.id,
            operationCode: 'employees.drafts.delete', input: { ...parsed }, now: clock(), readResponse: readDeleteDraftReceipt,
            execute: async () => {
              const row = await tx.getEmployeeDraft(parsed.draftId, actor.id);
              if (!row) throw new EmployeesFault('EMPLOYEES_DRAFT_NOT_FOUND');
              if (row.version !== parsed.expectedVersion || (row.employeeId ? 'update' : 'create') !== parsed.kind)
                throw new EmployeesFault('EMPLOYEES_DRAFT_CONFLICT');
              if (!await tx.consumeEmployeeDraft(row.id, actor.id, row.version)) throw new Error('Draft deletion could not complete.');
              await tx.appendAudit(event(request, actor, 'employees.drafts.delete', row));
              return { draftId: row.id, version: row.version, kind: parsed.kind, deleted: true as const };
            } });
          // A receipt never substitutes a different target or kind.
          if (result.value.draftId !== parsed.draftId || result.value.version !== parsed.expectedVersion || result.value.kind !== parsed.kind)
            throw new WriteOperationConflict();
          if (result.replayed) await tx.appendAudit({ ...event(request, actor, 'employees.drafts.delete.replay',
            { id: result.value.draftId, version: result.value.version }), metadata: { operationId: parsed.operationId, replayed: true } });
          return result.value;
        } catch (error) {
          if (error instanceof WriteOperationConflict) throw new EmployeesFault('EMPLOYEES_OPERATION_CONFLICT');
          throw error;
        }
      }, parsed.draftId);
    },
    async listDrafts(request: AuthRequest, input: unknown) {
      const parsed = draftListInput(input);
      return guarded(request, 'employees.read', 'employees.drafts.list', async (tx, actor) => {
        const create = hasPermission(actor, 'employees.create'), update = hasPermission(actor, 'employees.update');
        if (!create && !update) throw new AuthFault('AUTH_FORBIDDEN');
        const rows = await tx.listEmployeeDrafts(actor.id, parsed.cursor, create, update), drafts = rows.slice(0, 25);
        await tx.appendAudit({ ...event(request, actor, 'employees.drafts.list'), metadata: { count: drafts.length } });
        return { drafts, ...(rows.length > 25 ? { nextCursor: drafts[24].id } : {}) };
      });
    },
    async openDraft(request: AuthRequest, input: unknown) {
      const parsed = draftDetailInput(input);
      return guarded(request, 'employees.read', 'employees.drafts.open', async (tx, actor) => {
        const row = await tx.getEmployeeDraft(parsed.draftId, actor.id);
        if (!row) throw new EmployeesFault('EMPLOYEES_DRAFT_NOT_FOUND');
        await authorize(tx, request, row.employeeId);
        authorizeDraftSections(actor,row.fields);
        const employee = row.employeeId ? await tx.getEmployee(row.employeeId, undefined, 'read') : null;
        if (employee) employee.leave = await profile(tx, actor, employee, clock());
        const conflict = !!row.employeeId && (!employee || employee.version !== row.baseEmployeeVersion);
        await tx.appendAudit(event(request, actor, 'employees.drafts.open', row));
        const { ownerUserId: _owner, ...draft } = row;
        return { draft: { ...draft, fields: readStoredDraftFields(draft.fields) }, employee, conflict };
      }, parsed.draftId);
    },
    async saveDraft(request: AuthRequest, input: unknown) {
      const parsed = saveDraftInput(input); await auth.checkMutation(request);
      return guarded(request, 'employees.read', 'employees.drafts.save', async (tx, actor) => {
        await authorize(tx, request, parsed.employeeId);
        authorizeDraftSections(actor,parsed.fields);
        try {
          const result = await executeWriteOperation(tx, { operationId: parsed.operationId, actorUserId: actor.id,
            operationCode: 'employees.drafts.save', input: { schemaVersion: parsed.schemaVersion, draftId: parsed.draftId, expectedVersion: parsed.expectedVersion,
              employeeId: parsed.employeeId, baseEmployeeVersion: parsed.baseEmployeeVersion, step: parsed.step, ...parsed.fields },
            now: clock(), readResponse: readDraftReceipt, execute: async () => {
              const before = await tx.getEmployeeDraft(parsed.draftId, actor.id);
              if ((!before && parsed.expectedVersion !== 0) || (before && (before.version !== parsed.expectedVersion
                || before.employeeId !== parsed.employeeId || before.baseEmployeeVersion !== parsed.baseEmployeeVersion
                || before.version >= 4_294_967_295))) throw new EmployeesFault('EMPLOYEES_DRAFT_CONFLICT');
              if (parsed.employeeId && !await tx.getEmployee(parsed.employeeId)) throw new EmployeesFault('EMPLOYEES_NOT_FOUND');
              const row: SavedEmployeeDraft = { id: parsed.draftId, ownerUserId: actor.id, employeeId: parsed.employeeId,
                baseEmployeeVersion: parsed.baseEmployeeVersion, fields: parsed.fields, step: parsed.step,
                version: (before?.version ?? 0) + 1, updatedAt: clock().toISOString().slice(0, 23).replace('T', ' ') };
              if (before) {
                if (!await tx.updateEmployeeDraft(row, before.version, clock())) throw new Error('Draft update could not complete.');
              } else await tx.insertEmployeeDraft(row, clock());
              await tx.appendAudit(event(request, actor, 'employees.drafts.save', row));
              return { draftId: row.id, version: row.version };
            } });
          if (result.replayed) await tx.appendAudit({ ...event(request, actor, 'employees.drafts.save.replay',
            { id: result.value.draftId, version: result.value.version }), metadata: { operationId: parsed.operationId, replayed: true } });
          return result.value;
        } catch (error) {
          if (error instanceof WriteOperationConflict) throw new EmployeesFault('EMPLOYEES_OPERATION_CONFLICT');
          throw error;
        }
      }, parsed.draftId);
    },
  };
}
