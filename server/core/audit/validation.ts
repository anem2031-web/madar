import { auditModules, auditResults } from '../../../shared/audit/contracts.ts';
import type { AuditDetailInput, AuditListInput } from '../../../shared/audit/contracts.ts';
import { AuditFault } from './errors.ts';
import { activityKinds, batchLimit, durationLimit, isControl, isPageId, maxAge, sessionPattern, type ClientSignal } from '../../../shared/audit/activity.ts';

function record(input: unknown, required: string[], optional: string[] = []) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new AuditFault('AUDIT_INVALID_INPUT');
  const value = input as Record<string, unknown>;
  if (required.some(key => !Object.hasOwn(value, key)) || Object.keys(value).some(key => !required.includes(key) && !optional.includes(key))) throw new AuditFault('AUDIT_INVALID_INPUT');
  return value;
}
function identifier(input: unknown) {
  if (typeof input !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(input)) throw new AuditFault('AUDIT_INVALID_INPUT');
  return input.toLowerCase();
}
function instant(input: unknown) {
  if (typeof input !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(input)) throw new AuditFault('AUDIT_INVALID_INPUT');
  const date = new Date(input);
  if (!Number.isFinite(date.getTime()) || date.getUTCFullYear() < 1000 || date.toISOString() !== input.replace(/Z$/, input.includes('.') ? 'Z' : '.000Z')) throw new AuditFault('AUDIT_INVALID_INPUT');
  return date.toISOString();
}
export function listInput(input: unknown): AuditListInput {
  const value = record(input, ['from', 'to'], ['actorUserId', 'module', 'result', 'cursor','session','page','action','control','slow','username']);
  const extra: Partial<AuditListInput> = {};
  if (value.page !== undefined) {
    if (!isPageId(value.page)) throw new AuditFault('AUDIT_INVALID_INPUT');
    extra.page = value.page;
  }
  if (value.control !== undefined) {
    if (!isControl(value.control)) throw new AuditFault('AUDIT_INVALID_INPUT');
    extra.control = value.control;
  }
  if (value.session !== undefined) {
    if (typeof value.session !== 'string' || !sessionPattern.test(value.session)) throw new AuditFault('AUDIT_INVALID_INPUT');
    extra.session = value.session;
  }
  if (value.action !== undefined) {
    if (typeof value.action !== 'string' || !/^[a-z][a-z0-9_.-]{0,95}$/i.test(value.action)) throw new AuditFault('AUDIT_INVALID_INPUT');
    extra.action = value.action;
  }
  if (value.username !== undefined) {
    if (typeof value.username !== 'string' || !value.username.trim() || value.username.length > 64) throw new AuditFault('AUDIT_INVALID_INPUT');
    extra.username = value.username.trim().toLowerCase();
  }
  if (value.slow !== undefined) {
    if (value.slow !== true) throw new AuditFault('AUDIT_INVALID_INPUT');
    extra.slow = true;
  }
  const from = instant(value.from); const to = instant(value.to);
  const duration = Date.parse(to) - Date.parse(from);
  if (duration <= 0 || duration > 31 * 24 * 60 * 60_000) throw new AuditFault('AUDIT_INVALID_INPUT');
  if (value.module !== undefined && !(auditModules as readonly unknown[]).includes(value.module)) throw new AuditFault('AUDIT_INVALID_INPUT');
  if (value.result !== undefined && !(auditResults as readonly unknown[]).includes(value.result)) throw new AuditFault('AUDIT_INVALID_INPUT');
  let cursor: AuditListInput['cursor'];
  if (value.cursor !== undefined) {
    const fields = record(value.cursor, ['occurredAt', 'eventId']);
    cursor = { occurredAt: instant(fields.occurredAt), eventId: identifier(fields.eventId) };
    if (cursor.occurredAt < from || cursor.occurredAt > to) throw new AuditFault('AUDIT_INVALID_INPUT');
  }
  return { from, to, ...extra, ...(value.actorUserId !== undefined ? { actorUserId: identifier(value.actorUserId) } : {}),
    ...(value.module !== undefined ? { module: value.module as AuditListInput['module'] } : {}),
    ...(value.result !== undefined ? { result: value.result as AuditListInput['result'] } : {}), ...(cursor ? { cursor } : {}) };
}
export function detailInput(input: unknown): AuditDetailInput {
  const value = record(input, ['eventId']); return { eventId: identifier(value.eventId) };
}

export function signalsInput(input: unknown): ClientSignal[] {
  if (!Array.isArray(input) || !input.length || input.length > batchLimit) throw new AuditFault('AUDIT_INVALID_INPUT');
  return input.map(item => {
    const v = record(item, ['page','kind','ageMs'], ['control','durationMs','reference']);
    const timed = v.kind === 'ready' || v.kind === 'error' || v.kind === 'slow';
    if (!isPageId(v.page) || !activityKinds.some(k => k === v.kind)
      || typeof v.ageMs !== 'number' || !Number.isInteger(v.ageMs) || v.ageMs < 0 || v.ageMs > maxAge
      || (v.control !== undefined && !isControl(v.control))
      || (v.kind === 'click' && !v.control)
      || (timed ? typeof v.durationMs !== 'number' || !Number.isInteger(v.durationMs) || v.durationMs < 0 || v.durationMs > durationLimit
        : v.durationMs !== undefined || v.reference !== undefined)) throw new AuditFault('AUDIT_INVALID_INPUT');
    if (v.reference !== undefined) identifier(v.reference);
    return v as ClientSignal;
  });
}
