import type { TimeVersion } from '../../../shared/time-settings/contracts.ts';
import type { AuthAudit, AuthStore, AuthTransaction } from '../auth/store.ts';
import type { WriteOperationsTransaction } from '../../core/write-operations/store.ts';

export interface TimeSettingsTransaction extends AuthTransaction, WriteOperationsTransaction {
  appendAudits(events: AuthAudit[]): Promise<void>;
  getLatestRevision(): Promise<number>;
  getEffectiveVersion(date: string, atRevision: number): Promise<TimeVersion | null>;
  getNextVersion(date: string, atRevision: number): Promise<TimeVersion | null>;
  listVersions(beforeRevision: number | undefined, limit: number, atRevision: number):
    Promise<Array<TimeVersion & { superseded: boolean; createdByName: string }>>;
  insertVersion(value: TimeVersion): Promise<boolean>;
}

export interface TimeSettingsStore extends AuthStore {
  transaction<T>(work: (tx: TimeSettingsTransaction) => Promise<T>): Promise<T>;
}
