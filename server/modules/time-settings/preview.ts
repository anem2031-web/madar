import { createHmac } from 'node:crypto';
import type { TimeFields, TimePreview } from '../../../shared/time-settings/contracts.ts';
import { calendarDates, CalendarError, conversionVersion, maxEffectiveDate, minEffectiveDate,
  monthBounds, shiftDate } from '../../core/operational-day/index.ts';
import { preceding, versionWindow, type TimelineReader } from '../../core/operational-day/timeline.ts';
import { TimeSettingsFault } from './errors.ts';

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
    const unchanged = prior ? versionWindow(previous, earlier, prior) : null;
    const transition = versionWindow(day, prior, input);
    const original = before ? versionWindow(day, prior, before) : null;
    const supersedesId = before?.effectiveDate === day ? before.id : null;
    const days = [
      { date: previous, before: unchanged, after: unchanged },
      { date: day, before: original, after: transition },
      { date: following, before: consecutive ? versionWindow(following, before, next)
        : before ? versionWindow(following, before, before) : null,
        after: versionWindow(following, input, consecutive ? next : input) },
    ];
    const nextBoundary = next && !consecutive ? {
      date: next.effectiveDate,
      before: versionWindow(next.effectiveDate, before, next),
      after: versionWindow(next.effectiveDate, input, next),
    } : null;
    // Within one version each daily window lasts at most 24 hours. Check
    // both edges of its entire effective interval, including distant changes.
    const overlapsPrevious = unchanged && Date.parse(unchanged.end) > Date.parse(transition.start);
    const overlapsNext = next && Date.parse(versionWindow(shiftDate(next.effectiveDate, -1), input, input).end)
      > Date.parse(versionWindow(next.effectiveDate, input, next).start);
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
      blocked: overlapsPrevious || overlapsNext ? 'overlap'
        : input.calendarKind === 'gregorian' && (!input.basisRef || !input.basisVerified) ? 'basis'
        : supersedesId && before?.calendarKind === input.calendarKind && before.startMinute === input.startMinute
          && (before.endMinute ?? before.startMinute) === input.endMinute && before.basisRef === input.basisRef
          && original?.start === transition.start ? 'unchanged' : null,
    };
    // Bind the decision to the exact preview, never to a volatile clock tick or the client clock.
    const previewHash = createHmac('sha256', secret).update(JSON.stringify([
      'time-settings-v2', 'Asia/Riyadh', conversionVersion, actorId, input, result, crossed,
    ])).digest('hex');
    return { ...result, previewHash };
  } catch (error) {
    if (error instanceof CalendarError) throw new TimeSettingsFault(error.code === 'unsupported'
      ? 'TIME_SETTINGS_UNSUPPORTED_DATE' : 'TIME_SETTINGS_INVALID_INPUT');
    throw error;
  }
}
