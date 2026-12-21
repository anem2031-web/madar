import { randomUUID } from 'node:crypto';
import { expect, test } from 'vitest';
import type { TimeFields, TimeVersion } from '../../../../shared/time-settings/contracts.ts';
import { currentSettings, resolveWorkday } from '../../../core/operational-day/timeline.ts';
import { conversionVersion } from '../../../core/operational-day/index.ts';
import { createPreview } from '../preview.ts';
import { previewInput } from '../validation.ts';
import { createMemoryTimeSettingsStore } from './memory-store.ts';
import { currentFromHistory } from '../service.ts';

test('complete first page resolves boundaries and same-date replacements without more queries, partial pages fall back', async () => {
  const versions = [time('2026-12-02', 240, 1), time('2026-12-04', 260, 2), time('2026-12-02', 270, 3)];
  const rows = versions.map(v => ({ ...v, superseded: v.revision === 1, createdByName: 'QA' })).reverse();
  await createMemoryTimeSettingsStore([], versions).transaction(async tx => {
    const unexpected = async (): Promise<never> => { throw Error('unexpected timeline query'); };
    const local = { ...tx, getEffectiveVersion: unexpected, getNextVersion: unexpected };
    for (const stamp of ['2026-12-01T11:00', '2026-12-02T04:29', '2026-12-02T04:30', '2026-12-04T04:29', '2026-12-04T06:00']) {
      const now = instant(stamp);
      const expected = await currentSettings(tx, 3, now);
      expect(await currentFromHistory(local, rows, now)).toEqual(expected);
      expect(await currentFromHistory(tx, rows.slice(0, 1), now)).toEqual(expected);
    }
  });
});

const actor = randomUUID();
const instant = (stamp: string) => new Date(stamp + '+03:00');
const time = (date: string, minute: number, revision: number): TimeVersion => ({
  id: randomUUID(), revision, createdBy: actor, createdAt: '2026-10-01T12:00:00.000Z', conversionVersion,
  inputCalendar: 'gregorian', inputDate: date, effectiveDate: date, calendarKind: 'hijri',
  basisRef: null, startMinute: minute, endMinute: null, supersedesId: null, timeZone: 'Asia/Riyadh',
});
const entry: TimeFields = { calendarKind: 'hijri', inputCalendar: 'gregorian', inputDate: '2026-12-02',
  startMinute: 300, endMinute: 120, basisRef: null, basisVerified: false };

test('legacy revisions retain their original inherited start and transition duration', async () => {
  const store = createMemoryTimeSettingsStore([], [time('2026-12-02', 270, 1), time('2026-12-03', 300, 2), time('2026-12-04', 240, 3)]);
  await store.transaction(async tx => {
    const read = (stamp: string) => currentSettings(tx, 3, instant(stamp));
    expect(await read('2026-12-02T04:29:59.999')).toMatchObject({ workday: null, current: null, next: { revision: 1 } });
    const first = await read('2026-12-02T04:30');
    expect(first.workday).toBe('2026-12-02');
    for (const at of ['2026-12-03T00:00', '2026-12-03T04:29:59.999']) expect((await read(at)).workday).toBe(first.workday);
    const second = await read('2026-12-03T04:30');
    expect(second).toMatchObject({ workday: '2026-12-03', current: { revision: 2 }, next: { revision: 3 }, window: { minutes: 1470 } });
    expect(first.window?.end).toBe(second.window?.start);
    expect((await read('2026-12-04T04:59:59.999')).workday).toBe(second.workday);
    const third = await read('2026-12-04T05:00');
    expect(third).toMatchObject({ workday: '2026-12-04', window: { minutes: 1380 }, next: null });
    expect(third.window?.start).toBe(second.window?.end);
    expect((await resolveWorkday(tx, 1, instant('2026-12-04T04:45'))).workday).toBe('2026-12-04');
  });
});

test('revalidates the former and proposed coverage when correcting the first start', async () => {
  const store = createMemoryTimeSettingsStore([], [time('2026-12-02', 270, 1)]);
  await store.transaction(async tx => {
    const preview = (stamp: string) => createPreview(tx, entry, 1, actor, 'test', instant('2026-12-02T' + stamp));
    const earlier = await preview('04:00'), before = await preview('04:29:59.999'), active = await preview('04:30');
    expect(earlier.previewHash).toBe(before.previewHash);
    expect(before.timing).toBe('future');
    expect(active.timing).toBe('today');
    expect(active.previewHash).not.toBe(before.previewHash);
    expect((await preview('05:00')).previewHash).not.toBe(active.previewHash);
  });
});

test('backdating a calendar change clips the month segments to the neighboring revisions', async () => {
  const store = createMemoryTimeSettingsStore([], [
    { ...time('2026-11-12', 270, 1), calendarKind: 'gregorian', basisRef: 'ref' }, time('2026-11-22', 225, 2),
  ]);
  await store.transaction(async tx => {
    const result = await createPreview(tx, { ...entry, inputDate: '2026-11-20' }, 2, actor, 'test', instant('2026-12-01T05:00'));
    expect(result.oldMonth).toEqual({ first: '2026-11-12', last: '2026-11-19' });
    expect(result.newMonth).toEqual({ first: '2026-11-20', last: '2026-11-21' });
    expect(result.nextBoundary?.after.start).toBe('2026-11-22T03:45+03:00');
    expect(result.days[2]?.after?.end).toBe('2026-11-22T02:00+03:00');
    expect(result.blocked).toBeNull();
    expect(result.nextBoundary?.after.end).toBe(result.nextBoundary?.before.end);
    const consecutive = await createPreview(tx, { ...entry, inputDate: '2026-11-21' }, 2, actor, 'test', instant('2026-12-01T05:00'));
    expect(consecutive.nextBoundary).toBeNull();
    expect(consecutive.days[2]?.after?.minutes).toBe(1440);
    expect(consecutive.days[2]?.after?.start).toBe('2026-11-22T03:45+03:00');
    expect(consecutive.days[1]?.after?.end).toBe('2026-11-22T02:00+03:00');
    expect(consecutive.days[2]?.after?.end).toBe(consecutive.days[2]?.before?.end);
  });
});

test('overnight workdays exclude the end minute and the gap, including before a future version', async () => {
  const store = createMemoryTimeSettingsStore([], [
    { ...time('2026-12-02', 270, 1), endMinute: 120 },
    { ...time('2026-12-04', 180, 2), endMinute: 180 },
  ]);
  await store.transaction(async tx => {
    const read = (stamp: string) => currentSettings(tx, 2, instant(stamp));
    expect(await read('2026-12-02T04:29')).toMatchObject({ current: null, outsideWorkday: false, nextBoundaryAt: '2026-12-02T04:30+03:00' });
    for (const t of ['2026-12-02T04:30', '2026-12-03T00:00', '2026-12-03T01:59:59.999']) {
      expect(await read(t)).toMatchObject({ workday: '2026-12-02', window: { minutes: 1290 }, outsideWorkday: false });
    }
    for (const t of ['02:00', '03:00', '04:29:59.999']) {
      expect(await read('2026-12-03T' + t)).toMatchObject({ current: { revision: 1 }, window: null, workday: null,
        outsideWorkday: true, nextBoundaryAt: '2026-12-03T04:30+03:00' });
    }
    expect(await read('2026-12-04T02:00')).toMatchObject({ current: { revision: 1 }, next: { revision: 2 },
      outsideWorkday: true, nextBoundaryAt: '2026-12-04T03:00+03:00' });
    expect(await read('2026-12-04T03:00')).toMatchObject({ current: { revision: 2 }, workday: '2026-12-04',
      window: { minutes: 1440 }, nextBoundaryAt: '2026-12-05T03:00+03:00' });
  });
});

test('a same-day close leaves an unassigned gap through midnight, then refreshes at the next policy start', async () => {
  const store = createMemoryTimeSettingsStore([], [
    { ...time('2026-12-30', 480, 1), endMinute: 1020 },
    { ...time('2027-01-01', 390, 2), endMinute: 0 },
  ]);
  await store.transaction(async tx => {
    const read = (stamp: string) => currentSettings(tx, 2, instant(stamp));
    expect(await read('2026-12-31T16:59')).toMatchObject({ workday: '2026-12-31', window: { minutes: 540 } });
    for (const t of ['2026-12-31T17:00', '2026-12-31T23:59', '2027-01-01T00:00']) {
      expect(await read(t)).toMatchObject({ workday: null, outsideWorkday: true, nextBoundaryAt: '2027-01-01T06:30+03:00' });
    }
    expect(await read('2027-01-01T06:30')).toMatchObject({ workday: '2027-01-01', window: { minutes: 1050 } });
    expect(await read('2027-01-02T00:00')).toMatchObject({ workday: null, outsideWorkday: true });
  });
});

test('a closing time that meets the next opening exactly can be saved and is bound to the preview', async () => {
  const store = createMemoryTimeSettingsStore([], [
    { ...time('2026-11-01', 300, 1), endMinute: 300 },
    { ...time('2027-01-10', 120, 2), endMinute: 60 },
  ]);
  await store.transaction(async tx => {
    const preview = (endMinute: number) => createPreview(tx, { ...entry, endMinute }, 2, actor, 'test', instant('2026-12-01T12:00'));
    const exact = await preview(120);
    expect(exact.blocked).toBeNull();
    expect((await preview(119)).previewHash).not.toBe(exact.previewHash);
    expect((await preview(121)).blocked).toBe('overlap');
  });
});

test('invisible references never verify an organization-wide Gregorian basis', async () => {
  const input = previewInput({ ...entry, calendarKind: 'gregorian', basisRef: '\u200b', basisVerified: true });
  await createMemoryTimeSettingsStore([]).transaction(async tx => {
    expect((await createPreview(tx, input, 0, actor, 'test', new Date())).blocked).toBe('basis');
  });
});
