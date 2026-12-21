import { randomUUID } from 'node:crypto';
import type { TimeCurrent, TimeFields, TimeHistory, TimeHistoryInput, TimeSaveInput, TimeSaveResult, TimeVersion } from '../../../shared/time-settings/contracts.ts';
import { calendarDates, conversionVersion } from '../../core/operational-day/index.ts';
import { currentSettings, preceding, resolveWorkday, versionWindow } from '../../core/operational-day/timeline.ts';
import { executeWriteOperation, WriteOperationConflict } from '../../core/write-operations/service.ts';
import { AuthFault } from '../auth/errors.ts';
import type { AuthRequest, AuthService } from '../auth/service.ts';
import type { AuthAudit, AuthUser } from '../auth/store.ts';
import { TimeSettingsFault } from './errors.ts';
import type { TimeSettingsStore, TimeSettingsTransaction } from './store.ts';
import { historyInput, previewInput, readSaveResult, revisionInput, saveInput } from './validation.ts';
import { createPreview } from './preview.ts';
import { isTimeVersionConflict } from './repository.ts';

const maximumVersion = 4_294_967_295;

// The first page can answer the entire timeline only if every revision is present.
// Drop history-only fields before returning a version as current or next.
export function currentFromHistory(tx: TimeSettingsTransaction,
  rows: Awaited<ReturnType<TimeSettingsTransaction['listVersions']>>, now: Date) {
  const revision = rows[0]?.revision ?? 0;
  if (!revision || rows.length !== revision || rows.some((row, i) => row.revision !== revision - i)) {
    return currentSettings(tx, revision, now);
  }
  const versions = rows.map(({ superseded: _s, createdByName: _name, ...version }) => version);
  versions.sort((a, b) => a.effectiveDate.localeCompare(b.effectiveDate) || b.revision - a.revision);
  return currentSettings({
    async getEffectiveVersion(date) {
      const latest = versions.findLast(v => v.effectiveDate <= date);
      return versions.find(v => v.effectiveDate === latest?.effectiveDate) ?? null;
    },
    async getNextVersion(date) { return versions.find(v => v.effectiveDate > date) ?? null; },
  }, revision, now);
}

export function createTimeSettingsService(store: TimeSettingsStore, auth: AuthService, secret: string, options: { now?: () => Date } = {}) {
  const clock = options.now ?? (() => new Date());
  const values = ({ calendarKind, startMinute, endMinute, effectiveDate, revision }: TimeVersion) =>
    ({ calendarKind, startMinute, ...(endMinute === null ? {} : { endMinute }), effectiveDate, version: revision });
  function audit(request: AuthRequest, action: string, actor: AuthUser | null, result: 'success' | 'denied',
    entityId: string | null = null, reasonCode: string | null = null, operationId?: string): AuthAudit {
    return { eventId: randomUUID(), occurredAt: clock(), actorUserId: actor?.id ?? null, actorRoleId: actor?.roleId ?? null,
      actorRoleCode: actor?.roleCode ?? null, module: 'time_settings', action, entityId, requestId: request.requestId, result, reasonCode,
      ...(operationId ? { metadata: { operationId } } : {}) };
  }
  async function guarded<T>(request: AuthRequest, action: string, work: (tx: TimeSettingsTransaction, actor: AuthUser) => Promise<T>, entityId: string | null = null): Promise<T> {
    const outcome = await store.transaction(async tx => {
      let actor: AuthUser | null = null;
      try {
        actor = (await auth.authorizeInTransaction(tx, request, 'settings.manage', clock(), current => { actor = current; }, 'read')).user;
        return { value: await work(tx, actor) };
      } catch (error) {
        if (!(error instanceof AuthFault || error instanceof TimeSettingsFault)) throw error;
        await tx.appendAudit(audit(request, action, actor, 'denied', entityId, error.reason));
        return { error };
      }
    });
    if ('error' in outcome) throw outcome.error;
    return outcome.value;
  }

  function historyPage(rows: Awaited<ReturnType<TimeSettingsTransaction['listVersions']>>,
    { revision, current }: Pick<TimeCurrent, 'revision' | 'current'>): TimeHistory {
    const versions: TimeHistory['versions'] = rows.slice(0, 25).map(({ superseded, ...row }) => ({
      ...row, status: superseded ? 'superseded' : current?.id === row.id ? 'current'
        : !current || row.effectiveDate > current.effectiveDate ? 'scheduled' : 'previous',
    }));
    return { versions, atRevision: revision, ...(rows.length > 25 ? { nextCursor: versions[24]!.revision } : {}) };
  }

  function historyAudit(request: AuthRequest, actor: AuthUser, page: TimeHistory): AuthAudit {
    return { ...audit(request, 'time_settings.history', actor, 'success'), metadata: { count: page.versions.length } };
  }

  function current(request: AuthRequest) {
    return guarded(request, 'time_settings.current', async (tx, actor) => {
      // The first row of the descending page is also the snapshot boundary.
      const rows = await tx.listVersions(undefined, 26, maximumVersion);
      const state = await currentFromHistory(tx, rows, clock());
      const initialHistory = state.revision ? historyPage(rows, state) : null;
      const events = [audit(request, 'time_settings.current', actor, 'success', state.current?.id)];
      if (initialHistory) events.push(historyAudit(request, actor, initialHistory));
      await tx.appendAudits(events);
      return { ...state, initialHistory };
    });
  }

  function history(request: AuthRequest, input: TimeHistoryInput): Promise<TimeHistory> {
    const { beforeRevision, atRevision } = historyInput(input);
    return guarded(request, 'time_settings.history', async (tx, actor) => {
      if (beforeRevision !== undefined && (atRevision === undefined || beforeRevision > atRevision || atRevision > await tx.getLatestRevision())) {
        throw new TimeSettingsFault('TIME_SETTINGS_INVALID_INPUT');
      }
      const rows = await tx.listVersions(beforeRevision, 26, atRevision ?? maximumVersion);
      const snapshot = atRevision ?? rows[0]?.revision ?? 0;
      if (beforeRevision === undefined && snapshot !== (rows[0]?.revision ?? 0)) {
        throw new TimeSettingsFault('TIME_SETTINGS_INVALID_INPUT');
      }
      const state = await resolveWorkday(tx, snapshot, clock());
      const page = historyPage(rows, { ...state, revision: snapshot });
      await tx.appendAudit(historyAudit(request, actor, page));
      return page;
    });
  }

  function detail(request: AuthRequest, input: { revision: number }) {
    const { revision } = revisionInput(input);
    return guarded(request, 'time_settings.detail', async (tx, actor) => {
      const [row] = await tx.listVersions(undefined, 1, revision);
      if (!row || row.revision !== revision) throw new TimeSettingsFault('TIME_SETTINGS_INVALID_INPUT');
      const { superseded: _superseded, createdByName: _creator, ...version } = row;
      const previous = await preceding(tx, version.effectiveDate, version, revision);
      const window = versionWindow(version.effectiveDate, previous, version);
      const dates = calendarDates(version.inputCalendar, version.inputDate);
      await tx.appendAudit({ ...audit(request, 'time_settings.detail', actor, 'success', version.id), entityVersion: revision });
      return { version, window, ...dates };
    });
  }

  async function preview(request: AuthRequest, input: TimeFields) {
    const parsed = previewInput(input);
    await auth.checkMutation(request);
    return guarded(request, 'time_settings.preview', async (tx, actor) => {
      const result = await createPreview(tx, parsed, await tx.getLatestRevision(), actor.id, secret, clock());
      await tx.appendAudit(audit(request, 'time_settings.preview', actor, 'success', result.before?.id));
      return result;
    });
  }

  // Wait outside the pool for the first local attempt to settle. No result,
  // permission or request data is shared. Other server processes still rely on
  // the unique receipt and the locked claim in the database.
  const inFlight = new Map<string, Promise<void>>();
  async function save(request: AuthRequest, input: TimeSaveInput): Promise<TimeSaveResult> {
    const parsed = saveInput(input);
    await auth.checkMutation(request);
    const pending = inFlight.get(parsed.operationId);
    if (pending) {
      await pending;
      return persist(request, parsed);
    }
    let release!: () => void;
    inFlight.set(parsed.operationId, new Promise<void>(resolve => { release = resolve; }));
    try { return await persist(request, parsed); }
    finally { inFlight.delete(parsed.operationId); release(); }
  }

  async function persist(request: AuthRequest, input: TimeSaveInput): Promise<TimeSaveResult> {
    const { operationId, ...payload } = input;
    const { expectedRevision, supersedesId, previewHash, ...fields } = payload;
    const action = supersedesId ? 'time_settings.correct' : 'time_settings.save';
    try {
      return await guarded(request, action, async (tx, actor) => {
        try {
          const result = await executeWriteOperation(tx, {
            operationId, actorUserId: actor.id, operationCode: 'time_settings.save', input: payload,
            now: clock(), readResponse: readSaveResult, execute: async () => {
              // Only a fresh write needs the actor lock. Re-check after any
              // wait for the receipt, including revocation and expiry.
              const { user: locked, session } = await auth.authorizeInTransaction(tx, request, 'settings.manage', clock());
              if (session.expiresAt <= clock() || locked.id !== actor.id
                || locked.authVersion !== actor.authVersion || locked.roleId !== actor.roleId) {
                throw new AuthFault('AUTH_REQUIRED');
              }
              const revision = await tx.getLatestRevision();
              if (revision !== expectedRevision || revision >= maximumVersion) throw new TimeSettingsFault('TIME_SETTINGS_CONFLICT');
              const effect = await createPreview(tx, fields, revision, actor.id, secret, clock());
              if (effect.previewHash !== previewHash || effect.supersedesId !== supersedesId) throw new TimeSettingsFault('TIME_SETTINGS_CONFLICT');
              if (effect.blocked === 'basis') throw new TimeSettingsFault('TIME_SETTINGS_BASIS_REQUIRED');
              if (effect.blocked) throw new TimeSettingsFault('TIME_SETTINGS_CONFLICT');
              const value: TimeVersion = {
                id: randomUUID(), revision: revision + 1, effectiveDate: effect.gregorian, timeZone: 'Asia/Riyadh',
                inputCalendar: fields.inputCalendar, inputDate: fields.inputDate, calendarKind: fields.calendarKind,
                startMinute: fields.startMinute, endMinute: fields.endMinute, basisRef: fields.basisRef, supersedesId, conversionVersion,
                createdAt: clock().toISOString(), createdBy: actor.id,
              };
              if (!await tx.insertVersion(value)) throw new TimeSettingsFault('TIME_SETTINGS_CONFLICT');
              await tx.appendAudit({ ...audit(request, action, actor, 'success', value.id, null, operationId),
                entityVersion: value.revision, ...(effect.before && { beforeValues: values(effect.before) }), afterValues: values(value) });
              return { id: value.id, revision: value.revision, changed: true };
            },
          });
          if (result.replayed) await tx.appendAudit({
            ...audit(request, 'time_settings.save.replay', actor, 'success', result.value.id),
            entityVersion: result.value.revision, metadata: { operationId, replayed: true },
          });
          return result.value;
        } catch (error) {
          if (error instanceof WriteOperationConflict) throw new TimeSettingsFault('TIME_SETTINGS_OPERATION_CONFLICT');
          throw error;
        }
      }, supersedesId);
    } catch (error) {
      if (!isTimeVersionConflict(error)) throw error;
      // A commit-time collision rolled back the transaction including its audit entry.
      return guarded(request, action, async () => { throw new TimeSettingsFault('TIME_SETTINGS_CONFLICT'); }, supersedesId);
    }
  }
  return { current, history, detail, preview, save };
}
export type TimeSettingsService = ReturnType<typeof createTimeSettingsService>;
