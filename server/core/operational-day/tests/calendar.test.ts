import { expect, test } from 'vitest';
import {
  CalendarError, calendarDates, dayWindow, maxEffectiveDate, minEffectiveDate, monthBounds, riyadhNow, shiftDate,
} from '../index.ts';

// Independent Saudi Press Agency date pairs. Sources in docs/UMM_AL_QURA_VERIFICATION.md.
test.each([
  ['2024-02-29', '1445-08-19'],
  ['2026-05-17', '1447-11-30'],
  ['2026-06-15', '1447-12-29'],
  ['2026-06-16', '1448-01-01'],
])('Umm al-Qura matches the published date %s in both directions', (gregorian, hijri) => {
  expect(calendarDates('gregorian', gregorian)).toEqual({ gregorian, hijri });
  expect(calendarDates('hijri', hijri)).toEqual({ gregorian, hijri });
});

test('the supported timeline has a conversion margin for neighboring preview dates', () => {
  expect(calendarDates('gregorian', minEffectiveDate).hijri).toBe('1370-01-01');
  expect(calendarDates('gregorian', maxEffectiveDate).hijri).toBe('1600-12-28');
  expect(calendarDates('gregorian', shiftDate(minEffectiveDate, -2)).hijri).toBe('1369-12-28');
  expect(calendarDates('gregorian', shiftDate(maxEffectiveDate, 2)).hijri).toBe('1600-12-30');
  expect(calendarDates('hijri', '1369-01-01').gregorian).toBe('1949-10-23');
});

test('both conversion directions agree for all 82,214 civil days, including every month boundary', () => {
  let count = 0;
  for (let date = '1949-10-23'; date <= '2174-11-25'; date = shiftDate(date, 1)) {
    const { hijri } = calendarDates('gregorian', date);
    if (calendarDates('hijri', hijri).gregorian !== date) throw new Error('Round-trip mismatch on ' + date);
    count++;
  }
  expect(count).toBe(82_214);
});

test('month bounds use the chosen calendar and include the last day', () => {
  expect(monthBounds('gregorian', '2024-02-29')).toEqual({ first: '2024-02-01', last: '2024-02-29' });
  expect(monthBounds('gregorian', '2026-12-01')).toEqual({ first: '2026-12-01', last: '2026-12-31' });
  expect(monthBounds('hijri', '2026-05-17')).toEqual({ first: '2026-04-18', last: '2026-05-17' });
  expect(monthBounds('hijri', '2026-06-15')).toEqual({ first: '2026-05-18', last: '2026-06-15' });
  expect(monthBounds('hijri', '2026-06-16').first).toBe('2026-06-16');
});

test('invalid dates cannot silently become another day or calendar', () => {
  for (const date of ['1447-12-30', '1447-02-31', '1448-13-01', '1448-00-01', '1448-08-00', '1448-1-01', '0000-01-01']) {
    expect(() => calendarDates('hijri', date)).toThrowError(expect.objectContaining({ code: 'invalid' }));
  }
  for (const date of ['2026-02-29', '2026-04-31', '2026-01-00', '2026-1-02', '2026-01-02T00:00:00Z', '0000-01-01']) {
    expect(() => calendarDates('gregorian', date)).toThrowError(expect.objectContaining({ code: 'invalid' }));
  }
  expect(() => shiftDate('2024-02-29', 0.5)).toThrow(CalendarError);
  expect(() => riyadhNow(new Date(Number.NaN))).toThrow(CalendarError);
});

test('dates outside verified data cannot use arithmetic fallback', () => {
  for (const date of ['1949-10-22', '2174-11-26']) {
    expect(() => calendarDates('gregorian', date)).toThrowError(expect.objectContaining({ code: 'unsupported' }));
  }
  for (const date of ['1368-12-29', '1601-01-01']) {
    expect(() => calendarDates('hijri', date)).toThrowError(expect.objectContaining({ code: 'unsupported' }));
  }
});

test('Riyadh civil date is independent of the server timezone', () => {
  expect(riyadhNow(new Date('2026-12-31T20:59:59.999Z'))).toEqual({ date: '2026-12-31', minute: 1439 });
  expect(riyadhNow(new Date('2026-12-31T21:00:00Z'))).toEqual({ date: '2027-01-01', minute: 0 });
  expect(riyadhNow(new Date('2026-12-03T01:29:59.999Z')).minute).toBe(269);
  expect(riyadhNow(new Date('2026-12-03T01:30:00Z')).minute).toBe(270);
});

test('transition preserves the prior closing boundary, including adjacent changes and midnight', () => {
  const prior = dayWindow('2026-11-19', null, 270);
  const transition = dayWindow('2026-11-20', 270, 300);
  const following = dayWindow('2026-11-21', 300, 270);
  expect(prior.minutes).toBe(1440);
  expect(transition).toEqual({ start: '2026-11-20T04:30+03:00', end: '2026-11-21T05:00+03:00', minutes: 1470 });
  expect(prior.end).toBe(transition.start);
  expect(transition.end).toBe(following.start);
  expect(following.minutes).toBe(1410);
  expect(dayWindow('2024-02-29', 0, 1439)).toEqual({
    start: '2024-02-29T00:00+03:00', end: '2024-03-01T23:59+03:00', minutes: 2879,
  });
  expect(dayWindow('2026-12-31', 1439, 0).minutes).toBe(1);
  expect(dayWindow('2026-12-31', 1430, 10).minutes).toBe(20);
  for (const minute of [-1, 0.5, 1440, Number.NaN]) {
    expect(() => dayWindow('2026-12-31', null, minute)).toThrow(CalendarError);
    expect(() => dayWindow('2026-12-31', minute, 270)).toThrow(CalendarError);
  }
});
