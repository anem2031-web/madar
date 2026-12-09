import type { leaveCenterErrorCodes } from '../../../shared/errors/contracts.ts';

export type LeaveCenterReason = typeof leaveCenterErrorCodes[number];
export class LeaveCenterFault extends Error {
  readonly reason: LeaveCenterReason;
  readonly requestId?: string;
  constructor(reason: LeaveCenterReason, requestId?: string) {
    super(reason); this.name = 'LeaveCenterFault'; this.reason = reason; this.requestId = requestId;
  }
}
