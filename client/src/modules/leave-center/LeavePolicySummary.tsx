import type { LeavePolicy } from '../../../../shared/leave-center/contracts.ts';
import type { Language } from '../../i18n/locale.ts';
import { leaveCenterMessages } from './locale.ts';

/** Shared by the policy detail and the audit before/after view. */
export function LeavePolicySummary({ policy, language }: { policy: LeavePolicy; language: Language }) {
  const labels = leaveCenterMessages[language];
  const value = (text: string | null) => text ?? labels.notSpecified;
  return <div className="min-w-0">
    <dl className="account-details mt-5">
      <div><dt>{labels.duration}</dt><dd><bdi>{value(policy.maximumDuration)}</bdi> {labels[policy.durationUnit]}</dd></div>
      <div><dt>{labels.entitlement}</dt><dd><bdi>{value(policy.annualEntitlementDays)}</bdi></dd></div>
      <div><dt>{labels.entitlementAfterFiveYears}</dt><dd><bdi>{value(policy.annualEntitlementAfterFiveYearsDays)}</bdi></dd></div>
      <div><dt>{labels.balanceEffect}</dt><dd>{policy.balanceEffect === 'annual' ? labels.balanceAnnual : labels.balanceNone}</dd></div>
      <div><dt>{labels.payMode}</dt><dd>{labels[policy.payMode]}</dd></div>
      <div><dt>{labels.wageBasis}</dt><dd>{labels.gross}</dd></div>
      {policy.payPercentage !== null && <div><dt>{policy.payMode === 'partial' ? labels.paidPercentage : labels.deductionPercentage}</dt><dd><bdi>{policy.payPercentage}%</bdi></dd></div>}
      {policy.payMode === 'deduction' && <>
        <div><dt>{labels.costFirst}</dt><dd>{policy.includeWorkerCosts ? labels.yes : labels.no}</dd></div>
        <div><dt>{labels.repeatPercentage}</dt><dd><bdi>{policy.repeatDeductionPercentage === null ? labels.notSpecified : `${policy.repeatDeductionPercentage}%`}</bdi></dd></div>
        {policy.repeatDeductionPercentage !== null && <div><dt>{labels.costRepeat}</dt><dd>{policy.repeatIncludeWorkerCosts ? labels.yes : labels.no}</dd></div>}
      </>}
      <div><dt>{labels.evidence}</dt><dd>{policy.requiresEvidence ? labels.yes : labels.no}</dd></div>
      <div><dt>{labels.approval}</dt><dd>{policy.requiresApproval ? labels.yes : labels.no}</dd></div>
    </dl>
    {policy.payMode === 'deduction' && (policy.includeWorkerCosts || policy.repeatIncludeWorkerCosts) && <div className="mt-5 min-w-0 rounded-xl border border-line p-4">
      <p className="field-hint">{labels.costsHint}</p><p className="field-hint mt-2">{labels.costsFormula}</p><p className="field-hint mt-2">{labels.costsIncompleteHint}</p>
    </div>}
    {policy.payMode === 'deduction' && policy.repetitionNotes && <div className="mt-5"><h4 className="text-sm font-semibold">{labels.repetitionNotes}</h4><p className="mt-2 whitespace-pre-wrap break-words text-sm leading-7" dir="auto">{policy.repetitionNotes}</p></div>}
    {policy.notes && <div className="mt-5"><h4 className="text-sm font-semibold">{labels.notes}</h4><p className="mt-2 whitespace-pre-wrap break-words text-sm leading-7" dir="auto">{policy.notes}</p></div>}
  </div>;
}
