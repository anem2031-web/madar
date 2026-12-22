import { randomUUID } from 'node:crypto';
import type { CreateLeaveType, LeaveTypeDefinition, LeaveTypeList, LeaveTypeWriteResult, UpdateLeaveType } from '../../../shared/leave-center/contracts.ts';
import { executeWriteOperation, WriteOperationConflict } from '../../core/write-operations/service.ts';
import { hasPermission } from '../../core/permissions/guard.ts';
import { AuthFault } from '../auth/errors.ts';
import type { AuthRequest, AuthService } from '../auth/service.ts';
import type { AuthAudit, AuthUser } from '../auth/store.ts';
import { LeaveCenterFault } from './errors.ts';
import type { LeaveCenterStore, LeaveCenterTransaction } from './store.ts';
import { createInput, detailInput, listInput, updateInput } from './validation.ts';
import { readWriteResult } from './write-response.ts';

const maximumVersion = 4_294_967_295;
export function createLeaveCenterService(store: LeaveCenterStore, auth: AuthService, options: { now?: () => Date } = {}) {
  const clock = options.now ?? (() => new Date());
  const values = (row: LeaveTypeDefinition) => ({ name: row.name, nameEn: row.nameEn, state: row.state, policy: row.policy, version: row.version });
  function audit(request: AuthRequest, action: string, actor: AuthUser | null, result: 'success' | 'denied',
    entityId: string | null = null, reasonCode: string | null = null, operationId?: string): AuthAudit {
    return { eventId: randomUUID(), occurredAt: clock(), actorUserId: actor?.id ?? null, actorRoleId: actor?.roleId ?? null,
      actorRoleCode: actor?.roleCode ?? null, module: 'leave_center', action, entityId, requestId: request.requestId, result, reasonCode,
      ...(operationId ? { metadata: { operationId } } : {}) };
  }
  async function guarded<T>(request: AuthRequest, action: string, work: (tx: LeaveCenterTransaction, actor: AuthUser) => Promise<T>, entityId: string | null = null): Promise<T> {
    const outcome = await store.transaction(async tx => {
      let actor: AuthUser | null = null;
      try {
        actor = (await auth.authorizeInTransaction(tx, request, 'leave.types.read', clock(), current => { actor = current; },
          action === 'leave_center.list' ? 'read' : 'write')).user;
        if ((action === 'leave_center.create' && !hasPermission(actor, 'leave.types.create')) ||
            (action === 'leave_center.update' && !hasPermission(actor, 'leave.types.update'))) {
          throw new AuthFault('AUTH_FORBIDDEN');
        }
        return { value: await work(tx, actor) };
      } catch (error) {
        if (!(error instanceof AuthFault || error instanceof LeaveCenterFault)) throw error;
        await tx.appendAudit(audit(request, action, actor, 'denied', entityId, error.reason));
        return { error };
      }
    });
    if ('error' in outcome) throw outcome.error;
    return outcome.value;
  }
  async function writeOperation(request: AuthRequest, tx: LeaveCenterTransaction, actor: AuthUser, action: string,
    input: CreateLeaveType | UpdateLeaveType, execute: () => Promise<LeaveTypeWriteResult>): Promise<LeaveTypeWriteResult> {
    const { operationId, policy, ...fields } = input;
    try {
      const result = await executeWriteOperation(tx, { operationId, actorUserId: actor.id, operationCode: action,
        input: { ...fields, policy: JSON.stringify(policy) }, now: clock(), readResponse: readWriteResult, execute });
      if (result.replayed) await tx.appendAudit({ ...audit(request, `${action}.replay`, actor, 'success', result.value.leaveType.id, null, operationId),
        entityVersion: result.value.leaveType.version, metadata: { operationId, replayed: true } });
      return result.value;
    } catch (error) {
      if (error instanceof WriteOperationConflict) throw new LeaveCenterFault('LEAVE_CENTER_OPERATION_CONFLICT');
      throw error;
    }
  }
  async function list(request: AuthRequest, input: { cursor?: string } = {}): Promise<LeaveTypeList> {
    const parsed = listInput(input);
    return guarded(request, 'leave_center.list', async (tx, actor) => {
      const rows = await tx.listLeaveTypes(parsed.cursor, 26), leaveTypes = rows.slice(0, 25);
      await tx.appendAudit({ ...audit(request, 'leave_center.list', actor, 'success'), metadata: { count: leaveTypes.length } });
      return { leaveTypes, ...(rows.length > 25 ? { nextCursor: leaveTypes.at(-1)!.id } : {}) };
    });
  }
  async function detail(request: AuthRequest, input: { leaveTypeId: string }) {
    const parsed = detailInput(input);
    return guarded(request, 'leave_center.detail', async (tx, actor) => {
      const leaveType = await tx.getLeaveType(parsed.leaveTypeId);
      if (!leaveType) throw new LeaveCenterFault('LEAVE_CENTER_NOT_FOUND');
      await tx.appendAudit({ ...audit(request, 'leave_center.detail', actor, 'success', leaveType.id), entityVersion: leaveType.version });
      return { leaveType };
    }, parsed.leaveTypeId);
  }
  async function create(request: AuthRequest, input: CreateLeaveType): Promise<LeaveTypeWriteResult> {
    const parsed = createInput(input); await auth.checkMutation(request);
    return guarded(request, 'leave_center.create', (tx, actor) => writeOperation(request, tx, actor, 'leave_center.create', parsed, async () => {
      const value: LeaveTypeDefinition = { id: randomUUID(), name: parsed.name, nameEn: parsed.nameEn, policy: parsed.policy, state: 'draft', version: 1 };
      await tx.insertLeaveType(value, actor.id, clock());
      await tx.appendAudit({ ...audit(request, 'leave_center.create', actor, 'success', value.id, null, parsed.operationId), entityVersion: value.version, afterValues: values(value) });
      return { leaveType: value, changed: true };
    }));
  }
  async function update(request: AuthRequest, input: UpdateLeaveType): Promise<LeaveTypeWriteResult> {
    const parsed = updateInput(input); await auth.checkMutation(request);
    return guarded(request, 'leave_center.update', (tx, actor) => writeOperation(request, tx, actor, 'leave_center.update', parsed, async () => {
      const before = await tx.getLeaveType(parsed.leaveTypeId);
      if (!before) throw new LeaveCenterFault('LEAVE_CENTER_NOT_FOUND');
      const changed = before.name !== parsed.name || before.nameEn !== parsed.nameEn || JSON.stringify(before.policy) !== JSON.stringify(parsed.policy);
      if (before.version !== parsed.expectedVersion || (changed && before.version >= maximumVersion)) throw new LeaveCenterFault('LEAVE_CENTER_CONFLICT');
      if (changed && !await tx.updateLeaveType(before.id, before.version, { name: parsed.name, nameEn: parsed.nameEn, policy: parsed.policy }, actor.id, clock())) throw new LeaveCenterFault('LEAVE_CENTER_CONFLICT');
      const after = { ...before, name: parsed.name, nameEn: parsed.nameEn, policy: parsed.policy, version: before.version + Number(changed) };
      await tx.appendAudit({ ...audit(request, 'leave_center.update', actor, 'success', before.id, null, parsed.operationId), entityVersion: after.version,
        beforeValues: values(before), afterValues: values(after), metadata: { operationId: parsed.operationId, changed } });
      return { leaveType: after, changed };
    }), parsed.leaveTypeId);
  }
  return { list, detail, create, update };
}
export type LeaveCenterService = ReturnType<typeof createLeaveCenterService>;
