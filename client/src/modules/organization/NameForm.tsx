import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import type { OrganizationLabels } from './locale.ts';

export function NameForm({ title, fieldLabel, fieldLabelEn, initialName = '', initialNameEn = '', branchName, labels, disabled, pending, onSave, onCancel }: {
  title: string; fieldLabel: string; fieldLabelEn: string; initialName?: string; initialNameEn?: string | null; branchName?: string; labels: OrganizationLabels;
  disabled: boolean; pending: boolean; onSave: (name: string, nameEn: string) => Promise<boolean>; onCancel: () => void;
}) {
  const [name, setName] = useState(initialName);
  const [nameEn, setNameEn] = useState(initialNameEn ?? '');
  const [invalid, setInvalid] = useState<'name' | 'nameEn' | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, []);
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (disabled) return;
    const fields = new FormData(event.currentTarget);
    const value = fields.get('organization-name');
    const valueEn = fields.get('organization-name-en');
    const normalized = typeof value === 'string' ? value.trim() : '';
    const normalizedEn = typeof valueEn === 'string' ? valueEn.trim() : '';
    if (!normalized || Array.from(normalized).length > 150) { setInvalid('name'); return; }
    if (!normalizedEn || Array.from(normalizedEn).length > 150) { setInvalid('nameEn'); return; }
    setInvalid(null);
    if (await onSave(normalized, normalizedEn)) onCancel();
  };
  return (
    <form className="auth-form rounded-2xl border border-line bg-slate-50 p-4 sm:p-6" aria-label={title} onSubmit={submit} noValidate aria-busy={pending}>
      <h3 ref={heading} tabIndex={-1} className="text-lg font-bold outline-none">{title}</h3>
      {branchName && <p className="text-sm leading-7 text-muted">{labels.selectedBranch}: <bdi className="break-words">{branchName}</bdi></p>}
      <fieldset disabled={disabled} className="contents">
        <label className="field" htmlFor="organization-name"><span>{fieldLabel}</span><input id="organization-name" name="organization-name" dir="rtl" lang="ar" autoComplete="off" value={name} onChange={event => { setName(event.target.value); setInvalid(null); }} required aria-invalid={invalid === 'name' || undefined} aria-describedby={invalid === 'name' ? 'organization-name-hint organization-name-error' : 'organization-name-hint'} /></label>
        <label className="field" htmlFor="organization-name-en"><span>{fieldLabelEn}</span><input id="organization-name-en" name="organization-name-en" dir="ltr" lang="en" autoComplete="off" value={nameEn} onChange={event => { setNameEn(event.target.value); setInvalid(null); }} required aria-invalid={invalid === 'nameEn' || undefined} aria-describedby={invalid === 'nameEn' ? 'organization-name-hint organization-name-error' : 'organization-name-hint'} /></label>
        <p className="field-hint" id="organization-name-hint">{labels.nameHint}</p>
        {invalid && <p className="feedback feedback-error" id="organization-name-error" role="alert">{labels.invalidName}</p>}
        <div className="flex flex-wrap gap-3">
          <button data-activity="save" type="submit" className="primary-button">{pending ? labels.working : labels.save}</button>
          <button data-activity="cancel" type="button" className="control" onClick={onCancel}>{labels.cancel}</button>
        </div>
      </fieldset>
    </form>
  );
}
