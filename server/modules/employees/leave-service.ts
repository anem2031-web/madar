import { shiftDate } from '../../core/operational-day/index.ts';
import { isDeepStrictEqual } from 'node:util';
import { createHmac } from 'node:crypto';
import type { Employee, EmployeeFields } from '../../../shared/employees/contracts.ts';
import type { Change, InitialData, LeaveClock, LeaveData, LeaveReview, Section } from '../../../shared/employees/leave-data.ts';
import { blankLeave, leavePermissions, onDay, openingNet, restOn, sections } from '../../../shared/employees/leave-data.ts';
import { hasPermission } from '../../core/permissions/guard.ts';
import type { AuthUser } from '../auth/store.ts';
import { AuthFault } from '../auth/errors.ts';
import { EmployeesFault } from './errors.ts';
import { checkDates } from './leave-validation.ts';
import type { EmployeesTransaction, LeaveEmployee } from './store.ts';

export function authorizeSection(actor: AuthUser, section: Section, correction = false) {
  if (!hasPermission(actor,leavePermissions[section]) || (correction && !hasPermission(actor,'employees.opening.correct')))
    throw new AuthFault('AUTH_FORBIDDEN');
}

export function initialSections(fields: EmployeeFields, initial: InitialData, actor: AuthUser) {
  const data = blankLeave(fields.annualLeaveOpeningBalance);
  data.status = [{start:initial.start,status:fields.employmentStatus,reference:''}];
  const changes: Change[] = [{section:'status',value:data.status}];
  if (initial.rest) {
    authorizeSection(actor,'rest');
    data.rest = [initial.rest]; changes.push({section:'rest',value:data.rest});
  }
  if (initial.opening || fields.annualLeaveOpeningBalance !== null) {
    authorizeSection(actor,'opening');
    if (initial.opening && initial.opening.amount !== fields.annualLeaveOpeningBalance) throw new EmployeesFault('EMPLOYEES_LEAVE_INVALID');
    data.opening = initial.opening ?? data.opening;
    changes.push({section:'opening',value:data.opening});
  }
  checkDates(fields.joinedOn,data);
  return changes;
}

export async function profile(tx: EmployeesTransaction, actor: AuthUser, id: string, now: Date): Promise<Employee | null> {
  const allowed = sections.filter(section => hasPermission(actor,leavePermissions[section]));
  const result = await tx.employeeSnapshot(id, now, allowed);
  if (!result) return null;
  const { employee, snapshot: { data, history, clock } } = result;
  const missing: Section[] = [];
  const at = onDay(data.status,clock.asOf), currentRest = restOn(data.rest,clock.asOf);
  if (at) employee.employmentStatus = at.status;
  else missing.push('status');
  if (!currentRest) missing.push('rest');
  if (data.status.some(r=>r.status==='inactive') && !data.service.length) missing.push('service');
  if (data.opening.mode === 'pending') missing.push('opening');
  const next = clock.asOf ? data.status.find(r=>r.start > clock.asOf!) : undefined;
  employee.leave = { clock, data: Object.fromEntries(allowed.map(key=>[key,data[key]])), history,
    missing, statusFrom:at?.start ?? null, nextStatus:next ? {...next,reference:''} : null,
    currentRest:currentRest ? {...currentRest,reason:''} : null, verified:data.opening.mode !== 'pending' };
  return employee;
}

// A boundary scan covers all intervening days, including a short inactive period between two active endpoints.
export function statusDifferences(before: LeaveData['status'], after: LeaveData['status']) {
  const boundaries = [...new Set([...before,...after].map(v=>v.start))].sort();
  let i=0,j=0;
  return boundaries.flatMap((start,index)=>{
    while(i<before.length && before[i].start<=start) i++;
    while(j<after.length && after[j].start<=start) j++;
    const previous=before[i-1]?.status??null, proposed=after[j-1]?.status??null;
    if(previous===proposed)return [];
    const next=boundaries[index+1];
    return [{ start,end:next?shiftDate(next,-1):null,previous,proposed }];
  });
}

export function confirmChange(input: LeaveReview, employee: LeaveEmployee, data: LeaveData, clock: LeaveClock, actor: AuthUser, secret: string) {
  const {change} = input;
  const correcting = change.section === 'opening' && data.opening.mode !== 'pending';
  authorizeSection(actor,change.section,correcting);
  if (input.correction !== correcting) throw new EmployeesFault('EMPLOYEES_LEAVE_REVIEW');
  const updated = { ...data, [change.section]: change.value };
  checkDates(employee.joinedOn,updated);
  if (change.section === 'status') {
    const boundary = clock.asOf;
    const past = data.status.filter(row => !boundary || row.start <= boundary);
    // Scheduled entries may be cancelled. Effective entries can only be corrected with evidence.
    if (past.length && !change.value.some(r=> !boundary || r.start <= boundary)) throw new EmployeesFault('EMPLOYEES_LEAVE_REFERENCE');
    for (const r of change.value) {
      const same = data.status.find(v=>v.start===r.start && v.status===r.status && v.reference===r.reference);
      if (!same && (!boundary || r.start < boundary || data.status.some(v=>v.start===r.start)) && !r.reference)
        throw new EmployeesFault('EMPLOYEES_LEAVE_REFERENCE');
    }
    if (past.some(p=>!change.value.some(r=>r.start===p.start)) &&
      !change.value.some(r=>r.reference && (!boundary || r.start<=boundary) && !past.some(p=>isDeepStrictEqual(p,r))))
      throw new EmployeesFault('EMPLOYEES_LEAVE_REFERENCE');
  }
  if (change.section==='opening' && change.value.mode==='new' && (data.opening.bookings.length || data.opening.sources.length))
    throw new EmployeesFault('EMPLOYEES_LEAVE_PROTECTED');
  if (change.section==='opening' && correcting && (change.value.mode==='pending' || (data.opening.mode==='verified' && change.value.mode==='new')))
    throw new EmployeesFault('EMPLOYEES_LEAVE_PROTECTED');
  const before = data[change.section];
  if (isDeepStrictEqual(before, change.value)) throw new EmployeesFault('EMPLOYEES_LEAVE_INVALID');
  const preview = createHmac('sha256',secret).update(JSON.stringify(['employee-leave-v1',actor.id,employee.id,employee.version,
    clock.revision,clock.day,clock.asOf,input.reason,change,correcting])).digest('hex');
  return { preview, before, after:change.value, intervals: change.section==='status' ? statusDifferences(data.status,change.value):[], currentNet:change.section==='opening' ? openingNet(data.opening) : null,
    proposedNet:change.section==='opening' ? openingNet(updated.opening) : null, clock,
    canSave:change.section !== 'status' || !!clock.day };
}
