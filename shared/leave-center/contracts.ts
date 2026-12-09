export type LeavePayMode = 'paid' | 'unpaid' | 'partial' | 'deduction';
export type LeaveDurationUnit = 'days' | 'weeks' | 'months';

/** Configuration only. These definitions do not execute payroll or employee requests. */
export type LeavePolicy = {
  schemaVersion: 1;
  durationUnit: LeaveDurationUnit;
  maximumDuration: string | null;
  annualEntitlementDays: string | null;
  annualEntitlementAfterFiveYearsDays: string | null;
  balanceEffect: 'none' | 'annual';
  payMode: LeavePayMode;
  wageBasis: 'gross';
  payPercentage: string | null;
  repeatDeductionPercentage: string | null;
  includeWorkerCosts: boolean;
  repeatIncludeWorkerCosts: boolean;
  repetitionNotes: string;
  requiresEvidence: boolean;
  requiresApproval: boolean;
  notes: string;
};

export type LeaveTypeDefinition = {
  id: string;
  name: string;
  nameEn: string;
  state: 'draft';
  policy: LeavePolicy;
  version: number;
};
export type LeaveTypeFields = Pick<LeaveTypeDefinition, 'name' | 'nameEn' | 'policy'>;
export type CreateLeaveType = LeaveTypeFields & { operationId: string };
export type UpdateLeaveType = LeaveTypeFields & {
  operationId: string;
  leaveTypeId: string;
  expectedVersion: number;
};
export type LeaveTypeList = { leaveTypes: LeaveTypeDefinition[]; nextCursor?: string };
export type LeaveTypeWriteResult = { leaveType: LeaveTypeDefinition; changed: boolean };

/** An empty editor is not a legal policy or a pre-created company leave type. */
export function emptyLeavePolicy(): LeavePolicy {
  return {
    schemaVersion: 1, durationUnit: 'days', maximumDuration: null,
    annualEntitlementDays: null, annualEntitlementAfterFiveYearsDays: null,
    balanceEffect: 'none', payMode: 'paid', wageBasis: 'gross', payPercentage: null,
    repeatDeductionPercentage: null, includeWorkerCosts: false, repeatIncludeWorkerCosts: false,
    repetitionNotes: '', requiresEvidence: false, requiresApproval: true, notes: '',
  };
}
