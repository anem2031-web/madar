import type { Change, InitialData, LeaveData, LeaveReview, LeaveWrite, Opening, RestSchedule } from '../../../shared/employees/leave-data.ts';
import { employeeFieldSchemaVersion } from '../../../shared/employees/fields.ts';
import { EmployeesFault } from './errors.ts';
import { date, decimalDays, identifier, record, schema, status, text, version } from './validation.ts';

function invalid(): never { throw new EmployeesFault('EMPLOYEES_LEAVE_INVALID'); }
function rows(v: unknown) { return Array.isArray(v) && v.length <= 500 ? v as unknown[] : invalid(); }
const required = (v: unknown, max = 160) => text(v,max)!;
const optional = (v: unknown) => text(v,160,true) ?? '';
function period(r: Record<string,unknown>) {
  const start = date(r.start)!, end = date(r.end,true);
  if (end && end < start) invalid();
  return { start,end };
}
function rest(v: unknown): RestSchedule {
  const r = record(v,['start','end','days','reason']);
  const days = rows(r.days).map(day => typeof day === 'number' && Number.isInteger(day) && day >= 0 && day <= 6 ? day : invalid());
  if (!days.length || new Set(days).size !== days.length) invalid();
  return { ...period(r), days: days.sort(), reason: required(r.reason,300) };
}
function opening(v: unknown): Opening {
  const r = record(v,['mode','amount','through','reference','matched','sources','bookings']);
  const { mode,matched } = r;
  if ((mode !== 'new' && mode !== 'verified' && mode !== 'pending') || typeof matched !== 'boolean') invalid();
  const amount = r.amount === null ? null : decimalDays(r.amount), through = date(r.through,true), reference = optional(r.reference);
  const sources = rows(r.sources).map(item => {
    const row = record(item,['year','amount']);
    if (typeof row.year !== 'string' || !/^(?:[1-9]\d{3})?$/.test(row.year)) invalid();
    return { year: row.year, amount: decimalDays(row.amount) };
  }).sort((a,b) => a.year.localeCompare(b.year));
  const cents = (value: string) => Math.round(Number(value)*100);
  if (sources.length && (amount === null || new Set(sources.map(s => s.year)).size !== sources.length
    || sources.reduce((sum,s) => sum + cents(s.amount),0) !== cents(amount))) throw new EmployeesFault('EMPLOYEES_OPENING_SOURCES');
  const bookings = rows(r.bookings).map(item => {
    const row = record(item,['reference','start','end','days','included']);
    const {start,end} = period(row), days = decimalDays(row.days);
    if (!end || cents(days) <= 0 || typeof row.included !== 'boolean') invalid();
    return { reference: required(row.reference), start,end,days,included: row.included };
  }).sort((a,b) => a.reference.toLowerCase().localeCompare(b.reference.toLowerCase()));
  if (new Set(bookings.map(b => b.reference.toLowerCase())).size !== bookings.length) throw new EmployeesFault('EMPLOYEES_BOOKING_DUPLICATE');
  if (mode === 'new' && (through || amount !== '0.00' || !matched || sources.length || bookings.length)) invalid();
  if (mode === 'verified' && (!through || !reference || amount === null || !matched)) invalid();
  return { mode,amount,through,reference,matched,sources,bookings };
}
function byStart(a: {start:string},b: {start:string}) { return a.start.localeCompare(b.start); }
function overlaps(list: {start:string; end:string|null}[]) {
  return list.some((v,i) => i > 0 && (!list[i-1].end || list[i-1].end! >= v.start));
}
function parseChange(input: unknown): Change {
  const {section,value} = record(input,['section','value']);
  switch (section) {
    case 'status': {
      const list = rows(value).map(item => {
        const v = record(item,['start','status','reference']);
        return { start: date(v.start)!, status: status(v.status), reference: optional(v.reference) };
      }).sort(byStart);
      if (new Set(list.map(r=>r.start)).size !== list.length) throw new EmployeesFault('EMPLOYEES_STATUS_DUPLICATE');
      return { section,value:list };
    }
    case 'service': {
      const list = rows(value).map(item => {
        const v = record(item,['start','end','reference']);
        return { ...period(v),reference:required(v.reference) };
      }).sort(byStart);
      if (overlaps(list)) throw new EmployeesFault('EMPLOYEES_SERVICE_OVERLAP');
      return { section,value:list };
    }
    case 'rest': {
      const list = rows(value).map(rest).sort((a,b)=>byStart(a,b)||Number(!!a.end)-Number(!!b.end));
      const base = list.filter(r=>!r.end), temp = list.filter(r=>r.end);
      if (overlaps(temp)) throw new EmployeesFault('EMPLOYEES_REST_OVERLAP');
      if (new Set(base.map(r=>r.start)).size !== base.length || temp.some(r=>!base.length || base[0].start > r.start))
        throw new EmployeesFault('EMPLOYEES_REST_BASE');
      return { section,value:list };
    }
    case 'opening': return { section,value:opening(value) };
    default: return invalid();
  }
}
export function parseInitial(input: unknown): InitialData {
  const row = record(input,['start'],['rest','opening']);
  const schedule = row.rest === undefined ? undefined : rest(row.rest);
  if (schedule?.end) invalid();
  return { start: date(row.start)!, ...(schedule ? {rest:schedule} : {}), ...(row.opening !== undefined ? {opening:opening(row.opening)} : {}) };
}
export function checkDates(joinedOn: string, data: LeaveData) {
  if ([...data.status,...data.service,...data.rest,...data.opening.bookings].some(r=>r.start < joinedOn)
    || (data.opening.through && data.opening.through < joinedOn)) throw new EmployeesFault('EMPLOYEES_LEAVE_BEFORE_JOIN');
}
function review(row: Record<string, unknown>): LeaveReview {
  if (typeof row.correction !== "boolean") invalid();
  return { correction:row.correction,employeeId:identifier(row.employeeId),expectedVersion:version(row.expectedVersion),
    change:parseChange(row.change),reason:required(row.reason,300) };
}
const keys = ['employeeId','expectedVersion','change','reason','correction'];
export function previewLeaveInput(input: unknown) { return review(record(input,keys)); }
export function writeLeaveInput(input: unknown): LeaveWrite {
  schema(input);
  const row = record(input,[...keys,'schemaVersion','operationId','preview']);
  return { ...review(row), schemaVersion:employeeFieldSchemaVersion, operationId:identifier(row.operationId), preview:required(row.preview,64) };
}
