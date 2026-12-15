import { createHmac } from 'node:crypto';
import type { TimeFields, TimePreview } from '../../../shared/time-settings/contracts.ts';
import { calendarDates, CalendarError, conversionVersion, dayWindow, maxEffectiveDate, minEffectiveDate,
  monthBounds, shiftDate } from '../../core/operational-day/index.ts';
import { preceding, type TimelineReader } from '../../core/operational-day/timeline.ts';
import { TimeSettingsFault } from './errors.ts';

type Setting = Pick<TimeFields, 'startMinute'> | null;
function windowFor(date: string, prior: Setting, own: Setting) {
  return own ? dayWindow(date, prior?.startMinute ?? null, own.startMinute) : null;
}

export async function createPreview(reader: TimelineReader, input: TimeFields, revision: number,
  actorId: string, secret: string, now: Date): Promise<TimePreview> {
  try {
    const dates = calendarDates(input.inputCalendar, input.inputDate);
    const day = dates.gregorian;
    if (day < minEffectiveDate || day > maxEffectiveDate) throw new CalendarError('unsupported');
    const previous = shiftDate(day, -1), following = shiftDate(day, 1);
    const before = revision ? await reader.getEffectiveVersion(day, revision) : null;
    const prior = await preceding(reader, day, before, revision);
    const earlier = await preceding(reader, previous, prior, revision);
    const next = revision ? await reader.getNextVersion(day, revision) : null;
    const consecutive = next?.effectiveDate === following;
    const unchanged = windowFor(previous, earlier, prior);
    const transition = dayWindow(day, prior?.startMinute ?? null, input.startMinute);
    const original = windowFor(day, prior, before);
    const supersedesId = before?.effectiveDate === day ? before.id : null;
    const days = [
      { date: previous, before: unchanged, after: unchanged },
      { date: day, before: original, after: transition },
      { date: following, before: windowFor(following, before, consecutive ? next : before),
        after: windowFor(following, input, consecutive ? next : input) },
    ];
    const nextBoundary = next && !consecutive ? {
      date: next.effectiveDate,
      before: dayWindow(next.effectiveDate, before?.startMinute ?? null, next.startMinute),
      after: dayWindow(next.effectiveDate, input.startMinute, next.startMinute),
    } : null;
    const oldMonth = prior ? monthBounds(prior.calendarKind, previous) : null;
    if (oldMonth && prior) {
      if (oldMonth.first < prior.effectiveDate) oldMonth.first = prior.effectiveDate;
      oldMonth.last = previous;
    }
    const newMonth = monthBounds(input.calendarKind, day);
    newMonth.first = day;
    if (next && next.effectiveDate <= newMonth.last) newMonth.last = shiftDate(next.effectiveDate, -1);
    // Correcting the first version can remove time that was already covered.
    const start = Math.min(Date.parse(transition.start), Date.parse(original?.start ?? transition.start));
    const end = Math.max(Date.parse(transition.end), Date.parse(original?.end ?? transition.end));
    const nowMs = now.getTime();
    const crossed = [original?.start, original?.end, transition.start, transition.end]
      .map(boundary => !!boundary && nowMs >= Date.parse(boundary));
    const result: Omit<TimePreview, 'previewHash'> = {
      ...dates, before, next, days, nextBoundary, supersedesId, expectedRevision: revision,
      oldMonth, newMonth,
      timing: nowMs < start ? 'future' : nowMs >= end ? 'past' : 'today',
      blocked: input.calendarKind === 'gregorian' && (!input.basisRef || !input.basisVerified) ? 'basis'
        : supersedesId && before?.calendarKind === input.calendarKind && before.startMinute === input.startMinute
          && before.basisRef === input.basisRef ? 'unchanged' : null,
    };
    // Bind the decision to the exact preview, never to a volatile clock tick or the client clock.
    const previewHash = createHmac('sha256', secret).update(JSON.stringify([
      'time-settings-v1', 'Asia/Riyadh', conversionVersion, actorId, input, result, crossed,
    ])).digest('hex');
    return { ...result, previewHash };
  } catch (error) {
    if (error instanceof CalendarError) throw new TimeSettingsFault(error.code === 'unsupported'
      ? 'TIME_SETTINGS_UNSUPPORTED_DATE' : 'TIME_SETTINGS_INVALID_INPUT');
    throw error;
  }
}
