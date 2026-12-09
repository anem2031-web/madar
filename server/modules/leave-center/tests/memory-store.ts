import type { LeaveTypeDefinition } from '../../../../shared/leave-center/contracts.ts';
import type { AuthAudit, AuthSession, AuthUser } from '../../auth/store.ts';
import type { WriteOperationReceipt } from '../../../core/write-operations/store.ts';
import type { LeaveCenterStore, LeaveCenterTransaction } from '../store.ts';
import { normalizeAuditEvent } from '../../../core/audit/event.ts';

/** Synthetic transaction fixture only; does not model TiDB locks, indexes, or capacity. */
export function createMemoryLeaveCenterStore(initialUsers: AuthUser[] = [], initialDefinitions: LeaveTypeDefinition[] = []) {
  type Data = { users: Map<string, AuthUser>; sessions: Map<string, AuthSession>; events: AuthAudit[];
    leaveTypes: Map<string, LeaveTypeDefinition>; receipts: Map<string, WriteOperationReceipt>;
    throttles: Map<string, { count: number; expires: number }> };
  let data: Data = { users: new Map(initialUsers.map(row => [row.id, structuredClone(row)])), sessions: new Map(), events: [],
    leaveTypes: new Map(initialDefinitions.map(row => [row.id, structuredClone(row)])), receipts: new Map(), throttles: new Map() };
  let tail = Promise.resolve(), failAudit = false, failWrite = false, failReceipt = false;
  const afterWrite = () => { if (failWrite) throw new Error('Synthetic leave write failure.'); };
  const store: LeaveCenterStore = {
    async transaction(work) {
      let release!: () => void;
      const turn = new Promise<void>(resolve => { release = resolve; }), previous = tail; tail = turn; await previous;
      try {
        const copy: Data = { users: structuredClone(data.users), events: structuredClone(data.events), leaveTypes: structuredClone(data.leaveTypes),
          throttles: structuredClone(data.throttles),
          receipts: new Map([...data.receipts].map(([id, row]) => [id, { ...structuredClone(row), inputHash: Buffer.from(row.inputHash) }])),
          sessions: new Map([...data.sessions].map(([id, row]) => [id, { ...structuredClone(row), tokenHash: Buffer.from(row.tokenHash) }])) };
        const tx: LeaveCenterTransaction = {
          async findUserByUsername(name) { const row = [...copy.users.values()].find(user => user.username.trim().toLowerCase() === name); return row ? structuredClone(row) : null; },
          async getUser(id) { const row = copy.users.get(id); return row ? structuredClone(row) : null; },
          async getSession(hash) { return [...copy.sessions.values()].find(row => row.tokenHash.equals(hash)) ?? null; },
          async insertSession(row) { copy.sessions.set(row.id, { ...structuredClone(row), tokenHash: Buffer.from(row.tokenHash) }); },
          async revokeSession(id, now) { const row = copy.sessions.get(id); if (row && !row.revokedAt) { row.revokedAt = now; row.version++; } },
          async revokeUserSessions(id, now) { for (const row of copy.sessions.values()) if (row.userId === id && !row.revokedAt) { row.revokedAt = now; row.version++; } },
          async updatePassword(id, version, hash) {
            const row = copy.users.get(id); if (!row || row.authVersion !== version || row.accountStatus !== 'active') return false;
            row.passwordHash = hash; row.authVersion++; row.mustChangePassword = false; return true;
          },
          async touchSession(id, version, now, expiresAt) {
            const row = copy.sessions.get(id); if (!row || row.version !== version || row.revokedAt) return false;
            row.lastActivityAt = now; row.expiresAt = expiresAt; row.version++; return true;
          },
          async consumeThrottle(keys, now, limit, windowMs) {
            let allowed = true;
            for (const key of keys) {
              const id = key.toString('hex'), prior = copy.throttles.get(id);
              const row = !prior || prior.expires <= now.getTime() ? { count: 0, expires: now.getTime() + windowMs } : prior;
              row.count++; copy.throttles.set(id, row); if (row.count > limit) allowed = false;
            }
            return allowed;
          },
          async appendAudit(event) { if (failAudit) throw new Error('Synthetic leave audit failure.'); normalizeAuditEvent(event); copy.events.push(structuredClone(event)); },
          async claimWriteOperation(row) {
            if (!copy.receipts.has(row.operationId)) copy.receipts.set(row.operationId, { ...structuredClone(row), inputHash: Buffer.from(row.inputHash) });
            const receipt = copy.receipts.get(row.operationId)!; return { ...structuredClone(receipt), inputHash: Buffer.from(receipt.inputHash) };
          },
          async completeWriteOperation(id, reservationToken, response) {
            if (response === null || response === undefined) throw new Error('Completed response required.');
            if (failReceipt) throw new Error('Synthetic leave receipt failure.');
            const row = copy.receipts.get(id);
            if (!row || row.reservationToken !== reservationToken || row.response !== null) return false;
            row.response = structuredClone(response); return true;
          },
          async cancelWriteOperation(id, reservationToken) { const row = copy.receipts.get(id); if (row?.reservationToken === reservationToken && row.response === null) copy.receipts.delete(id); },
          async listLeaveTypes(cursor, limit) { return [...copy.leaveTypes.values()].sort((a, b) => a.id.localeCompare(b.id))
            .filter(row => !cursor || row.id > cursor).slice(0, limit).map(row => structuredClone(row)); },
          async getLeaveType(id) { const row = copy.leaveTypes.get(id); return row ? structuredClone(row) : null; },
          async insertLeaveType(row) {
            if (copy.leaveTypes.has(row.id)) throw new Error('Synthetic duplicate leave identifier.');
            copy.leaveTypes.set(row.id, structuredClone(row)); afterWrite();
          },
          async updateLeaveType(id, version, fields) {
            const row = copy.leaveTypes.get(id); if (!row || row.version !== version || row.state !== 'draft') return false;
            copy.leaveTypes.set(id, { ...row, ...structuredClone(fields), version: version + 1 }); afterWrite(); return true;
          },
        };
        const result = await work(tx); data = copy; return result;
      } finally { release(); }
    },
  };
  return { ...store, get users() { return data.users; }, get sessions() { return data.sessions; }, get events() { return data.events; },
    get leaveTypes() { return data.leaveTypes; }, get receipts() { return data.receipts; },
    setAuditFailure(value: boolean) { failAudit = value; }, setWriteFailure(value: boolean) { failWrite = value; },
    setReceiptFailure(value: boolean) { failReceipt = value; } };
}
