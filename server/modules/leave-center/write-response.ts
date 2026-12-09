import type { LeaveTypeDefinition, LeaveTypeWriteResult } from '../../../shared/leave-center/contracts.ts';
import { fieldsInput, identifier, record, version } from './validation.ts';

export function readLeaveTypeDefinition(input: unknown): LeaveTypeDefinition {
  try {
    const row = record(input, ['id', 'name', 'nameEn', 'state', 'policy', 'version']);
    const fields = fieldsInput(row), id = identifier(row.id), entityVersion = version(row.version);
    if (row.state !== 'draft' || row.id !== id || row.name !== fields.name || row.nameEn !== fields.nameEn) throw new Error();
    // JSON storage may reorder keys. Compare scalar policy values, not incoming key order.
    for (const [key, value] of Object.entries(fields.policy)) {
      if ((row.policy as Record<string, unknown>)[key] !== value) throw new Error();
    }
    return { id, ...fields, state: 'draft', version: entityVersion };
  } catch { throw new Error('Stored leave definition is invalid.'); }
}
export function readWriteResult(input: unknown): LeaveTypeWriteResult {
  try {
    const row = record(input, ['leaveType', 'changed']);
    if (typeof row.changed !== 'boolean') throw new Error();
    return { leaveType: readLeaveTypeDefinition(row.leaveType), changed: row.changed };
  } catch { throw new Error('Stored leave write result is invalid.'); }
}
