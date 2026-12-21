import { randomUUID } from 'node:crypto';
import { afterEach, expect, test, vi } from 'vitest';
import { createAuditDispatcher } from '../dispatcher.ts';
import { canonicalAuditEvent, normalizeAuditEvent } from '../event.ts';
import { createMemoryDeliveryStore } from './memory-delivery.ts';

function event() { return normalizeAuditEvent({ eventId: randomUUID(), occurredAt: new Date('2026-11-24T10:00:00Z'), actorUserId: null,
  actorRoleId: null, actorRoleCode: null, module: 'auth', action: 'auth.login', entityId: null, requestId: randomUUID(), result: 'denied', reasonCode: 'invalid_credentials' }); }
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

test('113 queued events drain in five bounded batches without idle waits or duplicate deliveries', async () => {
  vi.useFakeTimers();
  const input = Array.from({ length: 113 }, event);
  const store = createMemoryDeliveryStore(input);
  const dispatcher = createAuditDispatcher(store);
  dispatcher.start();
  await vi.advanceTimersByTimeAsync(10);
  expect(store.events.size).toBe(113);
  for (const op of ['lock', 'clock', 'claim', 'insert', 'ack']) {
    expect(store.calls.filter(value => value === op)).toHaveLength(5);
  }
  expect([...store.rows.values()].every(row => row.deliveryState === 'delivered' && row.attemptCount === 1)).toBe(true);
  await vi.advanceTimersByTimeAsync(1_100);
  expect(store.calls.filter(value => value === 'listDue')).toHaveLength(6);
  await vi.advanceTimersByTimeAsync(4_000);
  expect(store.calls.filter(value => value === 'listDue')).toHaveLength(6);
  await dispatcher.stop();
});

test('a partial claim never reads or acknowledges a different worker’s leases', async () => {
  const input = [event(), event(), event()];
  const store = createMemoryDeliveryStore(input);
  const claim = store.claim;
  const other = randomUUID();
  store.claim = async (ids, token, ms) => {
    await claim([input[0].eventId], other, ms);
    return claim(ids, token, ms);
  };
  const result = await createAuditDispatcher(store).runOnce();
  expect(result).toMatchObject({ claimed: 2, delivered: 2, skipped: 0 });
  expect(store.rows.get(input[0].eventId)?.leaseToken).toBe(other);
  expect(store.events.has(input[0].eventId)).toBe(false);
});

test('one bad source, conflicting target and matching target do not block a valid new event', async () => {
  const [bad, conflict, matching, good] = Array.from({ length: 4 }, event);
  const store = createMemoryDeliveryStore([bad, conflict, matching, good]);
  store.rows.get(bad.eventId)!.event = { ...bad, metadata: { password: 'never copy' } };
  store.events.set(conflict.eventId, { ...conflict, requestId: randomUUID() });
  store.events.set(matching.eventId, matching);
  expect(await createAuditDispatcher(store).runOnce()).toMatchObject({ delivered: 2, failed: 2, skipped: 0 });
  expect(store.events.size).toBe(3);
  expect(store.events.get(good.eventId)).toEqual(good);
  expect(store.rows.get(conflict.eventId)?.lastErrorCode).toBe('AUDIT_EVENT_CONFLICT');
  expect(store.rows.get(bad.eventId)?.lastErrorCode).toBe('AUDIT_UNSAFE_EVENT');
});

test('batch storage failure isolates one record and retries it after backoff', async () => {
  const input = [event(), event(), event()];
  const store = createMemoryDeliveryStore(input);
  const transaction = store.transaction;
  store.transaction = work => transaction(tx => work({ ...tx, async insertEvents(events) {
    if (events.some(e => e.eventId === input[1].eventId)) throw new Error('Synthetic write failure');
    await tx.insertEvents(events);
  } }));
  const worker = createAuditDispatcher(store);
  expect(await worker.runOnce()).toMatchObject({ delivered: 2, deferred: 1, skipped: 0 });
  expect(store.events.size).toBe(2);
  store.transaction = transaction;
  expect((await worker.runOnce()).claimed).toBe(0);
  store.advance(5000);
  expect((await worker.runOnce()).delivered).toBe(1);
  expect(store.events.size).toBe(3);
});

test('a lost response to a committed batch cannot duplicate it', async () => {
  const store = createMemoryDeliveryStore([event(), event(), event()]);
  const worker = createAuditDispatcher(store);
  store.loseNextCommitResponse();
  expect((await worker.runOnce()).skipped).toBe(3);
  expect(store.events.size).toBe(3);
  expect(store.calls.filter(v => v === 'insert')).toHaveLength(1);
  expect((await worker.runOnce()).claimed).toBe(0);
});

test('an incomplete batch acknowledgement rolls back every insert before lease recovery', async () => {
  const store = createMemoryDeliveryStore([event(), event()]);
  const transaction = store.transaction;
  store.transaction = work => transaction(tx => work({ ...tx, async acknowledge(ids, token) {
    await tx.acknowledge(ids.slice(0, 1), token);
    return false;
  } }));
  const worker = createAuditDispatcher(store);
  expect((await worker.runOnce()).skipped).toBe(2);
  expect(store.events.size).toBe(0);
  store.transaction = transaction;
  store.advance(30_000);
  expect(await worker.runOnce()).toMatchObject({ recovered: 2, delivered: 2 });
});

test('a bounded cycle claims one batch and copies immutable events without generating worker audit records', async () => {
  const input = Array.from({ length: 27 }, event); const store = createMemoryDeliveryStore(input);
  const worker = createAuditDispatcher(store); const result = await worker.runOnce();
  expect(result).toMatchObject({ claimed: 25, delivered: 25 }); expect(store.events.size).toBe(25); expect(store.rows.size).toBe(27);
  const operations = store.calls.filter(value => ['claim', 'insert', 'ack'].includes(value));
  expect(operations).toEqual(['claim', 'insert', 'ack']);
  for (const saved of store.events.values()) expect(input.some(source => canonicalAuditEvent(source) === canonicalAuditEvent(saved))).toBe(true);
  expect(store.calls.indexOf('clock')).toBeGreaterThan(store.calls.indexOf('lock'));
  expect((await worker.runOnce()).delivered).toBe(2);
});

test('two workers sharing the store use one lease owner per event and deduplicate an already matching target', async () => {
  const source = event(); const store = createMemoryDeliveryStore([source]);
  store.events.set(source.eventId, { ...source, occurredAt: source.occurredAt.replace(' ', 'T') + 'Z' });
  await Promise.all([createAuditDispatcher(store).runOnce(), createAuditDispatcher(store).runOnce()]);
  expect(store.events.size).toBe(1); expect(store.rows.get(source.eventId)?.deliveryState).toBe('delivered');
  expect(store.calls.filter(value => value === 'insert')).toHaveLength(0);
});

test('different complete content or an unsafe legacy source becomes failed without modifying either original', async () => {
  const source = event(); const unsafe = event(); const store = createMemoryDeliveryStore([source, unsafe]);
  const target = { ...source, metadata: { source: 'legacy_recovery', revokedSessions: 1 } }; store.events.set(source.eventId, target);
  const unsafeRow = store.rows.get(unsafe.eventId)!; unsafeRow.event = { ...unsafe, metadata: { password: 'Synthetic private value' } };
  const original = structuredClone(unsafeRow.event);
  expect((await createAuditDispatcher(store).runOnce()).failed).toBe(2);
  expect(store.events.get(source.eventId)).toEqual(target); expect(store.events.has(unsafe.eventId)).toBe(false);
  expect(store.rows.get(unsafe.eventId)?.event).toEqual(original);
  expect(store.rows.get(source.eventId)?.lastErrorCode).toBe('AUDIT_EVENT_CONFLICT');
  expect(store.rows.get(unsafe.eventId)?.lastErrorCode).toBe('AUDIT_UNSAFE_EVENT');
});

test('copy failures roll back and retry later with capped backoff without an attempt-count drop policy', async () => {
  const source = event(); const store = createMemoryDeliveryStore([source]); const worker = createAuditDispatcher(store);
  store.setInsertFailure(true);
  expect((await worker.runOnce()).deferred).toBe(1); expect(store.events.size).toBe(0);
  expect(store.rows.get(source.eventId)?.deliveryState).toBe('pending'); expect((await worker.runOnce()).claimed).toBe(0);
  store.advance(5_000); store.rows.get(source.eventId)!.attemptCount = 4_294_967_294;
  expect((await worker.runOnce()).deferred).toBe(1); expect(store.rows.get(source.eventId)?.attemptCount).toBe(4_294_967_295);
  store.advance(59_999); expect((await worker.runOnce()).claimed).toBe(0);
  store.advance(1); store.setInsertFailure(false); expect((await worker.runOnce()).delivered).toBe(1);
});

test('lost acknowledgment rolls the target insert back; expired fenced claims recover and stale tokens cannot acknowledge', async () => {
  const source = event(); const store = createMemoryDeliveryStore([source]); const worker = createAuditDispatcher(store);
  store.setAcknowledgeFailure(true); expect((await worker.runOnce()).skipped).toBe(1); expect(store.events.size).toBe(0);
  const old = { ...store.rows.get(source.eventId)! }; store.advance(30_000); store.setAcknowledgeFailure(false);
  expect(await store.recoverExpired({ eventId: source.eventId, leaseToken: 'different-token', leaseExpiresAt: old.leaseExpiresAt })).toBe(false);
  expect((await worker.runOnce()).recovered).toBe(1); expect(store.events.size).toBe(1);
  expect(await store.transaction(tx => tx.acknowledge([source.eventId], old.leaseToken!))).toBe(false);
});

test('expiry after insertion and ambiguous commit response never leave a second target event', async () => {
  const source = event(); const store = createMemoryDeliveryStore([source]); const worker = createAuditDispatcher(store);
  store.beforeInsert(async () => { store.advance(30_001); });
  expect((await worker.runOnce()).skipped).toBe(1); expect(store.events.size).toBe(0);
  store.beforeInsert(undefined); store.loseNextCommitResponse();
  await worker.runOnce(); expect(store.events.size).toBe(1); expect(store.rows.get(source.eventId)?.deliveryState).toBe('delivered');
  expect((await worker.runOnce()).claimed).toBe(0); expect(store.events.size).toBe(1);
});

test('runOnce is single-flight, start is idempotent, and stop drains only the active batch', async () => {
  vi.useFakeTimers();
  const store = createMemoryDeliveryStore(Array.from({length: 26}, event)); const worker = createAuditDispatcher(store);
  let release!: () => void; const held = new Promise<void>(resolve => { release = resolve; });
  let entered!: () => void; const ready = new Promise<void>(resolve => { entered = resolve; });
  store.beforeInsert(async () => { entered(); await held; });
  const first = worker.runOnce(); expect(worker.runOnce()).toBe(first); await ready;
  worker.start(); worker.start(); const stopping = worker.stop(); let stopped = false; void stopping.then(() => { stopped = true; });
  await Promise.resolve(); expect(stopped).toBe(false); release(); await stopping;
  expect(store.events.size).toBe(25); const count = store.calls.length;
  await vi.advanceTimersByTimeAsync(60_000); await worker.runOnce(); expect(store.calls).toHaveLength(count);
});
