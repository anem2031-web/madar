import type { CreateLeaveType, UpdateLeaveType } from '../../../../shared/leave-center/contracts.ts';

export type LeaveCenterAttempt = { kind: 'create'; input: CreateLeaveType } | { kind: 'update'; input: UpdateLeaveType };
export type LeaveAttemptScope = {
  isCurrent: () => boolean;
  read: () => LeaveCenterAttempt | null;
  store: (attempt: LeaveCenterAttempt) => void;
  clear: () => void;
};

/** Ephemeral memory owned by AuthScreen. No browser storage, cookies or module-global cache. */
export function createLeaveAttemptMemory() {
  let username: string | null = null;
  let scope: (LeaveAttemptScope & { invalidate: () => void }) | null = null;
  return {
    forTrustedUser(nextUsername: string | null): LeaveAttemptScope | null {
      if (nextUsername !== username) {
        scope?.invalidate(); username = nextUsername; scope = null;
        if (nextUsername !== null) {
          let active = true;
          let attempt: LeaveCenterAttempt | null = null;
          scope = {
            isCurrent: () => active,
            read: () => active ? attempt : null,
            store: value => { if (active) attempt = value; },
            clear: () => { attempt = null; },
            invalidate: () => { active = false; attempt = null; },
          };
        }
      }
      return scope;
    },
  };
}
