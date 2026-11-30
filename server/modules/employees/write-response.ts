import type { EmployeeMutationResult } from '../../../shared/employees/contracts.ts';

/** Receipt responses contain a reference only, never any employee field values. */
export function readEmployeeMutation(value: unknown): EmployeeMutationResult {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid stored employee response.');
  const row = value as Record<string, unknown>;
  if (Object.keys(row).length !== 3 || !['employeeId', 'version', 'changed'].every(key => Object.hasOwn(row, key))
    || typeof row.employeeId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(row.employeeId)
    || typeof row.version !== 'number' || !Number.isSafeInteger(row.version) || row.version < 1 || row.version > 4_294_967_295
    || typeof row.changed !== 'boolean') throw new Error('Invalid stored employee response.');
  return { employeeId: row.employeeId, version: row.version, changed: row.changed };
}
