import { randomUUID } from 'node:crypto';
import { AuditEventValidationError, auditEventsEqual, normalizeAuditEvent, type NormalizedAuditEvent } from './event.ts';
import type { AuditDeliveryErrorCode, AuditDeliveryRecord, AuditDeliveryStore } from './delivery-store.ts';
import { logTechnicalFailure } from '../errors/technical-log.ts';

const batchSize = 25;
const leaseMs = 30_000;
const pollMs = 5_000;
type DeliveryResult = { delivered: number; deferred: number; failed: number };
export type AuditDispatchResult = { recovered: number; claimed: number; delivered: number; deferred: number; failed: number; skipped: number };
class LeaseLost extends Error { constructor() { super('AUDIT_LEASE_LOST'); } }
const liveClaim = (row: AuditDeliveryRecord | null, token: string, now: string): row is AuditDeliveryRecord =>
  !!row && row.deliveryState === 'leased' && row.leaseToken === token && !!row.leaseExpiresAt && row.leaseExpiresAt > now;
const retryDelay = (attempt: number) => Math.min(60_000, 5_000 * 2 ** Math.min(4, Math.max(0, attempt - 1)));

export function createAuditDispatcher(store: AuditDeliveryStore) {
  let active: Promise<AuditDispatchResult> | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running = false;
  let stopping = false;

  async function copy(ids: string[], token: string): Promise<DeliveryResult> {
    return store.transaction(async tx => {
      const locked = await tx.getOutbox(ids, token);
      // Check the database clock after acquiring the locks, then fence again at acknowledgement.
      const now = await tx.now();
      const rows = locked.filter(row => liveClaim(row, token, now));
      const targets = rows.length ? await tx.getEvents(rows.map(row => row.eventId)) : new Map<string, unknown>();
      const inserts: NormalizedAuditEvent[] = [];
      const accepted: string[] = [];
      let failed = 0;
      for (const row of rows) {
        let error: AuditDeliveryErrorCode | undefined;
        let event: NormalizedAuditEvent | undefined;
        try {
          event = normalizeAuditEvent(row.event);
          if (event.eventId !== row.eventId) error = 'AUDIT_UNSAFE_EVENT';
          else if (!targets.has(row.eventId)) inserts.push(event);
          else if (!auditEventsEqual(event, targets.get(row.eventId))) error = 'AUDIT_EVENT_CONFLICT';
        } catch (cause) {
          if (!(cause instanceof AuditEventValidationError)) throw cause;
          error = event ? 'AUDIT_EVENT_CONFLICT' : 'AUDIT_UNSAFE_EVENT';
        }
        if (error) {
          if (await tx.fail(row.eventId, token, error, null)) failed++;
        } else accepted.push(row.eventId);
      }
      if (inserts.length) await tx.insertEvents(inserts);
      if (accepted.length && !await tx.acknowledge(accepted, token)) throw new LeaseLost();
      return { delivered: accepted.length, failed, deferred: 0 };
    });
  }

  async function deliver(ids: string[], token: string): Promise<DeliveryResult> {
    try {
      return await copy(ids, token);
    } catch (error) {
      // A partial acknowledgement rolled the whole transaction back. Expired leases
      // are recovered by the next cycle. Never commit a partial copy.
      if (error instanceof LeaseLost) return { delivered: 0, failed: 0, deferred: 0 };
      if (ids.length > 1) {
        // Isolate a storage error only after rollback. If the commit response was
        // lost, the fresh token check excludes rows that already reached the log.
        const total = { delivered: 0, failed: 0, deferred: 0 };
        for (const id of ids) {
          if (stopping) break;
          const one = await deliver([id], token);
          total.delivered += one.delivered;
          total.failed += one.failed;
          total.deferred += one.deferred;
        }
        return total;
      }
      return store.transaction(async tx => {
        const [row] = await tx.getOutbox(ids, token);
        const changed = row && liveClaim(row, token, await tx.now()) &&
          await tx.fail(row.eventId, token, 'AUDIT_DELIVERY_FAILED', retryDelay(row.attemptCount));
        return { delivered: 0, failed: 0, deferred: changed ? 1 : 0 };
      });
    }
  }

  async function cycle(): Promise<AuditDispatchResult> {
    const result: AuditDispatchResult = { recovered: 0, claimed: 0, delivered: 0, deferred: 0, failed: 0, skipped: 0 };
    const expired = await store.listExpired(batchSize);
    for (const claim of expired) {
      if (stopping) return result;
      if (await store.recoverExpired(claim)) result.recovered++;
    }
    if (stopping) return result;
    const ids = await store.listDue(batchSize);
    if (!ids.length || stopping) return result;
    const token = randomUUID();
    result.claimed = await store.claim(ids, token, leaseMs);
    if (!result.claimed) return result;
    const delivery = await deliver(ids, token);
    return { ...result, ...delivery, skipped: result.claimed - delivery.delivered - delivery.deferred - delivery.failed };
  }
  function runOnce(): Promise<AuditDispatchResult> {
    if (active) return active;
    if (stopping) return Promise.resolve({ recovered: 0, claimed: 0, delivered: 0, deferred: 0, failed: 0, skipped: 0 });
    const task = cycle();
    active = task;
    void task.finally(() => { if (active === task) active = null; }).catch(() => {});
    return task;
  }
  function schedule(delay: number) {
    timer = setTimeout(() => {
      timer = undefined;
      let next = pollMs;
      void runOnce().then(result => {
        if (result.claimed === batchSize && result.delivered + result.failed === batchSize) next = 0;
        else if (result.delivered) next = 1_000;
      }).catch(error => {
        logTechnicalFailure({ scope: 'audit', operation: 'delivery', code: 'AUDIT_DELIVERY_FAILED', error });
      }).finally(() => { if (running) schedule(next); });
    }, delay);
    timer.unref();
  }
  function start() {
    if (running) return;
    running = true; stopping = false; schedule(0);
  }
  async function stop() {
    running = false; stopping = true;
    if (timer) clearTimeout(timer);
    timer = undefined;
    if (active) await active.catch(() => {});
  }
  return { runOnce, start, stop };
}
