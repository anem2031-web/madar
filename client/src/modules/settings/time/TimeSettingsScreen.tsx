import { useEffect, useRef, useState } from 'react';
import type { CalendarKind, TimeCurrent } from '../../../../../shared/time-settings/contracts.ts';
import { RequestFailure } from '../../../components/feedback/RequestFailure.tsx';
import type { Language } from '../../../i18n/locale.ts';
import { timeFailure, timeSettingsMessages } from './locale.ts';
import type { TimeLabels } from './locale.ts';
import { draftTimes, editDraft, newDraft, previewFields } from './editor.ts';
import type { Draft } from './editor.ts';
import { Bounds, DualDate, duration, Period, Policy, SchedulePeriod, TimeBoundaries } from './TimeBoundaries.tsx';
import { useTimeSettings } from './useTimeSettings.ts';
import type { TimeActions } from './useTimeSettings.ts';

type TimePage = ReturnType<typeof useTimeSettings>;
type PanelProps = { state: TimePage; language: Language; disabled: boolean };

function Summary({ current, labels }: { current: TimeCurrent; labels: TimeLabels }) {
  return <div className={'mt-5 grid min-w-0 gap-3 text-sm leading-7' + (current.next ? ' md:grid-cols-2' : '')}>
    <section className="min-w-0 rounded-2xl border border-line bg-brand/5 p-4">
      <h3 className="mb-2 text-brand">{labels.currentTitle}</h3>
      {current.current ? <>
        <Policy policy={current.current} labels={labels} />
        {current.outsideWorkday && <p className="mt-2 text-muted" role="status">{labels.outsideWorkday}</p>}
        {current.window && <p className="mt-2 text-muted">{labels.workday} · <Bounds window={current.window} labels={labels} /></p>}
      </> : <p>{current.next ? labels.noCurrent : labels.empty}</p>}
    </section>
    {current.next && <section className="min-w-0 rounded-2xl border border-line bg-surface p-4">
      <h3 className="mb-2">{labels.nextTitle}</h3>
      <Policy policy={current.next} labels={labels} />
      <p className="mt-2 text-muted">{labels.date} · {labels[current.next.inputCalendar]} <bdi dir="ltr">{current.next.inputDate}</bdi></p>
    </section>}
  </div>;
}

function Calendar({ title, value, labels, onChange }: {
  title: string; value: CalendarKind; labels: TimeLabels; onChange: (kind: CalendarKind) => void;
}) {
  return <label className="field">{title}
    <select value={value} onChange={event => onChange(event.target.value as CalendarKind)}>
      <option value="hijri">{labels.hijri}</option><option value="gregorian">{labels.gregorian}</option>
    </select>
  </label>;
}

function HijriDate({ value, labels, onChange }: { value: string; labels: TimeLabels; onChange: (value: string) => void }) {
  const [year = '', month = '', day = ''] = value.split('-');
  function options(count: number) {
    return Array.from({ length: count }, (_, i) => String(i + 1).padStart(2, '0')).map(n => <option value={n} key={n}>{n}</option>);
  }
  return <fieldset className="min-w-0">
    <legend className="field mb-1">{labels.date}</legend>
    <div className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-[1.2fr_1fr_1fr]">
      <label className="field"><span className="field-hint">{labels.year}</span>
        <input required type="text" dir="ltr" inputMode="numeric" minLength={4} maxLength={4} pattern="[0-9]{4}"
          value={year} onChange={event => {
            const digits = event.target.value.replace(/[٠-٩۰-۹]/g, d => String(d.charCodeAt(0) & 15)).replace(/[^0-9]/g, '');
            onChange([digits, month, day].join('-'));
          }} />
      </label>
      <label className="field"><span className="field-hint">{labels.month}</span>
        <select value={month} required onChange={event => onChange([year, event.target.value, day].join('-'))}>
          <option value="">—</option>{options(12)}
        </select>
      </label>
      <label className="field"><span className="field-hint">{labels.day}</span>
        <select value={day} required onChange={event => onChange([year, month, event.target.value].join('-'))}>
          <option value="">—</option>{options(30)}
        </select>
      </label>
    </div>
  </fieldset>;
}

function Editor({ state, current, language, disabled }: PanelProps & { current: TimeCurrent }) {
  const labels = timeSettingsMessages[language];
  const [edited, setDraft] = useState<Draft | null>(null);
  const draft = edited ?? newDraft(current.current);
  const times = draftTimes(draft);
  const firstField = useRef<HTMLFieldSetElement>(null);
  const fields = previewFields(draft);
  function change(patch: Partial<Draft>) {
    state.edit();
    setDraft(value => editDraft(value ?? newDraft(current.current), patch));
  }
  function restart(cancel: boolean) {
    state.edit();
    if (cancel) setDraft(null);
    firstField.current?.querySelector('select')?.focus();
  }
  useEffect(() => {
    if (state.review) document.getElementById('impact-heading')?.focus();
  }, [state.review]);

  return <div className="mt-5 min-w-0 rounded-2xl border border-line p-4 sm:p-5">
    <h3 className="mb-4">{labels.newVersion}</h3>
    <form autoComplete="off" noValidate onSubmit={event => { event.preventDefault(); if (fields && !disabled && !state.review) void state.preview(fields); }}>
      <fieldset disabled={disabled} className="grid min-w-0 gap-4 md:grid-cols-2" ref={firstField}>
        <Calendar title={labels.calendar} value={draft.calendarKind} labels={labels} onChange={calendarKind => change({ calendarKind })} />
        <div className="min-w-0">
          <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,9rem),1fr))] gap-3">
            <label className="field">{labels.start}
              <input required type="time" dir="ltr" step="60" value={draft.time} aria-describedby="workday-duration"
                onChange={event => change({ time: event.target.value })} />
            </label>
            <label className="field">{labels.end}
              <input required type="time" dir="ltr" step="60" value={draft.endTime} aria-describedby="workday-duration"
                onChange={event => change({ endTime: event.target.value })} />
            </label>
          </div>
          <p className="field-hint mt-2" id="workday-duration" aria-live="polite">
            {times && <>{times.nextDay ? labels.nextDay : labels.sameDay} · {labels.length} {duration(times.minutes, language)}</>}
          </p>
          {times && times.minutes < 1440 && <p className="field-hint mt-1">{labels.gap}</p>}
        </div>
        <Calendar title={labels.entryCalendar} value={draft.inputCalendar} labels={labels} onChange={inputCalendar => change({ inputCalendar })} />
        {draft.inputCalendar === 'gregorian' ? <label className="field">{labels.date}
          <input required type="date" dir="ltr" value={draft.inputDate} min={current.minEffectiveDate} max={current.maxEffectiveDate}
            onChange={event => change({ inputDate: event.target.value })} />
        </label> : <HijriDate value={draft.inputDate} labels={labels} onChange={inputDate => change({ inputDate })} />}
        <p className="field-hint md:col-span-2">{labels.range} · <Period from={current.minEffectiveDate} to={current.maxEffectiveDate} labels={labels} /></p>
        {draft.calendarKind === 'gregorian' && <div className="grid min-w-0 gap-3 rounded-xl bg-surface p-3 text-sm leading-7 md:col-span-2">
          <label className="field">{labels.basis}
            <input dir="auto" type="text" maxLength={160} value={draft.basisRef} onChange={event => change({ basisRef: event.target.value })} />
          </label>
          <label className="flex items-start gap-3">
            <input type="checkbox" className="mt-1 size-5 shrink-0 accent-brand" disabled={!draft.basisRef.trim()} checked={draft.basisVerified}
              onChange={event => change({ basisVerified: event.target.checked })} />
            {labels.verify}
          </label>
          {!draft.basisVerified && !state.review && <p className="field-hint">{labels.awaitingBasis}</p>}
        </div>}
      </fieldset>
      {!state.review && <div className="mt-5 flex flex-wrap gap-3">
        <button data-activity="preview" className="primary-button" type="submit" disabled={disabled || !fields}>
          {state.pending === 'preview' ? labels.previewing : labels.preview}
        </button>
        <button data-activity="cancel" className="control" type="button" disabled={disabled} onClick={() => restart(true)}>{labels.cancel}</button>
      </div>}
    </form>
    {state.review && <TimeBoundaries review={state.review} language={language} disabled={disabled} saving={state.pending === 'save'}
      onEdit={() => restart(false)} onCancel={() => restart(true)} onConfirm={state.confirm} />}
  </div>;
}

function History({ state, language, disabled }: PanelProps) {
  const { history, detail } = state;
  if (!history?.versions.length) return null;
  const labels = timeSettingsMessages[language];
  const formatter = new Intl.DateTimeFormat(language, {
    calendar: 'gregory', timeZone: 'Asia/Riyadh', dateStyle: 'medium', timeStyle: 'short', hourCycle: 'h23',
  });
  return <section aria-labelledby="time-history" className="mt-7 min-w-0">
    <h3 id="time-history">{labels.history}</h3>
    <ol className="mt-3 divide-y divide-line rounded-2xl border border-line text-sm leading-7">
      {history.versions.map(version => {
        const selected = detail?.version.revision === version.revision;
        return <li key={version.id} className="p-4">
          <div className="grid items-center gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
            <div>
              <p>{labels.version} <bdi dir="ltr">{version.revision}</bdi> · <span className={'status-badge ' + (version.status === 'current' ? 'status-active' : 'status-disabled')}>{labels[version.status]}</span></p>
              <p>{labels.date} · <bdi dir="ltr">{version.effectiveDate}</bdi> {labels.gregorian}</p>
              <p><SchedulePeriod policy={version} labels={labels} /></p>
            </div>
            <div className="min-w-0 [overflow-wrap:anywhere]">
              <p>{labels.by} · <bdi>{version.createdByName}</bdi></p>
              <p className="text-muted">{labels.when} · <bdi>{formatter.format(new Date(version.createdAt))}</bdi></p>
            </div>
            <button data-activity={selected?"collapse":"expand"} type="button" className="control justify-self-start" onClick={() => state.inspect(version.revision)} aria-expanded={selected}
              aria-label={(selected ? labels.collapse : labels.inspect) + ' · ' + labels.version + ' ' + version.revision} disabled={disabled}>
              {selected ? labels.collapse : labels.inspect}
            </button>
          </div>
          {selected && <div role="status" className="mt-3 grid min-w-0 gap-2 rounded-xl bg-surface p-3">
            <DualDate dates={detail} labels={labels} />
            <p>{labels.workday} · <Bounds window={detail.window} labels={labels} /></p>
            <p><Policy policy={detail.version} labels={labels} /></p>
          </div>}
        </li>;
      })}
    </ol>
    {(state.hasNewer || !!history.nextCursor) && <nav aria-label={labels.history} className="mt-4 flex flex-wrap justify-between gap-3">
      <button data-activity="previous" type="button" className="control" disabled={disabled || !state.hasNewer} onClick={() => state.page(false)}>{labels.newer}</button>
      <button data-activity="next" type="button" className="control" disabled={disabled || !history.nextCursor} onClick={() => state.page(true)}>{labels.older}</button>
    </nav>}
  </section>;
}

export function TimeSettingsScreen(props: TimeActions & { language: Language; verificationPending: boolean }) {
  const { language } = props;
  const labels = timeSettingsMessages[language], state = useTimeSettings(props);
  const disabled = props.verificationPending || !!state.pending || !props.attemptScope;
  const feedback = useRef<HTMLDivElement>(null);
  useEffect(() => { if (state.notice || state.error) feedback.current?.focus(); }, [state.notice, state.error]);
  return <section className="w-full min-w-0" aria-labelledby="time-heading">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><h2 className="card-title" id="time-heading">{labels.title}</h2><p className="card-description">{labels.scope}</p></div>
      <button data-activity="refresh" type="button" className="control" disabled={disabled} onClick={() => void state.refresh()}>{labels.refresh}</button>
    </div>
    <div tabIndex={-1} ref={feedback}>
      {state.notice && <p className="feedback feedback-success" role="status">{labels[state.notice]}</p>}
      {state.error && <RequestFailure language={language} code={state.error} requestId={state.errorRequestId} message={timeFailure(state.error, labels)} />}
      {state.retry && <div className="mt-4 grid justify-items-start gap-3 text-sm leading-7">
        {state.error !== 'TIME_SETTINGS_UNCERTAIN' && <p role="status">{labels.TIME_SETTINGS_UNCERTAIN}</p>}
        <p>{labels[state.retry.inputCalendar]} <bdi dir="ltr">{state.retry.inputDate}</bdi> · <Policy labels={labels} policy={state.retry} /></p>
        <button data-activity="retry" className="primary-button" type="button" disabled={disabled} onClick={state.repeat}>{labels.retry}</button>
      </div>}
    </div>
    {['refresh', 'detail', 'history'].includes(state.pending ?? '') && <p className="mt-4 text-muted" role="status">{labels.loading}</p>}
    {state.current && <Summary current={state.current} labels={labels} />}
    {state.current && !state.retry && <Editor key={state.reset} current={state.current} state={state} language={language} disabled={disabled} />}
    <History state={state} language={language} disabled={disabled} />
  </section>;
}
