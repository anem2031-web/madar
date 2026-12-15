import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test, vi } from 'vitest';
import { timeSettingsErrorCodes } from '../../../../shared/errors/contracts.ts';
import type { TimeCurrent, TimePreview, TimeVersion } from '../../../../shared/time-settings/contracts.ts';
import { TimeSettingsScreen } from '../../../../client/src/modules/settings/time/TimeSettingsScreen.tsx';
import { draftTimes, editDraft, newDraft, prepareSave, previewFields } from '../../../../client/src/modules/settings/time/editor.ts';
import { timeFailure, timeSettingsMessages } from '../../../../client/src/modules/settings/time/locale.ts';
import { refreshDelay } from '../../../../client/src/modules/settings/time/useTimeSettings.ts';

const fixture = vi.hoisted(() => ({ state: {} as Record<string, unknown> }));
vi.mock('../../../../client/src/modules/settings/time/useTimeSettings.ts', async importOriginal => ({
  ...await importOriginal<object>(), useTimeSettings: () => fixture.state,
}));

const sample: TimeVersion = {
  id: 'd5bd6c5f-0001-4000-8000-513599732342', revision: 1, effectiveDate: '2026-11-20',
  inputCalendar: 'gregorian', inputDate: '2026-11-20', calendarKind: 'hijri', startMinute: 270, endMinute: null,
  basisRef: null, timeZone: 'Asia/Riyadh', conversionVersion: 'test', supersedesId: null,
  createdAt: '2026-11-19T10:00:00.000Z', createdBy: 'account',
};
const current: TimeCurrent = {
  current: null, next: null, window: null, workday: null, serverNow: '2026-11-19T10:00:00.000Z',
  nextBoundaryAt: null, outsideWorkday: false,
  minEffectiveDate: '2026-01-01', maxEffectiveDate: '2026-12-31', revision: 0,
};
const fields = previewFields(editDraft(newDraft(null), { inputDate: '2026-11-20', time: '05:00', endTime: '05:00' }))!;
const regular = { start: '2026-11-20T04:30+03:00', end: '2026-11-21T04:30+03:00', minutes: 1440 };
const preview: TimePreview = {
  before: sample, next: null, gregorian: sample.effectiveDate, hijri: '1448-06-10', oldMonth: null,
  newMonth: { first: '2026-11-20', last: '2026-12-09' }, nextBoundary: null,
  days: [{ date: sample.effectiveDate, before: regular, after: {
    start: '2026-11-20T05:00+03:00', end: '2026-11-21T05:00+03:00', minutes: 1440,
  } }],
  expectedRevision: 1, previewHash: 'a'.repeat(64), blocked: null, timing: 'future', supersedesId: null,
};
function render(language: 'ar' | 'en', options: Record<string, unknown> = {}) {
  fixture.state = { current, ...options };
  return renderToStaticMarkup(createElement(TimeSettingsScreen, {
    language, verificationPending: false, attemptScope: { attempt: null },
    accessHandlers: { onReadForbidden: vi.fn(), onActionForbidden: vi.fn(), onSessionInvalid: vi.fn() },
    foregroundActions: { begin: () => true, end: vi.fn() },
  }));
}

test('effective date is explicit, changing the calculation calendar keeps the date and changing the entry calendar clears it', () => {
  const draft = newDraft(null);
  expect(draft.time).toBe('04:30');
  expect(previewFields(draft)).toBeNull();
  const entered = editDraft(draft, { inputDate: sample.inputDate });
  expect(editDraft(entered, { calendarKind: 'gregorian' }).inputDate).toBe(entered.inputDate);
  expect(editDraft(entered, { inputCalendar: 'hijri' }).inputDate).toBe('');
  expect(previewFields({ ...entered, time: '00:00' })?.startMinute).toBe(0);
  expect(previewFields({ ...entered, time: '23:59' })?.startMinute).toBe(1439);
  expect(previewFields({ ...entered, time: '24:00' })).toBeNull();
});

test('Gregorian activation requires fresh verification, with no attestation or reference leaking into Hijri settings', () => {
  const draft = newDraft({ ...sample, calendarKind: 'gregorian', basisRef: 'Document A' });
  expect(draft.basisVerified).toBe(false);
  const verified = { ...draft, inputDate: '2026-11-20', basisVerified: true };
  expect(editDraft(verified, { basisRef: 'Document B' }).basisVerified).toBe(false);
  expect(previewFields(editDraft(verified, { calendarKind: 'hijri' }))).toMatchObject({ basisRef: null, basisVerified: false });
  expect(prepareSave({ preview, fields: { ...fields, calendarKind: 'gregorian' } }, true)).toBeNull();
  expect(prepareSave({ preview, fields: previewFields(verified)! }, false)).toMatchObject({
    ...previewFields(verified), expectedRevision: 1, previewHash: preview.previewHash, operationId: expect.any(String),
  });
});

test('start and end are independent, with full-day, same-day and overnight durations', () => {
  const draft = editDraft(newDraft(null), { inputDate: sample.effectiveDate });
  expect(draft).toMatchObject({ time: '04:30', endTime: '04:30' });
  expect(draftTimes(draft)).toMatchObject({ nextDay: true, minutes: 1440 });
  expect(newDraft({ ...sample, startMinute: 360 })).toMatchObject({ time: '06:00', endTime: '06:00' });
  expect(newDraft({ ...sample, endMinute: 0 })).toMatchObject({ time: '04:30', endTime: '00:00' });
  const shorter = editDraft(draft, { endTime: '02:00' });
  expect(draftTimes(shorter)).toMatchObject({ startMinute: 270, endMinute: 120, nextDay: true, minutes: 1290 });
  const sameDay = editDraft(shorter, { time: '01:59' });
  expect(draftTimes(sameDay)).toMatchObject({ nextDay: false, minutes: 1 });
  const proposal = previewFields(sameDay)!;
  expect(proposal).toMatchObject({ startMinute: 119, endMinute: 120 });
  expect(prepareSave({ fields: proposal, preview }, false)).toMatchObject({ startMinute: 119, endMinute: 120 });
  for (const endTime of ['', '2:00', '24:00', '18:60', '02:00:30']) {
    expect(previewFields({ ...draft, endTime })).toBeNull();
  }
});

test('confirmation is required only for corrections and blocked previews cannot create a save command', () => {
  const correction = { fields, preview: { ...preview, supersedesId: sample.id } };
  expect(prepareSave(correction, false)).toBeNull();
  expect(prepareSave(correction, true)?.supersedesId).toBe(sample.id);
  expect(prepareSave({ fields, preview: { ...preview, blocked: 'unchanged' } }, true)).toBeNull();
  expect(prepareSave({ fields, preview: { ...preview, blocked: 'overlap' } }, true)).toBeNull();
});

test('an open page refreshes at the server boundary and at an earlier proposed transition', () => {
  const snapshot = { value: { ...current, serverNow: '2026-11-20T01:29:00Z', next: sample, nextBoundaryAt: regular.start }, received: 0 };
  expect(refreshDelay(snapshot, null, 500)).toBe(59_500);
  const proposal = { ...snapshot, value: { ...snapshot.value, next: null, nextBoundaryAt: null } };
  expect(refreshDelay(proposal, { fields, preview }, 60_050)).toBe(-50);
  expect(refreshDelay(proposal, { fields, preview }, 0)).toBe(60_000);
  expect(refreshDelay({ ...snapshot, value: { ...current, serverNow: '2026-11-21T01:29:00Z' } },
    { fields, preview }, 0)).toBe(60_000);
  const gap = { ...snapshot.value, current: { ...sample, endMinute: 120 }, outsideWorkday: true,
    serverNow: '2026-11-21T00:00:00Z', next: null, nextBoundaryAt: regular.end };
  expect(refreshDelay({ ...snapshot, value: gap }, null, 0)).toBe(90 * 60_000);
  expect(refreshDelay({ value: current, received: 0 }, null, 100)).toBeNull();
});

for (const language of ['ar', 'en'] as const) {
  const labels = timeSettingsMessages[language];
  test(language + ' shows both calendar controls, preview before saving, dates, warnings and localized failures', () => {
    const html = render(language);
    expect(html).toContain(labels.empty);
    expect(html).toContain(labels.entryCalendar);
    expect(html).toContain(labels.calendar);
    expect(html).toContain(labels.preview);
    expect(html).not.toContain(labels.save);
    const result = render(language, { review: { fields, preview } });
    for (const expected of [labels.save, labels.noEffects, '2026-11-20 04:30', '2026-11-21 05:00', preview.hijri, '<table', '<ol']) {
      expect(result).toContain(expected);
    }
    for (const code of timeSettingsErrorCodes) expect(timeFailure(code, labels)).toBe(labels[code]);
    expect(timeFailure('private detail', labels)).toBe(labels.TIME_SETTINGS_UNAVAILABLE);
  });

  test(language + ' renders both clocks, duration, gap status and policy limits in history', () => {
    const empty = render(language);
    expect(empty).toContain(labels.start);
    expect(empty).toContain(labels.end);
    expect(empty.match(/type="time"/g)).toHaveLength(2);
    expect(empty).toContain(labels.nextDay);
    expect(empty).toContain(labels.length + ' 24');
    const short = { ...sample, endMinute: 960 };
    const html = render(language, {
      current: { ...current, current: short, outsideWorkday: true },
      history: { versions: [{ ...short, status: 'current', createdByName: 'Manager' }] },
    });
    expect(html).toContain(labels.sameDay);
    expect(html).toContain(labels.outsideWorkday);
    expect(html).toContain(labels.gap);
    expect(html.match(/>16:00<\/bdi>/g)).toHaveLength(2);
  });

  test(language + ' keeps the existing version visible, requires confirmation and prevents saving blocked changes', () => {
    const options = { history: { versions: [{ ...sample, status: 'superseded', createdByName: 'Manager' }] },
      detail: { version: sample, window: regular, gregorian: preview.gregorian, hijri: preview.hijri } };
    const result = render(language, { ...options, review: { fields, preview: { ...preview, supersedesId: sample.id,
      days: [{ ...preview.days[0], after: { start: '2026-11-20T05:00+03:00', end: '2026-11-21T05:00+03:00', minutes: 1440 } }],
    } } });
    expect(result).toContain(labels.previousStart);
    expect(result).toContain('2026-11-20 05:00');
    expect(result).toContain(labels.newMonth);
    expect(result).toContain(labels.replacement);
    expect(result).toContain(labels.superseded);
    expect(result).toContain('Manager');
    expect(result).toContain('aria-expanded="true"');
    expect(result).toContain('disabled="">' + labels.save);
    for (const blocked of ['basis', 'unchanged', 'overlap'] as const) {
      const html = render(language, { review: { fields, preview: { ...preview, blocked } } });
      expect(html).toContain(blocked === 'basis' ? labels.awaitingBasis : labels[blocked]);
      expect(html).not.toContain(labels.save);
    }
  });

  test(language + ' separates the first scheduled version, shows a consecutive boundary and locks changes during an uncertain save', () => {
    const scheduled = { ...current, revision: 1, next: sample };
    const waiting = render(language, { current: scheduled });
    expect(waiting).toContain(labels.noCurrent);
    expect(waiting).toContain(labels.nextTitle);
    expect(waiting).not.toContain(labels.empty);
    const following = { date: '2026-11-21', before: regular, after: {
      start: '2026-11-21T05:30+03:00', end: '2026-11-22T04:30+03:00', minutes: 1380,
    } };
    const html = render(language, { review: { fields, preview: {
      ...preview, next: { ...sample, effectiveDate: following.date, startMinute: 330, endMinute: 270 }, days: [...preview.days, following],
    } } });
    expect(html).toContain(labels.nextStart);
    expect(html).toContain('2026-11-21 05:30');
    const retry = render(language, { retry: prepareSave({ fields, preview }, false) });
    expect(retry).toContain(labels.retry);
    expect(retry).toContain(labels.TIME_SETTINGS_UNCERTAIN);
    expect(retry).not.toContain('<form');
  });
}
