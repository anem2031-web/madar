import type { wages } from '../../../database/schema/index.ts';
import { gross } from '../../../shared/annual-leave/operations.ts';
import { monthBounds } from '../../core/operational-day/index.ts';
import { valid } from '../annual-leave/engine.ts';
import { check, validateWage } from '../leave-requests/operation-rules.ts';

type WageVersion = Pick<typeof wages.$inferSelect, 'employeeId' | 'month' | 'revision' | 'wage'>;
type Service = { employeeId: string; joinedOn: string; lastPayableOn: string | null };

/** Service component only. All amounts are integer halalas before time adjustments. */
export function draftServicePay(month: string, staff: readonly Service[], history: readonly WageVersion[]) {
  check(valid(month + '-01'), 'dates');
  const { first, last } = monthBounds('gregorian', month + '-01');
  check(valid(last), 'dates');
  const ids = new Set(staff.map(row => row.employeeId));
  check(ids.size === staff.length && !ids.has(''));
  const effective = new Map<string, WageVersion>();
  const seen = new Map<string, Set<number>>();
  for (const row of history) {
    if (!ids.has(row.employeeId)) continue;
    check(valid(row.month + '-01') && Number.isSafeInteger(row.revision) && row.revision > 0);
    const revisions = seen.get(row.employeeId) ?? new Set<number>();
    check(!revisions.has(row.revision));
    revisions.add(row.revision);
    seen.set(row.employeeId, revisions);
    if (row.month > month) continue;
    const previous = effective.get(row.employeeId);
    if (!previous || row.month > previous.month ||
        (row.month === previous.month && row.revision > previous.revision)) {
      effective.set(row.employeeId, row);
    }
  }

  return staff.map(({ employeeId, joinedOn, lastPayableOn }) => {
    check(valid(joinedOn) && (lastPayableOn === null ||
      (valid(lastPayableOn) && lastPayableOn >= joinedOn)), 'dates');
    const from = joinedOn > first ? joinedOn : first;
    const through = lastPayableOn && lastPayableOn < last ? lastPayableOn : last;
    if (from > through) return { employeeId, status: 'outsideService' as const };
    const source = effective.get(employeeId);
    if (!source) return { employeeId, status: 'missingWage' as const };
    const wage = validateWage(source.wage, source.month);
    const monthlyHalalas = gross(wage);
    const serviceDays = Number(through.slice(-2)) - Number(from.slice(-2)) + 1;
    // The validated wage ceiling keeps this product within safe integer range.
    const serviceHalalas = from === first && through === last
      ? monthlyHalalas
      : Math.floor((monthlyHalalas * Math.min(serviceDays, 30) + 15) / 30);
    return {
      employeeId, status: 'calculated' as const, from, through, serviceDays,
      effectiveMonth: source.month, revision: source.revision, wage, monthlyHalalas, serviceHalalas,
    };
  });
}
