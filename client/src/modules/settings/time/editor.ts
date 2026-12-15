import type { CalendarKind, TimeFields, TimePreview, TimeSaveInput, TimeVersion } from '../../../../../shared/time-settings/contracts.ts';

export type Draft = {
  calendarKind: CalendarKind;
  inputCalendar: CalendarKind;
  inputDate: string;
  time: string;
  endTime: string;
  basisRef: string;
  basisVerified: boolean;
};

export function clock(minute: number) {
  return [Math.floor(minute / 60), minute % 60].map(part => String(part).padStart(2, '0')).join(':');
}

// A proposed time is not an effective date or a verified legal basis.
export function newDraft(current: TimeVersion | null): Draft {
  const startMinute = current?.startMinute ?? 270;
  return {
    calendarKind: current?.calendarKind ?? 'hijri', inputCalendar: 'gregorian', inputDate: '',
    time: clock(startMinute), endTime: clock(current?.endMinute ?? startMinute),
    basisRef: current?.basisRef ?? '', basisVerified: false,
  };
}

export function editDraft(draft: Draft, patch: Partial<Draft>): Draft {
  const changed = { ...draft, ...patch };
  if (changed.inputCalendar !== draft.inputCalendar) changed.inputDate = '';
  if (changed.basisRef !== draft.basisRef || changed.calendarKind !== draft.calendarKind) changed.basisVerified = false;
  return changed;
}

function minuteOfDay(time: string) {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return null;
  const [hours, minutes] = time.split(':').map(Number);
  return hours * 60 + minutes;
}

export function draftTimes(draft: Draft) {
  const startMinute = minuteOfDay(draft.time), endMinute = minuteOfDay(draft.endTime);
  if (startMinute === null || endMinute === null) return null;
  const nextDay = endMinute <= startMinute;
  return { startMinute, endMinute, nextDay, minutes: endMinute - startMinute + (nextDay ? 1440 : 0) };
}

export function previewFields(draft: Draft): TimeFields | null {
  const times = draftTimes(draft);
  if (!times || !/^\d{4}-\d{2}-\d{2}$/.test(draft.inputDate)) return null;
  const basisRef = draft.calendarKind === 'gregorian' ? draft.basisRef.trim() || null : null;
  return {
    calendarKind: draft.calendarKind, inputCalendar: draft.inputCalendar, inputDate: draft.inputDate,
    startMinute: times.startMinute, endMinute: times.endMinute, basisRef, basisVerified: !!basisRef && draft.basisVerified,
  };
}

export type Review = { fields: TimeFields; preview: TimePreview };
export function prepareSave({ fields, preview }: Review, confirmed: boolean): TimeSaveInput | null {
  if (preview.blocked || (preview.supersedesId && !confirmed)) return null;
  if (fields.calendarKind === 'gregorian' && (!fields.basisRef || !fields.basisVerified)) return null;
  const { expectedRevision, previewHash, supersedesId } = preview;
  return { ...fields, expectedRevision, previewHash, supersedesId, operationId: crypto.randomUUID() };
}
