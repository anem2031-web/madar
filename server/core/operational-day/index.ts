import type { TimeWindow } from '../../../shared/time-settings/contracts.ts';
import { CalendarError, shiftDate } from './calendar.ts';

export { CalendarError, calendarDates, conversionVersion, maxEffectiveDate, minEffectiveDate, monthBounds, shiftDate } from './calendar.ts';

const localFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Riyadh', calendar: 'gregory', numberingSystem: 'latn',
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

export function riyadhNow(now: Date): { date: string; minute: number } {
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) throw new CalendarError('invalid');
  const parts = Object.fromEntries(localFormatter.formatToParts(now).map(({ type, value }) => [type, value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, minute: Number(parts.hour) * 60 + Number(parts.minute) };
}

function boundary(date: string, minute: number): string {
  if (!Number.isInteger(minute) || minute < 0 || minute >= 1440) throw new CalendarError('invalid');
  const hh = String(Math.floor(minute / 60)).padStart(2, '0');
  const mm = String(minute % 60).padStart(2, '0');
  const stamp = `${date}T${hh}:${mm}+03:00`;
  // If zone rules ever change, refuse to label a boundary with a wrong offset.
  const actual = riyadhNow(new Date(stamp));
  if (actual.date !== date || actual.minute !== minute) throw new CalendarError('unsupported');
  return stamp;
}

/** [start, end). Equal times cover a full day. Only legacy rows inherit the prior closing clock. */
export function dayWindow(date: string, previousMinute: number | null, startMinute: number, endMinute: number | null = null): TimeWindow {
  const start = boundary(date, endMinute === null ? previousMinute ?? startMinute : startMinute);
  const endDate = endMinute !== null && endMinute > startMinute ? date : shiftDate(date, 1);
  const end = boundary(endDate, endMinute ?? startMinute);
  return { start, end, minutes: (Date.parse(end) - Date.parse(start)) / 60_000 };
}
