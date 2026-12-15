import { createHash } from 'node:crypto';
import type { CalendarKind } from '../../../shared/time-settings/contracts.ts';

export class CalendarError extends Error {
  readonly code: 'invalid' | 'unsupported';

  constructor(code: 'invalid' | 'unsupported') {
    super(code);
    this.code = code;
  }
}

// Civil dates use UTC day ordinals solely as labels. An operational day can be
// longer or shorter than 24 hours, and has its own Riyadh wall-clock boundaries.
const civilDayMs = 86_400_000;
const datePattern = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
const pair = (number: number) => String(number).padStart(2, '0');

function ordinal(iso: string): number {
  if (typeof iso !== 'string' || !datePattern.test(iso) || iso.startsWith('0000')) throw new CalendarError('invalid');
  const ms = Date.parse(iso + 'T00:00:00Z');
  if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 10) !== iso) throw new CalendarError('invalid');
  return ms / civilDayMs;
}

function civilDate(day: number): string {
  const date = new Date(day * civilDayMs);
  const year = date.getUTCFullYear();
  if (!(year >= 1 && year <= 9999)) throw new CalendarError('unsupported');
  return date.toISOString().slice(0, 10);
}

export function shiftDate(iso: string, days: number): string {
  if (!Number.isSafeInteger(days)) throw new CalendarError('invalid');
  return civilDate(ordinal(iso) + days);
}

// See docs/UMM_AL_QURA_VERIFICATION.md. The wider conversion interval leaves
// room for adjacent preview dates on both sides of the editable timeline.
export const minEffectiveDate = '1950-10-13';
export const maxEffectiveDate = '2174-11-23';
export const conversionVersion = 'uaq-icu78.2-v1';
const firstYear = 1369;
const lastYear = 1600;
const referenceHash = '11dd97c143680a8f27743c345794c0b69ad8d08dc58dc2d2b5460a1bf2a203d8';

// Pin the data rather than the ICU binary version. Both conversion directions
// read the same table. Never extrapolate into ICU's civil fallback calendar.
function verifiedMonths(): number[] {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC', calendar: 'islamic-umalqura', numberingSystem: 'latn',
    year: 'numeric', month: 'numeric', day: 'numeric',
  });
  if (formatter.resolvedOptions().calendar !== 'islamic-umalqura') throw new CalendarError('unsupported');
  const parts = (n: number) => Object.fromEntries(
    formatter.formatToParts(n * civilDayMs).map(({ type, value }) => [type, Number(value)]),
  );
  let start = ordinal('1949-10-23');
  const starts: number[] = [];
  for (let year = firstYear; year <= lastYear; year++) {
    for (let month = 1; month <= 12; month++) {
      const first = parts(start);
      if (first.year !== year || first.month !== month || first.day !== 1) throw new CalendarError('unsupported');
      starts.push(start);
      const day = parts(start + 29).day;
      if (day !== 30 && day !== 1) throw new CalendarError('unsupported');
      start += day === 30 ? 30 : 29;
    }
  }
  starts.push(start); // Exclusive end of the last verified month.
  const hash = createHash('sha256').update(starts.join(',')).digest('hex');
  if (hash !== referenceHash) throw new CalendarError('unsupported');
  return starts;
}

let months: number[] | null | undefined;
function monthStarts(): number[] {
  if (months === undefined) {
    try { months = verifiedMonths(); }
    catch { months = null; }
  }
  if (!months) throw new CalendarError('unsupported');
  return months;
}

function monthIndex(starts: number[], day: number): number {
  let low = 0;
  let high = starts.length - 1;
  if (day < starts[low] || day >= starts[high]) throw new CalendarError('unsupported');
  while (high - low > 1) {
    const mid = Math.floor((low + high) / 2);
    if (starts[mid] <= day) low = mid;
    else high = mid;
  }
  return low;
}

export function calendarDates(inputCalendar: CalendarKind, inputDate: string): { gregorian: string; hijri: string } {
  if (inputCalendar === 'gregorian') {
    const day = ordinal(inputDate);
    const starts = monthStarts();
    const index = monthIndex(starts, day);
    const year = firstYear + Math.floor(index / 12);
    const hijri = `${year}-${pair(index % 12 + 1)}-${pair(day - starts[index] + 1)}`;
    return { gregorian: inputDate, hijri };
  }
  if (inputCalendar !== 'hijri' || typeof inputDate !== 'string' || !datePattern.test(inputDate)) {
    throw new CalendarError('invalid');
  }
  const [year, month, day] = inputDate.split('-').map(Number);
  if (!year || month < 1 || month > 12 || day < 1 || day > 30) throw new CalendarError('invalid');
  if (year < firstYear || year > lastYear) throw new CalendarError('unsupported');
  const starts = monthStarts();
  const index = (year - firstYear) * 12 + month - 1;
  const n = starts[index] + day - 1;
  if (n >= starts[index + 1]) throw new CalendarError('invalid');
  return { gregorian: civilDate(n), hijri: inputDate };
}

/** Inclusive civil dates of the month containing gregorianDate. */
export function monthBounds(calendar: CalendarKind, gregorianDate: string): { first: string; last: string } {
  const day = ordinal(gregorianDate);
  const starts = monthStarts();
  const index = monthIndex(starts, day);
  if (calendar === 'hijri') return { first: civilDate(starts[index]), last: civilDate(starts[index + 1] - 1) };
  if (calendar !== 'gregorian') throw new CalendarError('invalid');
  const date = new Date(day * civilDayMs);
  const last = Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0);
  return { first: gregorianDate.slice(0, 8) + '01', last: civilDate(last / civilDayMs) };
}
