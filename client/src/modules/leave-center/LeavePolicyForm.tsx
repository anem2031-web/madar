import { useState } from 'react';
import type { FormEvent } from 'react';
import { emptyLeavePolicy } from '../../../../shared/leave-center/contracts.ts';
import type { LeaveDurationUnit, LeavePayMode, LeavePolicy, LeaveTypeDefinition, LeaveTypeFields } from '../../../../shared/leave-center/contracts.ts';
import { LeaveWorkerCostPreview } from './LeaveWorkerCostPreview.tsx';
import type { Language } from '../../i18n/locale.ts';
import type { AccessFailureHandlers } from '../auth/access-failures.ts';
import type { LeaveCenterLabels } from './locale.ts';

type Validation = 'invalidNames' | 'invalidDuration' | 'invalidEntitlement' | 'invalidPercentage' | 'invalidNotes';
const textLength = (value: string) => Array.from(value).length;
function validDecimal(value: string | null, maximum: number, positive = false, integer = false) {
  return value === null || (/^\d{1,4}(?:\.\d{1,2})?$/.test(value)
    && Number(value) <= maximum && Number(value) >= (positive ? Number.MIN_VALUE : 0) && (!integer || Number.isInteger(Number(value))));
}
export function leaveFormValidation(fields: LeaveTypeFields): Validation | null {
  if (![fields.name, fields.nameEn].every(value => textLength(value.trim()) > 0 && textLength(value.trim()) <= 150)) return 'invalidNames';
  const policy = fields.policy;
  if (!validDecimal(policy.maximumDuration, 3660, true, policy.durationUnit !== 'days')) return 'invalidDuration';
  if (![policy.annualEntitlementDays, policy.annualEntitlementAfterFiveYearsDays].every(value => validDecimal(value, 3660))) return 'invalidEntitlement';
  if (policy.payMode === 'partial' && (policy.payPercentage === null || !validDecimal(policy.payPercentage, 100, true) || Number(policy.payPercentage) >= 100)) return 'invalidPercentage';
  if (policy.payMode === 'deduction' && (policy.payPercentage === null || !validDecimal(policy.payPercentage, 200, true)
    || !validDecimal(policy.repeatDeductionPercentage, 200, true))) return 'invalidPercentage';
  if (textLength(policy.repetitionNotes) > 200 || textLength(policy.notes) > 1000) return 'invalidNotes';
  return null;
}
function nullable(value: string) { return value.trim() || null; }

export function LeavePolicyForm({ definition, labels, disabled, pending, onCancel, onSave, workerPreview }: {
  definition?: LeaveTypeDefinition; labels: LeaveCenterLabels; disabled: boolean; pending: boolean;
  onCancel: () => void; onSave: (fields: LeaveTypeFields) => Promise<boolean>;
  workerPreview?: { language: Language; accessHandlers: AccessFailureHandlers; allowed: boolean };
}) {
  const [name, setName] = useState(definition?.name ?? '');
  const [nameEn, setNameEn] = useState(definition?.nameEn ?? '');
  const [policy, setPolicy] = useState<LeavePolicy>(() => definition ? { ...definition.policy } : emptyLeavePolicy());
  const [validation, setValidation] = useState<Validation | null>(null);
  const set = <K extends keyof LeavePolicy>(key: K, value: LeavePolicy[K]) => { setValidation(null); setPolicy(previous => ({ ...previous, [key]: value })); };
  const changePayMode = (value: LeavePayMode) => {
    setValidation(null);
    setPolicy(previous => ({ ...previous, payMode: value, payPercentage: null, repeatDeductionPercentage: null,
      includeWorkerCosts: false, repeatIncludeWorkerCosts: false, repetitionNotes: '' }));
  };
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const fields: LeaveTypeFields = { name: name.trim(), nameEn: nameEn.trim(), policy: { ...policy, notes: policy.notes.trim(), repetitionNotes: policy.repetitionNotes.trim() } };
    const failure = leaveFormValidation(fields);
    setValidation(failure);
    if (!failure) await onSave(fields);
  };
  const decimalField = (id: string, label: string, value: string | null, onChange: (value: string | null) => void, required = false, hint?: string) => (
    <label className="field" htmlFor={id}><span>{label}{!required && <span className="ms-2 text-xs font-normal text-muted">({labels.optional})</span>}</span>
      <input id={id} name={id} dir="ltr" inputMode="decimal" autoComplete="off" value={value ?? ''} maxLength={8} required={required}
        aria-describedby={hint ? `${id}-hint` : undefined} onChange={event => onChange(nullable(event.target.value))} />
      {hint && <span id={`${id}-hint`} className="field-hint">{hint}</span>}
    </label>
  );
  return <form className="min-w-0 rounded-2xl border border-line bg-surface p-4 sm:p-6" noValidate onSubmit={submit} aria-busy={pending}>
    <h3 className="text-lg font-bold">{definition ? labels.editHeading : labels.createHeading}</h3>
    <fieldset disabled={disabled} className="mt-5 grid min-w-0 gap-5">
      <div className="grid min-w-0 gap-5 md:grid-cols-2">
        <label className="field" htmlFor="leave-name"><span>{labels.name}</span><input id="leave-name" name="leave-name" dir="rtl" lang="ar" autoComplete="off" required maxLength={300} value={name} aria-describedby="leave-name-hint" onChange={event => { setName(event.target.value); setValidation(null); }} /></label>
        <label className="field" htmlFor="leave-name-en"><span>{labels.nameEn}</span><input id="leave-name-en" name="leave-name-en" dir="ltr" lang="en" autoComplete="off" required maxLength={300} value={nameEn} aria-describedby="leave-name-hint" onChange={event => { setNameEn(event.target.value); setValidation(null); }} /></label>
      </div>
      <p id="leave-name-hint" className="field-hint">{labels.nameHint}</p>
      <h4 className="font-bold">{labels.policyHeading}</h4>
      <p className="field-hint">{labels.optionalHint}</p>
      <div className="grid min-w-0 gap-5 md:grid-cols-2">
        {decimalField('leave-maximum-duration', labels.duration, policy.maximumDuration, value => set('maximumDuration', value))}
        <label className="field" htmlFor="leave-duration-unit"><span>{labels.durationUnit}</span><select id="leave-duration-unit" name="leave-duration-unit" value={policy.durationUnit} onChange={event => set('durationUnit', event.target.value as LeaveDurationUnit)}>
          <option value="days">{labels.days}</option><option value="weeks">{labels.weeks}</option><option value="months">{labels.months}</option>
        </select></label>
        {decimalField('leave-entitlement', labels.entitlement, policy.annualEntitlementDays, value => set('annualEntitlementDays', value))}
        {decimalField('leave-entitlement-five-years', labels.entitlementAfterFiveYears, policy.annualEntitlementAfterFiveYearsDays, value => set('annualEntitlementAfterFiveYearsDays', value))}
        <label className="field" htmlFor="leave-balance-effect"><span>{labels.balanceEffect}</span><select id="leave-balance-effect" name="leave-balance-effect" value={policy.balanceEffect} onChange={event => set('balanceEffect', event.target.value as LeavePolicy['balanceEffect'])}>
          <option value="none">{labels.balanceNone}</option><option value="annual">{labels.balanceAnnual}</option>
        </select></label>
        <label className="field" htmlFor="leave-pay-mode"><span>{labels.payMode}</span><select id="leave-pay-mode" name="leave-pay-mode" value={policy.payMode} onChange={event => changePayMode(event.target.value as LeavePayMode)}>
          <option value="paid">{labels.paid}</option><option value="unpaid">{labels.unpaid}</option><option value="partial">{labels.partial}</option><option value="deduction">{labels.deduction}</option>
        </select></label>
      </div>
      {(policy.payMode === 'partial' || policy.payMode === 'deduction') && decimalField('leave-pay-percentage', policy.payMode === 'partial' ? labels.paidPercentage : labels.deductionPercentage,
        policy.payPercentage, value => set('payPercentage', value), true, policy.payMode === 'partial' ? labels.partialHint : labels.deductionHint)}
      {policy.payMode === 'deduction' && <div className="grid min-w-0 gap-5 rounded-xl border border-line p-4">
        <label className="flex items-start gap-3 text-sm leading-7"><input type="checkbox" className="mt-2 shrink-0" checked={policy.includeWorkerCosts} onChange={event => set('includeWorkerCosts', event.target.checked)} /><span>{labels.costFirst}</span></label>
        {decimalField('leave-repeat-percentage', labels.repeatPercentage, policy.repeatDeductionPercentage, value => {
          setPolicy(previous => ({ ...previous, repeatDeductionPercentage: value, repeatIncludeWorkerCosts: value ? previous.repeatIncludeWorkerCosts : false })); setValidation(null);
        })}
        {policy.repeatDeductionPercentage !== null && <label className="flex items-start gap-3 text-sm leading-7"><input type="checkbox" className="mt-2 shrink-0" checked={policy.repeatIncludeWorkerCosts} onChange={event => set('repeatIncludeWorkerCosts', event.target.checked)} /><span>{labels.costRepeat}</span></label>}
        <p className="field-hint">{labels.costsHint}</p>
        <p className="field-hint">{labels.costsFormula}</p>
        <p className="field-hint">{labels.costsIncompleteHint}</p>
        {workerPreview && <LeaveWorkerCostPreview {...workerPreview} policy={policy} labels={labels} />}
        <label className="field" htmlFor="leave-repetition-notes"><span>{labels.repetitionNotes}</span><textarea className="w-full min-w-0 resize-y rounded-[9px] border border-line bg-paper px-[9px] py-[7px] text-[length:var(--type-field)] leading-normal max-sm:text-base disabled:bg-surface" id="leave-repetition-notes" name="leave-repetition-notes" dir="auto" rows={2} maxLength={400} value={policy.repetitionNotes} aria-describedby="leave-repetition-hint" onChange={event => set('repetitionNotes', event.target.value)} /></label>
        <p id="leave-repetition-hint" className="field-hint">{labels.repetitionHint}</p>
      </div>}
      <label className="flex items-start gap-3 text-sm leading-7"><input type="checkbox" className="mt-2 shrink-0" checked={policy.requiresEvidence} onChange={event => set('requiresEvidence', event.target.checked)} /><span>{labels.evidence}</span></label>
      <label className="flex items-start gap-3 text-sm leading-7"><input type="checkbox" className="mt-2 shrink-0" checked={policy.requiresApproval} onChange={event => set('requiresApproval', event.target.checked)} /><span>{labels.approval}</span></label>
      <label className="field" htmlFor="leave-policy-notes"><span>{labels.notes}</span><textarea className="w-full min-w-0 resize-y rounded-[9px] border border-line bg-paper px-[9px] py-[7px] text-[length:var(--type-field)] leading-normal max-sm:text-base disabled:bg-surface" id="leave-policy-notes" name="leave-policy-notes" dir="auto" rows={4} maxLength={2000} value={policy.notes} onChange={event => set('notes', event.target.value)} /></label>
      {validation && <p className="feedback feedback-error" role="alert">{labels[validation]}</p>}
      <div className="flex flex-wrap gap-3"><button data-activity="save" type="submit" className="primary-button">{pending ? labels.working : labels.save}</button><button data-activity="cancel" type="button" className="control" onClick={onCancel}>{labels.cancel}</button></div>
    </fieldset>
  </form>;
}
