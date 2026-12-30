import { batchLimit, durationLimit, isControl, maxAge, slowMs, type ClientSignal } from '../../../shared/audit/activity.ts';
import { getPage, type PageId } from '../../../shared/permissions/pages.ts';

type Signal = Omit<ClientSignal, 'ageMs'>;
type Sender = (items: ClientSignal[]) => Promise<unknown>;
let queue: { signal: Signal; at: number }[] = [];
let timer: number | undefined;
let session: string | undefined;
let send: Sender | undefined;
let page: PageId | undefined;
let start = 0;
let firstRead = false;
let generation = 0;

// A batch belongs to one authenticated CSRF context. Never persist it or retry
// after losing the session. No input values, page URLs, labels or DOM text.
export function activitySession(token?: string, sender?: Sender) {
  if (session !== token) {
    window.clearTimeout(timer);
    timer = undefined;
    queue = [];
    page = undefined;
    generation++;
  }
  session = token;
  send = token ? sender : undefined;
}

function flush() {
  window.clearTimeout(timer);
  timer = undefined;
  const now = performance.now();
  const entries = queue.splice(0, batchLimit)
    .map(({ signal, at }) => ({ ...signal, ageMs: Math.round(now - at) }))
    .filter(item => item.ageMs <= maxAge);
  if (entries.length && send) void send(entries).catch(() => { /* Never interrupt or replay the user's operation. */ });
}
function record(signal: Signal) {
  if (!session || !send) return;
  queue.push({ signal, at: performance.now() });
  if (queue.length >= batchLimit) flush();
  else timer ??= window.setTimeout(flush, 1200);
}
export function activityPage(path: string, decision: string) {
  if (!session) return;
  const current = getPage(path);
  if (!current || !['render','workspace','redirect','no-access'].includes(decision)) return;
  const blocked = decision === 'redirect' || decision === 'no-access';
  if (current.id === page && !blocked) return;
  generation++;
  page = blocked ? undefined : current.id;
  firstRead = !blocked;
  start = performance.now();
  record({ kind: blocked ? 'blocked' : 'open', page: current.id });
}

export function observeControls() {
  function click(event: MouseEvent) {
    if (!page || !(event.target instanceof Element)) return;
    const target = event.target.closest('button,a,[role="button"],summary[data-activity],input[type=file][data-activity]');
    if (!target || target.matches(':disabled,[aria-disabled="true"]')) return;
    const code = target.getAttribute('data-activity') ?? (target.matches('a') ? 'link' : undefined);
    if (!isControl(code)) return;
    record({ kind: code === 'search' ? 'search' : code === 'apply' || code === 'resetFilters' ? 'filter' : 'click', page, control: code });
    if (code === 'logout') flush();
  }
  function filter(event: Event) {
    if (page && event.target instanceof HTMLSelectElement && event.target.matches('[id*="filter"],[id^="audit-"]')) {
      record({ kind: 'filter', control: 'filter', page });
    }
  }
  function hide() { if (document.hidden) flush(); }
  document.addEventListener('click', click, true);
  document.addEventListener('change', filter, true);
  document.addEventListener('visibilitychange', hide);
  window.addEventListener('pagehide', flush);
  return () => {
    document.removeEventListener('click', click, true);
    document.removeEventListener('change', filter, true);
    document.removeEventListener('visibilitychange', hide);
    window.removeEventListener('pagehide', flush);
  };
}

export function observeRequest(url: RequestInfo | URL) {
  const path = new URL(url instanceof Request ? url.url : url, location.origin).pathname;
  if (!page || !session || path.endsWith('/audit.track') || path.includes('/auth.')) return;
  const id = generation, target = page, began = performance.now();
  return (response?: Response) => {
    if (id !== generation || !session) return;
    const now = performance.now(), ok = response?.ok;
    const ready = firstRead && ok;
    if (ready) firstRead = false;
    const durationMs = Math.min(durationLimit, Math.round(now - (ready ? start : began)));
    const reference = response?.headers.get('x-request-id');
    if (ready || !ok || durationMs >= slowMs) record({
      kind: ready ? 'ready' : ok ? 'slow' : 'error', page: target, durationMs,
      ...(reference && /^[a-f0-9-]{36}$/i.test(reference) ? { reference } : {}),
    });
  };
}
