import type { employeesErrorCodes } from '../../../shared/errors/contracts.ts';

export type EmployeesErrorCode = typeof employeesErrorCodes[number];
export class EmployeesFault extends Error {
  readonly reason: EmployeesErrorCode;
  readonly requestId?: string;
  constructor(reason: EmployeesErrorCode, requestId?: string) {
    super(reason);
    this.name = 'EmployeesFault'; this.reason = reason; this.requestId = requestId;
  }
}

/** Inspect only known duplicate keys; never expose the driver's message or value. */
export function employeeDuplicateReason(error: unknown): EmployeesErrorCode | undefined {
  const seen = new Set<object>(); let current = error;
  for (let depth = 0; depth < 6 && current && typeof current === 'object' && !seen.has(current); depth++) {
    seen.add(current);
    const own = (key: string): unknown => {
      const descriptor = Object.getOwnPropertyDescriptor(current, key);
      return descriptor && Object.hasOwn(descriptor, 'value') ? descriptor.value : undefined;
    };
    try {
      if (own('code') === 'ER_DUP_ENTRY' || own('errno') === 1062) {
        const message = own('sqlMessage') ?? own('message');
        if (typeof message === 'string') {
          const key = /for key ['`](?:[^'`]+\.)?(uq_employees_employee_number|uq_employees_biometric_number)['`]/i.exec(message)?.[1]?.toLowerCase();
          if (key === 'uq_employees_employee_number') return 'EMPLOYEES_DUPLICATE_NUMBER';
          if (key === 'uq_employees_biometric_number') return 'EMPLOYEES_DUPLICATE_BIOMETRIC';
        }
      }
      current = own('cause');
    } catch { return undefined; }
  }
  return undefined;
}
