import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { isIP } from 'node:net';
import { isPageId, durationLimit, type Trace } from '../../../shared/audit/activity.ts';
import type { Request, RequestHandler, Response } from 'express';

const requestIds = new WeakMap<Request, string>();
const activeRequest = new AsyncLocalStorage<{ requestId: string; started: number; trace: Trace }>();

export function bindActivitySession(key: string) {
  const context = activeRequest.getStore();
  if (context) context.trace.session = key;
}

export function requestTrace(id: string): Trace | undefined {
  const context = activeRequest.getStore();
  if (!context || context.requestId !== id) return undefined;
  return { ...context.trace, durationMs: Math.min(durationLimit, Math.round(performance.now() - context.started)) };
}

export function requestIdFor(request: Request, response?: Response): string {
  let requestId = requestIds.get(request);
  if (!requestId) { requestId = randomUUID(); requestIds.set(request, requestId); }
  if (response && !response.headersSent) response.setHeader('X-Request-ID', requestId);
  return requestId;
}
export function currentRequestId(): string | undefined { return activeRequest.getStore()?.requestId; }
export const requestContextMiddleware: RequestHandler = (request, response, next) => {
  const requestId = requestIdFor(request, response);
  const ua = (request.get('user-agent') ?? '').slice(0, 512);
  const ip = request.socket.remoteAddress;
  const page = request.get('x-madar-page');
  const trace: Trace = {
    ...(isPageId(page) ? { page } : {}),
    ...(ip && isIP(ip) ? { ip } : {}),
    browser: /Edg/i.test(ua) ? 'Edge' : /Firefox|FxiOS/i.test(ua) ? 'Firefox' : /Chrome|CriOS/i.test(ua) ? 'Chrome' : /Safari/i.test(ua) ? 'Safari' : 'Other',
    device: /Android/i.test(ua) ? 'Android' : /iPad|iPhone|iPod/i.test(ua) ? 'iOS' : /Windows|Macintosh|Linux/i.test(ua) ? 'Desktop' : 'Other',
  };
  activeRequest.run({ requestId, started: performance.now(), trace }, next);
};
