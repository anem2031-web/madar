import { observeRequest } from './activity.ts';
import { getPage } from '../../../shared/permissions/pages.ts';
import { createTRPCClient, httpLink } from '@trpc/client';
import type { AppRouter } from '../../../server/trpc/router.ts';

let csrfToken: string | undefined;

export function setCsrfToken(token?: string) {
  csrfToken = token;
}

export const trpc = createTRPCClient<AppRouter>({
  links: [httpLink({
    url: '/api/trpc',
    headers() {
      const page = getPage(location.pathname);
      return { ...(csrfToken ? { 'x-madar-csrf': csrfToken } : {}), ...(page ? { 'x-madar-page': page.id } : {}) };
    },
    async fetch(url, options) {
      const done = observeRequest(url);
      try {
        const response = await fetch(url, { ...options, credentials: 'same-origin', cache: 'no-store',
          keepalive: String(url).split('?')[0].endsWith('/audit.track') });
        done?.(response);
        return response;
      } catch (error) {
        if (!options?.signal?.aborted) done?.();
        throw error;
      }
    },
  })],
});
