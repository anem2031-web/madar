import type { TimeCurrent, TimeVersion } from '../../../shared/time-settings/contracts.ts';
import { dayWindow, maxEffectiveDate, minEffectiveDate, riyadhNow, shiftDate } from './index.ts';

export interface TimelineReader {
  getEffectiveVersion(date: string, atRevision: number): Promise<TimeVersion | null>;
  getNextVersion(date: string, atRevision: number): Promise<TimeVersion | null>;
}

type Hours = Pick<TimeVersion, 'startMinute' | 'endMinute'>;

export function versionWindow(date: string, previous: Hours | null, version: Hours) {
  const legacyBoundary = previous?.endMinute === null ? previous.startMinute : null;
  return dayWindow(date, legacyBoundary, version.startMinute, version.endMinute);
}

// If this version already covered yesterday, no extra lookup is necessary.
export function preceding(reader: TimelineReader, date: string, version: TimeVersion | null, revision: number) {
  return version?.effectiveDate === date ? reader.getEffectiveVersion(shiftDate(date, -1), revision) : version;
}

export async function resolveWorkday(reader: TimelineReader, revision: number, moment: Date) {
  const { date } = riyadhNow(moment);
  const today = revision ? await reader.getEffectiveVersion(date, revision) : null;
  const uncovered = { current: null, workday: null, window: null, outsideWorkday: false };
  if (!today) return uncovered;
  const yesterday = today.endMinute === null ? await preceding(reader, date, today, revision) : null;
  const todayWindow = versionWindow(date, yesterday, today);
  let current = today, workday = date, window = todayWindow;
  if (moment.getTime() < Date.parse(todayWindow.start)) {
    const prior = yesterday ?? (today.endMinute === null ? null : await preceding(reader, date, today, revision));
    if (!prior) return uncovered;
    current = prior;
    workday = shiftDate(date, -1);
    const earlier = prior.endMinute === null ? await preceding(reader, workday, prior, revision) : null;
    window = versionWindow(workday, earlier, prior);
  }
  // Keep the policy available in a gap, but do not attribute movements to a
  // neighboring day. A movement source must retain these for review.
  if (moment.getTime() >= Date.parse(window.end)) {
    return { current, workday: null, window: null, outsideWorkday: true };
  }
  return { current, workday, window, outsideWorkday: false };
}

export async function currentSettings(reader: TimelineReader, revision: number, now: Date): Promise<TimeCurrent> {
  const state = await resolveWorkday(reader, revision, now);
  const { date } = riyadhNow(now);
  const next = revision ? await reader.getNextVersion(state.current?.effectiveDate ?? shiftDate(date, -1), revision) : null;
  let nextBoundaryAt = state.window?.end ?? null;
  if (state.outsideWorkday && state.current) {
    const candidate = next?.effectiveDate === date ? next : state.current;
    const start = versionWindow(date, state.current, candidate).start;
    const tomorrow = shiftDate(date, 1);
    nextBoundaryAt = Date.parse(start) > now.getTime() ? start
      : versionWindow(tomorrow, state.current, next?.effectiveDate === tomorrow ? next : state.current).start;
  } else if (!state.current && next) {
    nextBoundaryAt = versionWindow(next.effectiveDate, null, next).start;
  }
  return { ...state, next, nextBoundaryAt, revision, serverNow: now.toISOString(), minEffectiveDate, maxEffectiveDate };
}
