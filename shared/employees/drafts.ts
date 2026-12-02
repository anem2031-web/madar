import type { EmployeeFieldKey } from './fields.ts';

export type EmployeeDraftFields = Record<EmployeeFieldKey, string>;
export type EmployeeDraftSummary = { id: string; employeeId: string | null; baseEmployeeVersion: number | null;
  step: number; version: number; updatedAt: string };
export type SavedEmployeeDraft = EmployeeDraftSummary & { ownerUserId: string; fields: EmployeeDraftFields };
export type SaveEmployeeDraftInput = { schemaVersion: 2; operationId: string; draftId: string; expectedVersion: number;
  employeeId: string | null; baseEmployeeVersion: number | null; step: number; fields: EmployeeDraftFields };
export type EmployeeDraftReceipt = { draftId: string; version: number };
export type EmployeeDraftReference = { draftId: string; draftVersion: number };
