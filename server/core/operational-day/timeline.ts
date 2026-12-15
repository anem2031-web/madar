import type { TimeCurrent, TimeVersion } from '../../../shared/time-settings/contracts.ts';
import { dayWindow, maxEffectiveDate, minEffectiveDate, riyadhNow, shiftDate } from './index.ts';

export interface TimelineReader {
  getEffectiveVersion(date: string, atRevision: number): Promise<TimeVersion | null>;
  getNextVersion(date: string, atRevision: number): Promise<TimeVersion | null>;
}

// If this version already covered yesterday, no extra lookup is necessary.
export function preceding(reader: TimelineReader, date: string, version: TimeVersion | null, revision: number) {
  return version?.effectiveDate === date ? reader.getEffectiveVersion(shiftDate(date, -1), revision) : version;
}

export async function resolveWorkday(reader: TimelineReader, revision: number, moment: Date) {
  const { date, minute } = riyadhNow(moment);
  const today = revision ? await reader.getEffectiveVersion(date, revision) : null;
  const yesterday = await preceding(reader, date, today, revision);
  const beforeStart = today && minute < (yesterday ?? today).startMinute;
  const current = beforeStart ? yesterday : today;
  if (!current) return { current: null, workday: null, window: null };
  const workday = beforeStart ? shiftDate(date, -1) : date;
  const previous = beforeStart ? await preceding(reader, workday, current, revision) : yesterday;
  return { current, workday, window: dayWindow(workday, previous?.startMinute ?? null, current.startMinute) };
}

export async function currentSettings(reader: TimelineReader, revision: number, now: Date): Promise<TimeCurrent> {
  const state = await resolveWorkday(reader, revision, now);
  const next = revision ? await reader.getNextVersion(state.workday ?? shiftDate(riyadhNow(now).date, -1), revision) : null;
  return { ...state, next, revision, serverNow: now.toISOString(), minEffectiveDate, maxEffectiveDate };
}
