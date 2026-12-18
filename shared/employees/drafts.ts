import type { EmployeeFieldKey } from './fields.ts';
import type { employeeFieldSchemaVersion } from './fields.ts';

export const initialDraftKeys = ['statusFrom','restDays','restStart','openingMode','openingThrough','openingRef','openingMatched'] as const;
export type EmployeeDraftFields = Record<EmployeeFieldKey, string> & Partial<Record<typeof initialDraftKeys[number],string>>;
export type EmployeeDraftSummary = { id: string; employeeId: string | null; baseEmployeeVersion: number | null;
  step: number; version: number; updatedAt: string };
export type SavedEmployeeDraft = EmployeeDraftSummary & { ownerUserId: string; fields: EmployeeDraftFields };
export type SaveEmployeeDraftInput = { schemaVersion: typeof employeeFieldSchemaVersion; operationId: string; draftId: string; expectedVersion: number;
  employeeId: string | null; baseEmployeeVersion: number | null; step: number; fields: EmployeeDraftFields };
export type EmployeeDraftReceipt = { draftId: string; version: number };
export type EmployeeDraftReference = { draftId: string; draftVersion: number };
export type DeleteEmployeeDraftInput = { schemaVersion: typeof employeeFieldSchemaVersion; operationId: string; draftId: string;
  expectedVersion: number; kind: 'create' | 'update' };
export type DeleteEmployeeDraftReceipt = { draftId: string; version: number; kind: 'create' | 'update'; deleted: true };
