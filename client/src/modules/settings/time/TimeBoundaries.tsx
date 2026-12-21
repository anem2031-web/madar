import { useState } from 'react';
import type { TimeVersion, TimeWindow } from '../../../../../shared/time-settings/contracts.ts';
import type { Language } from '../../../i18n/locale.ts';
import type { TimeLabels } from './locale.ts';
import { timeSettingsMessages } from './locale.ts';
import type { Review } from './editor.ts';
import { clock } from './editor.ts';

export function Period({ from, to, labels }: { from: string; to: string; labels: TimeLabels }) {
  return <span><bdi dir="ltr">{from}</bdi> {labels.until} <bdi dir="ltr">{to}</bdi></span>;
}

type Schedule = Pick<TimeVersion, 'calendarKind' | 'startMinute' | 'endMinute'>;
export function SchedulePeriod({ policy, labels }: { policy: Schedule; labels: TimeLabels }) {
  const end = policy.endMinute ?? policy.startMinute;
  return <span>{labels[policy.calendarKind]} · <Period from={clock(policy.startMinute)} to={clock(end)} labels={labels} />{' '}
    ({end <= policy.startMinute ? labels.nextDay : labels.sameDay})</span>;
}

export function Policy({ policy, labels }: { policy: (Schedule & { basisRef: string | null }) | null; labels: TimeLabels }) {
  return policy ? <>
    <SchedulePeriod policy={policy} labels={labels} />
    {policy.basisRef && <span className="field-hint block [overflow-wrap:anywhere]">{labels.basis} · <bdi>{policy.basisRef}</bdi></span>}
  </> : <span className="text-muted">{labels.notCovered}</span>;
}

export function DualDate({ dates, labels }: { dates: { gregorian: string; hijri: string }; labels: TimeLabels }) {
  return <span className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
    <span>{labels.gregorian} <bdi dir="ltr">{dates.gregorian}</bdi></span>
    <span>{labels.hijri} <bdi dir="ltr">{dates.hijri}</bdi></span>
  </span>;
}

// Boundaries are local ISO strings returned by the server in the organization's time zone.
function stamp(value: string) { return value.slice(0, 16).replace('T', ' '); }
export function Bounds({ window, labels }: { window: TimeWindow | null; labels: TimeLabels }) {
  return window ? <Period from={stamp(window.start)} to={stamp(window.end)} labels={labels} />
    : <span className="text-muted">{labels.notCovered}</span>;
}

export function duration(minutes: number, language: Language) {
  const hours = Math.floor(minutes / 60), rest = minutes % 60;
  const parts = [];
  if (hours) parts.push(new Intl.NumberFormat(language, { style: 'unit', unit: 'hour', unitDisplay: 'long' }).format(hours));
  if (rest) parts.push(new Intl.NumberFormat(language, { style: 'unit', unit: 'minute', unitDisplay: 'long' }).format(rest));
  return new Intl.ListFormat(language).format(parts);
}

export function TimeBoundaries({ review, language, disabled, saving, onEdit, onCancel, onConfirm }: {
  review: Review; language: Language; disabled: boolean; saving: boolean;
  onEdit: () => void; onCancel: () => void; onConfirm: (confirmed: boolean) => void;
}) {
  const [confirmed, setConfirmed] = useState(false);
  const labels = timeSettingsMessages[language];
  const { preview, fields } = review;
  const { gregorian, before, nextBoundary, oldMonth, newMonth, days, supersedesId, blocked } = preview;
  const transition = days.find(day => day.date === gregorian);
  const previousStart = transition?.before?.start;
  const first = transition?.after;
  const rows = nextBoundary && !days.some(day => day.date === nextBoundary.date) ? [...days, nextBoundary] : days;
  const nextStart = rows.find(day => day.date === preview.next?.effectiveDate)?.after?.start;
  return <section className="mt-6 grid min-w-0 gap-4 border-t border-line pt-5 text-sm leading-7" aria-labelledby="impact-heading">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h3 id="impact-heading" tabIndex={-1}>{labels.preview} · {labels[preview.timing]}</h3>
      <DualDate dates={preview} labels={labels} />
    </div>
    {blocked === 'overlap' && <p role="alert" className="rounded-xl bg-amber-50 p-3 text-amber-950">{labels.overlap}</p>}
    <dl className="grid min-w-0 gap-4 rounded-xl border border-line bg-brand/5 p-4 sm:grid-cols-2">
      <div><dt className="field-hint">{labels.before}</dt><dd><Policy policy={before} labels={labels} /></dd></div>
      <div><dt className="field-hint">{labels.after}</dt><dd><Policy policy={fields} labels={labels} /></dd></div>
      {previousStart && first && previousStart !== first.start &&
        <div><dt className="field-hint">{labels.previousStart}</dt><dd><bdi dir="ltr">{stamp(previousStart)}</bdi></dd></div>}
      {first && <div><dt className="field-hint">{labels.starts}</dt><dd><bdi dir="ltr">{stamp(first.start)}</bdi></dd></div>}
      {nextStart && <div><dt className="field-hint">{labels.nextStart}</dt><dd><bdi dir="ltr">{stamp(nextStart)}</bdi></dd></div>}
      {oldMonth && <div><dt className="field-hint">{labels.previousMonth}</dt><dd><Period from={oldMonth.first} to={oldMonth.last} labels={labels} /></dd></div>}
      <div><dt className="field-hint">{labels.newMonth}</dt><dd><Period from={newMonth.first} to={newMonth.last} labels={labels} /></dd></div>
    </dl>
    <p className="text-muted" id="days-caption">{labels.daysCaption}</p>
    <div className="hidden overflow-x-auto rounded-xl border border-line lg:block">
      <table aria-labelledby="days-caption">
        <thead><tr>{[labels.workday, labels.before, labels.after, labels.duration].map(title => <th key={title} scope="col">{title}</th>)}</tr></thead>
        <tbody>{rows.map(day => <tr className={day.date === gregorian ? 'bg-brand/5' : ''} key={day.date}>
          <th scope="row"><bdi dir="ltr">{day.date}</bdi></th>
          <td><Bounds window={day.before} labels={labels} /></td><td><Bounds window={day.after} labels={labels} /></td>
          <td>{day.after ? duration(day.after.minutes, language) : labels.notCovered}</td>
        </tr>)}</tbody>
      </table>
    </div>
    <ol className="grid min-w-0 gap-3 lg:hidden">
      {rows.map(day => <li key={day.date} className={'rounded-xl border border-line p-3' + (day.date === gregorian ? ' bg-brand/5' : '')}>
        <p className="text-brand">{labels.workday} · <bdi dir="ltr">{day.date}</bdi></p>
        <dl className="mt-2 grid gap-2">
          <div><dt className="field-hint">{labels.before}</dt><dd><Bounds window={day.before} labels={labels} /></dd></div>
          <div><dt className="field-hint">{labels.after}</dt><dd><Bounds window={day.after} labels={labels} /></dd></div>
          <div><dt className="field-hint">{labels.duration}</dt><dd>{day.after ? duration(day.after.minutes, language) : labels.notCovered}</dd></div>
        </dl>
      </li>)}
    </ol>
    <p className="text-muted">{labels.noEffects}</p>
    {(blocked === 'basis' || blocked === 'unchanged') && <p role="status" className="rounded-xl bg-surface p-3">
      {blocked === 'basis' ? labels.awaitingBasis : labels.unchanged}
    </p>}
    {supersedesId && !blocked && <label className="flex items-start gap-3">
      <input type="checkbox" className="mt-1 size-5 shrink-0 accent-brand" disabled={disabled} checked={confirmed}
        onChange={event => setConfirmed(event.target.checked)} />
      {labels.replacement}
    </label>}
    <div className="flex flex-wrap gap-3">
      {!blocked && <button data-activity="save" className="primary-button" type="button" disabled={disabled || (!!supersedesId && !confirmed)}
        onClick={() => onConfirm(confirmed)}>{saving ? labels.saving : labels.save}</button>}
      <button data-activity="edit" className="control" type="button" disabled={disabled} onClick={onEdit}>{labels.change}</button>
      <button data-activity="cancel" className="control" type="button" disabled={disabled} onClick={onCancel}>{labels.cancel}</button>
    </div>
  </section>;
}
