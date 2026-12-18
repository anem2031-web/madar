import type { EmployeeStatus } from './contracts.ts';
import type { employeeFieldSchemaVersion } from './fields.ts';

export type StateEntry = { start: string; status: EmployeeStatus; reference: string };
export type ServicePeriod = { start: string; end: string | null; reference: string };
export type RestSchedule = { start: string; end: string | null; days: number[]; reason: string };
export type Source = { year: string; amount: string };
export type Booking = { reference: string; start: string; end: string; days: string; included: boolean };
export type Opening = { mode: 'pending' | 'new' | 'verified'; amount: string | null; through: string | null;
  reference: string; matched: boolean; sources: Source[]; bookings: Booking[] };
export type LeaveData = { status: StateEntry[]; service: ServicePeriod[]; rest: RestSchedule[]; opening: Opening };
export type Section = keyof LeaveData;
export type Change = { [K in Section]: { section: K; value: LeaveData[K] } }[Section];
export type LeaveClock = { day: string | null; asOf: string | null; next: string | null; revision: number };
export type InitialData = { start: string; rest?: RestSchedule; opening?: Opening };
export type LeaveReview = { employeeId: string; expectedVersion: number; change: Change; correction: boolean; reason: string };
export type LeaveWrite = LeaveReview & { schemaVersion: typeof employeeFieldSchemaVersion; operationId: string; preview: string };
export type Revision = { section: Section; version: number; actorId: string; createdAt: string; reason: string;
  before: LeaveData[Section] | null; after: LeaveData[Section] };
export type LeaveProfile = { clock: LeaveClock; data: Partial<LeaveData>; history: Revision[];
  missing: Section[]; statusFrom: string | null; nextStatus: StateEntry | null; currentRest: RestSchedule | null; verified: boolean };

export const leavePermissions = {
  status: 'employees.change_status', rest: 'employees.rest.manage', service: 'employees.service.manage', opening: 'employees.opening.document',
} as const;
export const sections = Object.keys(leavePermissions) as Section[];
export function blankOpening(amount: string | null): Opening {
  return { mode: 'pending', amount, through: null, reference: '', matched: false, sources: [], bookings: [] };
}
export function blankLeave(amount: string | null): LeaveData {
  return { status: [], service: [], rest: [], opening: blankOpening(amount) };
}
export function onDay<T extends { start: string; end?: string | null }>(rows: T[], date: string | null) {
  return date ? rows.filter(r => r.start <= date && (!r.end || r.end >= date)).sort((a,b) => b.start.localeCompare(a.start))[0] ?? null : null;
}
export function restOn(rows: RestSchedule[], date: string | null) {
  return onDay(rows.filter(r => r.end), date) ?? onDay(rows.filter(r => !r.end), date);
}
export function openingNet(value: Opening) {
  if (value.amount === null || !value.matched || value.mode === 'pending') return null;
  const total = value.bookings.reduce((n,b) => n - (b.included ? 0 : Math.round(Number(b.days) * 100)), Math.round(Number(value.amount) * 100));
  return (total / 100).toFixed(2);
}
