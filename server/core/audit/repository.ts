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
      const page = tx.select({ ...fields, username: users.username,
        trace: sql<string | null>`json_unquote(json_extract(${auditEvents.metadata}, '$.trace'))`.as('trace')
      }).from(auditEvents).leftJoin(users, eq(users.id, auditEvents.actorUserId)).where(and(...conditions))
        .orderBy(desc(auditEvents.occurredAt), desc(auditEvents.eventId)).limit(limit).as('event_page');
      // The aggregate always has one row, so an empty filtered page retains queue health.
      // Keep ordering and LIMIT inside the page for the time index and repeat the order after joining.
      const state = auditOutbox.deliveryState;
      const totals = tx.select({
        pending: sql<number>`count(case when ${state} = 'pending' then 1 end)`.as('pending_count'),
        leased: sql<number>`count(case when ${state} = 'leased' then 1 end)`.as('leased_count'),
        failed: sql<number>`count(case when ${state} = 'failed' then 1 end)`.as('failed_count'),
        oldest: sql<string | null>`min(case when ${state} = 'pending' then ${auditOutbox.occurredAt} end)`.as('oldest_pending'),
      }).from(auditOutbox).where(inArray(state, ['pending', 'leased', 'failed'])).as('delivery_counts');
      const result = await tx.select().from(totals).leftJoin(page, sql`1 = 1`)
        .orderBy(desc(page.occurredAt), desc(page.eventId));
      const counts = result[0]?.delivery_counts;
      if (!counts) throw new AuditFault('AUDIT_UNAVAILABLE');
      const failed = count(counts.failed);
      const failures = failed === 0 ? [] : await tx.select({ eventId: auditOutbox.eventId, occurredAt: auditOutbox.occurredAt, errorCode: auditOutbox.lastErrorCode })
        .from(auditOutbox).where(eq(state, 'failed')).orderBy(desc(auditOutbox.nextAttemptAt), desc(auditOutbox.eventId)).limit(10);
      return { rows: result.flatMap(row => row.event_page?.eventId ? [row.event_page] : []),
        status: { pending: count(counts.pending), leased: count(counts.leased), failed, oldestPendingAt: counts.oldest, failures } };
    },
    async getEvent(eventId) {
      const [event] = await tx.select({ ...fields, beforeValues: auditEvents.beforeValues, afterValues: auditEvents.afterValues, metadata: auditEvents.metadata })
        .from(auditEvents).where(eq(auditEvents.eventId, eventId)).limit(1);
      return event ?? null;
    },
  };
}
export function createAuditStore(connection: DatabaseConnection): AuditStore { return { transaction: work => connection.transaction(tx => work(auditTransaction(tx))) }; }
