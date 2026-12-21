import { and, desc, eq, gte, inArray, lt, lte, or, sql } from 'drizzle-orm';
import { auditEvents, auditOutbox } from '../../../database/schema/audit.ts';
import type { DatabaseConnection, DatabaseTransaction } from '../database/connection.ts';
import { users } from '../../../database/schema/auth.ts';
import { slowMs } from '../../../shared/audit/activity.ts';
import { appendAuditEvents, authTransaction } from '../../modules/auth/repository.ts';
import type { AuditStore, AuditTransaction } from './store.ts';
import { AuditFault } from './errors.ts';

const fields = { eventId: auditEvents.eventId, occurredAt: auditEvents.occurredAt, actorUserId: auditEvents.actorUserId,
  actorRoleId: auditEvents.actorRoleId, actorRoleCode: auditEvents.actorRoleCode, module: auditEvents.module,
  action: auditEvents.action, entityId: auditEvents.entityId, entityVersion: auditEvents.entityVersion,
  requestId: auditEvents.requestId, result: auditEvents.result, reasonCode: auditEvents.reasonCode };
const utc = (iso: string) => iso.slice(0, 23).replace('T', ' ');
function count(value: unknown) { const number = Number(value); if (!Number.isSafeInteger(number) || number < 0) throw new AuditFault('AUDIT_UNAVAILABLE'); return number; }
function auditTransaction(tx: DatabaseTransaction): AuditTransaction {
  return { ...authTransaction(tx),
    appendSignals: events => appendAuditEvents(tx, events),
    async listEvents(input, limit) {
      const conditions = [gte(auditEvents.occurredAt, utc(input.from)), lte(auditEvents.occurredAt, utc(input.to))];
      if (input.actorUserId) conditions.push(eq(auditEvents.actorUserId, input.actorUserId));
      if (input.module) conditions.push(eq(auditEvents.module, input.module));
      if (input.result) conditions.push(eq(auditEvents.result, input.result), sql`${auditEvents.module} <> 'activity'`);
      if (input.action) conditions.push(eq(auditEvents.action, input.action));
      if (input.username) conditions.push(eq(users.usernameNormalized, input.username));
      if (input.session) conditions.push(sql`json_unquote(json_extract(${auditEvents.metadata}, '$.trace.session')) = ${input.session}`);
      if (input.page) conditions.push(sql`json_unquote(json_extract(${auditEvents.metadata}, '$.trace.page')) = ${input.page}`);
      if (input.control) conditions.push(sql`json_unquote(json_extract(${auditEvents.metadata}, '$.trace.control')) = ${input.control}`);
      if (input.slow) conditions.push(sql`cast(json_unquote(json_extract(${auditEvents.metadata}, '$.trace.durationMs')) as unsigned) >= ${slowMs}`);
      if (input.cursor) conditions.push(or(lt(auditEvents.occurredAt, utc(input.cursor.occurredAt)),
        and(eq(auditEvents.occurredAt, utc(input.cursor.occurredAt)), lt(auditEvents.eventId, input.cursor.eventId)))!);
      return tx.select({ ...fields, username: users.username,
        trace: sql<string | null>`json_unquote(json_extract(${auditEvents.metadata}, '$.trace'))`
      }).from(auditEvents).leftJoin(users, eq(users.id, auditEvents.actorUserId)).where(and(...conditions))
        .orderBy(desc(auditEvents.occurredAt), desc(auditEvents.eventId)).limit(limit);
    },
    async getEvent(eventId) {
      const [event] = await tx.select({ ...fields, beforeValues: auditEvents.beforeValues, afterValues: auditEvents.afterValues, metadata: auditEvents.metadata })
        .from(auditEvents).where(eq(auditEvents.eventId, eventId)).limit(1);
      return event ?? null;
    },
    async deliveryStatus() {
      const counts = await tx.select({ state: auditOutbox.deliveryState, count: sql<number>`count(*)`,
        oldest: sql<string>`min(${auditOutbox.occurredAt})` }).from(auditOutbox)
        .where(inArray(auditOutbox.deliveryState, ['pending', 'leased', 'failed'])).groupBy(auditOutbox.deliveryState);
      const pending = counts.find(row => row.state === 'pending');
      const failed = count(counts.find(row => row.state === 'failed')?.count ?? 0);
      const failures = failed === 0 ? [] : await tx.select({ eventId: auditOutbox.eventId, occurredAt: auditOutbox.occurredAt, errorCode: auditOutbox.lastErrorCode })
        .from(auditOutbox).where(eq(auditOutbox.deliveryState, 'failed')).orderBy(desc(auditOutbox.nextAttemptAt), desc(auditOutbox.eventId)).limit(10);
      return { pending: count(pending?.count ?? 0),
        leased: count(counts.find(row => row.state === 'leased')?.count ?? 0), failed,
        oldestPendingAt: pending?.oldest ?? null, failures };
    },
  };
}
export function createAuditStore(connection: DatabaseConnection): AuditStore { return { transaction: work => connection.transaction(tx => work(auditTransaction(tx))) }; }
