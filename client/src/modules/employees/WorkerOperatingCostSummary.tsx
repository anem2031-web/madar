import { calculateEmployeeDailyOperatingCost } from '../../../../shared/employees/operating-costs.ts';
import type { EmployeeLabels } from './locale.ts';

export function WorkerOperatingCostSummary({ fields, labels, idPrefix }: {
  fields: Parameters<typeof calculateEmployeeDailyOperatingCost>[0]; labels: EmployeeLabels; idPrefix: string;
}) {
  let dailyCost: string | null = null;
  let message = labels.workerCostsIncomplete;
  try {
    const result = calculateEmployeeDailyOperatingCost(fields);
    if (result.status === 'complete') dailyCost = result.dailyCost;
  } catch {
    message = labels.workerCostsInvalid;
  }
  return <div className="mt-4 min-w-0 rounded-xl border border-line bg-surface p-4 text-sm leading-7">
    <p className="break-words">{labels.workerCostsFormula}</p>
    <p className="field-hint">{labels.workerCostsRounding}</p>
    <p id={`${idPrefix}-daily-cost-label`} className="mt-3 font-bold">{labels.dailyOperatingCost}</p>
    <output aria-labelledby={`${idPrefix}-daily-cost-label`} aria-live="polite" className="mt-1 block break-words font-semibold">
      {dailyCost === null ? message : <bdi dir="ltr">{dailyCost}</bdi>}
    </output>
  </div>;
}
