import type { timeSettingsErrorCodes } from '../../../shared/errors/contracts.ts';

export type TimeSettingsReason = typeof timeSettingsErrorCodes[number];
export class TimeSettingsFault extends Error {
  readonly reason: TimeSettingsReason;
  readonly requestId?: string;
  constructor(reason: TimeSettingsReason, requestId?: string) {
    super(reason); this.name = 'TimeSettingsFault'; this.reason = reason; this.requestId = requestId;
  }
}
