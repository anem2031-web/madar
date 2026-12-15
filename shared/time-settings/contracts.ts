export type CalendarKind = 'gregorian' | 'hijri';
export type TimeFields = {
  calendarKind: CalendarKind;
  inputCalendar: CalendarKind;
  inputDate: string;
  startMinute: number;
  endMinute: number;
  basisRef: string | null;
  basisVerified: boolean;
};
export type TimeVersion = Omit<TimeFields, 'basisVerified' | 'endMinute'> & {
  // Only versions written before independent end times have a null end.
  endMinute: number | null;
  id: string;
  revision: number;
  effectiveDate: string;
  timeZone: 'Asia/Riyadh';
  conversionVersion: string;
  createdAt: string;
  createdBy: string;
  supersedesId: string | null;
};
export type TimeWindow = { start: string; end: string; minutes: number };
export type TimeDetail = { version: TimeVersion; window: TimeWindow; gregorian: string; hijri: string };
export type TimeCurrent = {
  serverNow: string;
  workday: string | null;
  window: TimeWindow | null;
  outsideWorkday: boolean;
  nextBoundaryAt: string | null;
  current: TimeVersion | null;
  next: TimeVersion | null;
  revision: number;
  minEffectiveDate: string;
  maxEffectiveDate: string;
};
export type TimeHistoryInput = { beforeRevision?: number; atRevision?: number };
export type TimeHistory = {
  versions: Array<TimeVersion & { createdByName: string; status: 'current' | 'scheduled' | 'previous' | 'superseded' }>;
  atRevision: number;
  nextCursor?: number;
};
export type TimePreview = {
  gregorian: string;
  hijri: string;
  before: TimeVersion | null;
  next: TimeVersion | null;
  days: Array<{date: string; before: TimeWindow | null; after: TimeWindow | null}>;
  nextBoundary: {date: string; before: TimeWindow; after: TimeWindow} | null;
  oldMonth: {first: string; last: string} | null;
  newMonth: {first: string; last: string};
  timing: 'past' | 'today' | 'future';
  blocked: 'basis' | 'unchanged' | 'overlap' | null;
  expectedRevision: number;
  previewHash: string;
  supersedesId: string | null;
};
export type TimeSaveInput = TimeFields & Pick<TimePreview, 'expectedRevision' | 'previewHash' | 'supersedesId'> & {
  operationId: string;
};
export type TimeSaveResult = { id: string; revision: number; changed: boolean };
