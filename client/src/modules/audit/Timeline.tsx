import type { Language } from '../../i18n/locale.ts';
import { controls, slowMs, type Control } from '../../../../shared/audit/activity.ts';
import type { AuditEventSummary } from '../../../../shared/audit/contracts.ts';
import { registeredPages, type PageId } from '../../../../shared/permissions/pages.ts';
import { actionKeys, actionLabel, auditMessages, moduleLabel, reasonLabel, roleLabel } from './locale.ts';
import { formatAuditTime, type AuditFilterDraft } from './filters.ts';

type Names = [string, string];
const pages: Record<PageId, Names> = {
  workspace:['مساحة العمل','Workspace'], employees:['الموظفون','Employees'], users:['إدارة المستخدمين','Manage users'],
  permissions:['تخصيص الصلاحيات','Permissions'], organization:['الفروع والأقسام','Branches and departments'],
  numbering:['سلاسل الترقيم','Numbering'], audit:['سجل التدقيق','Audit log'], 'leave-center':['مركز الإجازات','Leave center'],
  'annual-policy':['سياسة السنوية','Annual policy'], 'time-settings':['اليوم الوظيفي','Workday'],
  payroll:['مسيرات الرواتب','Payroll'],
  'leave-routing':['توجيه الإجازات','Leave routing'], holidays:['العطلات','Holidays'],
};
const buttons: Record<Control, Names> = {
  language:['اللغة','Language'], menu:['القائمة','Menu'], submenu:['قائمة فرعية','Submenu'], close:['إغلاق','Close'],
  logout:['تسجيل الخروج','Sign out'], tab:['تبويب','Tab'], link:['رابط','Link'], retry:['إعادة المحاولة','Retry'],
  back:['عودة','Back'], next:['التالي','Next'], previous:['السابق','Previous'], save:['حفظ','Save'], cancel:['إلغاء','Cancel'],
  apply:['تطبيق','Apply'], resetFilters:['مسح التصفية','Clear filters'], refresh:['تحديث','Refresh'], details:['عرض التفاصيل','View details'],
  edit:['تعديل','Edit'], confirmDelete:['تأكيد الحذف','Confirm deletion'], discard:['تجاهل','Discard'],
  add:['إضافة','Add'], select:['اختيار','Select'], search:['بحث','Search'], preview:['معاينة','Preview'], drafts:['المسودات','Drafts'],
  saveDraft:['حفظ مسودة','Save draft'], resumeDraft:['استكمال مسودة','Resume draft'], deleteDraft:['حذف مسودة','Delete draft'],
  remove:['إزالة','Remove'], activate:['تفعيل','Activate'], changeRole:['تغيير الدور','Change role'], disable:['تعطيل','Disable'],
  annualBalance:['كشف رصيد السنوية','Annual balance'],
  annualPreview:['معاينة الإجازة السنوية','Annual leave preview'],
  annual_requests:['طلبات السنوية','Annual requests'],
  file_upload:['رفع مرفق إجازة','Upload leave attachment'],file_view:['استعراض مرفق إجازة','View leave attachment'],file_download:['تنزيل مرفق إجازة','Download leave attachment'],
  annual_submit:['تقديم طلب سنوية','Submit annual leave'],
  annual_approve:['اعتماد السنوية','Approve annual leave'],
  annual_reject:['رفض السنوية','Reject annual leave'],
  annual_return:['إعادة للاستكمال','Return for completion'],
  annual_resubmit:['استكمال الطلب','Resubmit request'],
  annual_withdraw:['سحب الطلب','Withdraw request'],
  agreement:['تسجيل الاستحقاق المتفق عليه','Annual entitlement agreement'],
  consent:['إعداد توثيق التخفيض','Reduction evidence setting'],
  annualPolicy:['سياسة السنوية','Annual policy'], leaveRouting:['توجيه الإجازات','Leave routing'],
  resetPassword:['إعادة تعيين كلمة المرور','Reset password'], linkEmployee:['ربط الموظف','Link employee'],
  addBranch:['إضافة فرع','Add branch'], renameBranch:['تعديل اسم الفرع','Rename branch'],
  addDepartment:['إضافة قسم','Add department'], renameDepartment:['تعديل اسم القسم','Rename department'],
  lastWeek:['آخر سبعة أيام','Last seven days'], more:['المزيد','More'], signIn:['دخول','Sign in'], changePassword:['تغيير كلمة المرور','Change password'],
  timeline:['عرض السجل','Timeline view'], session:['تصفية الجلسة','Filter session'], filter:['تصفية','Filter'],
  expand:['توسيع','Expand'], collapse:['طي','Collapse'],
  changeStatus:['تغيير الحالة','Change status'], rest:['أيام الراحة','Rest days'], opening:['الرصيد الافتتاحي','Opening balance'], service:['فترات الخدمة','Service periods'],
};

export function ActivityFilters({ draft, change, language }: {
  draft: AuditFilterDraft; change: (draft: AuditFilterDraft) => void; language: Language;
}) {
  const t = auditMessages[language], i = language === 'ar' ? 0 : 1;
  return <>
    <label className="field"><span>{t.activityUser}</span>
      <input maxLength={64} autoComplete="off" value={draft.username ?? ''} onChange={e => change({...draft,username:e.target.value})} /></label>
    <label className="field"><span>{t.activityPage}</span>
      <select id="audit-page" value={draft.page ?? ''} onChange={e => change({...draft,page:registeredPages.find(p=>p.id===e.target.value)?.id})}>
        <option value="">{t.all}</option>{registeredPages.map(p=><option key={p.id} value={p.id}>{pages[p.id][i]}</option>)}</select></label>
    <label className="field"><span>{t.action}</span>
      <select id="audit-action" value={draft.action ?? ''} onChange={e => change({...draft,action:e.target.value})}>
        <option value="">{t.all}</option>{Object.keys(actionKeys).map(k=><option key={k} value={k}>{actionLabel(k,t)}</option>)}</select></label>
    <label className="field"><span>{t.activityControl}</span>
      <select id="audit-control" value={draft.control ?? ''} onChange={e => change({...draft,control:controls.find(k=>k===e.target.value)})}>
        <option value="">{t.all}</option>{controls.map(k=><option key={k} value={k}>{buttons[k][i]}</option>)}</select></label>
    <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!draft.slow}
      onChange={e=>change({...draft,slow:e.target.checked || undefined})} />{t.durationFilter}</label>
  </>;
}

export function TraceInfo({ event, language }: { event: AuditEventSummary; language: Language }) {
  const t = auditMessages[language], i = language === 'ar' ? 0 : 1;
  const a = event.trace;
  if (!a) return null;
  const device = a.device === 'Desktop' ? t.desktopDevice : a.device === 'Other' ? t.otherDevice : a.device;
  return <div className="mt-2 flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 text-xs leading-6 text-muted">
    {a.page && <span>{pages[a.page][i]}</span>}
    {a.control && <strong className="text-brand">{t.activityControl} · {buttons[a.control][i]}</strong>}
    {a.durationMs !== undefined && <strong className={a.durationMs >= slowMs ? 'text-danger' : ''}>{a.durationMs.toLocaleString(language)} {t.ms}</strong>}
    {device && <span>{device} · {a.browser === 'Other' ? t.otherDevice : a.browser}</span>}
    {a.ip && <span>{t.connection} <bdi dir="ltr">{a.ip}</bdi></span>}
    {a.reference && <span className="break-all">{t.relatedRequest} <bdi dir="ltr">{a.reference}</bdi></span>}
    {a.session && <span className="break-all">{t.sessionKey} <bdi dir="ltr">{a.session}</bdi></span>}
  </div>;
}

export function Timeline({ events, language, disabled, select, open }: {
  events: AuditEventSummary[]; language: Language; disabled: boolean; select: (key: string) => void; open: (id: string) => void;
}) {
  const t = auditMessages[language];
  return <ol aria-label={t.timeline} className="mt-5 grid min-w-0 gap-3">
    {events.map(event => {
      const observation = event.module === 'activity';
      return <li key={event.eventId} className="min-w-0 rounded-xl border border-line p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
          <time dateTime={event.occurredAt}>{formatAuditTime(event.occurredAt,language,t.notRecorded)} · <bdi>{event.occurredAt.slice(20,23)} {t.ms}</bdi></time>
          <span>{observation ? t.observed : t.confirmed}</span>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm leading-7">
          <strong>{actionLabel(event.action,t)}</strong><span>{moduleLabel(event.module,t)}</span>
          <bdi className="break-all">{event.username ?? event.actorUserId ?? t.notRecorded}</bdi>
          <span>{roleLabel(event.actorRoleCode,t)}</span>
          {!observation && <strong className={event.result === 'success' ? 'text-brand' : 'text-danger'}>{t[event.result]}</strong>}
          {event.reasonCode && <span>{reasonLabel(event.reasonCode,t)}</span>}
        </div>
        <TraceInfo event={event} language={language} />
        <div className="mt-3 flex flex-wrap gap-2">
          <button data-activity="details" className="control" disabled={disabled} onClick={()=>open(event.eventId)}>{t.viewDetails}</button>
          {event.trace?.session && <button data-activity="session" className="control" disabled={disabled} onClick={()=>select(event.trace!.session!)}>{t.activitySession}</button>}
        </div>
      </li>;
    })}
  </ol>;
}
