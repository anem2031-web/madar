import type { TimeVersion } from '../../../../shared/time-settings/contracts.ts';
import type { AuthUser } from '../../auth/store.ts';
import { createMemoryLeaveCenterStore } from '../../leave-center/tests/memory-store.ts';
import type { TimeSettingsStore, TimeSettingsTransaction } from '../store.ts';

// Reuse the serialized auth/audit/receipt fixture. This is not a TiDB lock simulator.
export function createMemoryTimeSettingsStore(users: AuthUser[], initial: TimeVersion[] = []) {
  const base = createMemoryLeaveCenterStore(users);
  let versions = structuredClone(initial);
  const store: TimeSettingsStore = {
    transaction: work => base.transaction(async common => {
      const copy = structuredClone(versions);
      const timeline = (snapshot: number) => copy.filter(row => row.revision <= snapshot);
      const tx: TimeSettingsTransaction = {
        ...common,
        async appendAudits(events) { for (const event of events) await common.appendAudit(event); },
        async getLatestRevision() { return copy.at(-1)?.revision ?? 0; },
        async getEffectiveVersion(date, snapshot) {
          return timeline(snapshot).filter(row => row.effectiveDate <= date)
            .sort((a, b) => b.effectiveDate.localeCompare(a.effectiveDate) || b.revision - a.revision)[0] ?? null;
        },
        async getNextVersion(date, snapshot) {
          return timeline(snapshot).filter(row => row.effectiveDate > date)
            .sort((a, b) => a.effectiveDate.localeCompare(b.effectiveDate) || b.revision - a.revision)[0] ?? null;
        },
        async listVersions(before, limit, snapshot) {
          const rows = timeline(snapshot);
          return rows.filter(row => !before || row.revision < before).reverse().slice(0, limit).map(row => ({
            ...row, createdByName: base.users.get(row.createdBy)!.username,
            superseded: rows.some(other => other.supersedesId === row.id),
          }));
        },
        async insertVersion(value) {
          if (copy.some(row => row.revision === value.revision || (value.supersedesId && row.supersedesId === value.supersedesId))) return false;
          copy.push(structuredClone(value)); return true;
        },
      };
      const result = await work(tx);
      versions = copy;
      return result;
    }),
  };
  return { ...store, get versions() { return versions; }, get users() { return base.users; },
    get receipts() { return base.receipts; }, get events() { return base.events; },
    setAuditFailure: base.setAuditFailure, setReceiptFailure: base.setReceiptFailure };
}
