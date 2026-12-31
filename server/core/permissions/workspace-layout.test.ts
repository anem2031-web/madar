import { configLabels } from '../../../client/src/modules/leave-configuration/locale.ts';
import { createElement } from 'react';
import type { ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test, vi } from 'vitest';
import { PublicLayout } from '../../../client/src/app/layouts/PublicLayout.tsx';
import { WorkspaceLayout } from '../../../client/src/app/layouts/WorkspaceLayout.tsx';
import { shellMessages } from '../../../client/src/app/layouts/locale.ts';
import { messages } from '../../../client/src/i18n/locale.ts';
import type { Language } from '../../../client/src/i18n/locale.ts';
import { organizationMessages } from '../../../client/src/modules/organization/locale.ts';
import { permissionMessages } from '../../../client/src/modules/permission-overrides/locale.ts';
import { userMessages } from '../../../client/src/modules/users/locale.ts';
import { numberingMessages } from '../../../client/src/modules/settings/numbering/locale.ts';
import { auditMessages } from '../../../client/src/modules/audit/locale.ts';
import { employeeMessages } from '../../../client/src/modules/employees/locale.ts';
import { leaveCenterMessages } from '../../../client/src/modules/leave-center/locale.ts';
import { timeSettingsMessages } from '../../../client/src/modules/settings/time/locale.ts';
import { initialRolePermissions } from '../../../shared/permissions/catalog.ts';
import { getAllowedLandingPages, registeredPages } from '../../../shared/permissions/pages.ts';
import type { ProtectedPageId } from '../../../shared/permissions/pages.ts';

const noop = () => {};
function pageLabels(language: Language) {
  return {
    payroll: language==='ar'?'مسيرات الرواتب':'Payroll',
    organization: organizationMessages[language].openOrganization,
    users: userMessages[language].openUsers,
    permissions: permissionMessages[language].openPermissions,
    numbering: numberingMessages[language].openNumbering,
    audit: auditMessages[language].openAudit,
    employees: employeeMessages[language].openEmployees,
    'leave-center': leaveCenterMessages[language].openLeaveCenter,
    'annual-policy': configLabels[language].annual,
    'leave-routing': configLabels[language].routing,
    holidays: configLabels[language].holidays,
    'time-settings': timeSettingsMessages[language].openSettings,
  } satisfies Record<ProtectedPageId, string>;
}

function renderWorkspace(overrides: Partial<ComponentProps<typeof WorkspaceLayout>> = {}) {
  const language = overrides.language ?? 'ar';
  return renderToStaticMarkup(createElement(WorkspaceLayout, {
    language, onLanguageChange: noop, pathname: '/', username: 'LAYOUT-QA', roleName: messages[language].assignedRole,
    permissions: initialRolePermissions.hr, pageLabels: pageLabels(language), blocked: false,
    onNavigate: noop, onLogout: noop,
    children: createElement('p', { 'data-testid': 'single-page-child' }, 'Draft child sentinel'),
    ...overrides,
  }));
}

function menus(html: string) {
  // Both surfaces keep permitted secondary links in a hidden section until its trigger opens it.
  // Inspect those links too: hidden navigation must never contain an unauthorized destination.
  return [...html.matchAll(/<(aside|dialog)\b([^>]*)>([\s\S]*?)<\/\1>/g)]
    .filter(match => /\bclass="(?:workspace-sidebar|shell-drawer)"/.test(match[2]))
    .map(match => [...match[3].matchAll(/<a\b([^>]*)>/g)]
      .filter(link => /\bclass="shell-(?:nav|section)-link"/.test(link[1])).map(link => ({
      path: /\bhref="([^"]+)"/.exec(link[1])?.[1],
      label: /\baria-label="([^"]+)"/.exec(link[1])?.[1],
      current: /\baria-current="page"/.test(link[1]),
      blocked: /\baria-disabled="true"/.test(link[1]),
      skippedByTab: /\btabindex="-1"/.test(link[1]),
      role: /\brole="([^"]+)"/.exec(link[1])?.[1],
    })),
  );
}

function expectLanguageControl(html: string, language: Language) {
  const destination = language === 'ar' ? 'en' : 'ar';
  const visibleName = destination === 'en' ? 'English' : 'العربية';
  const button = [...html.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)]
    .find(match => match[1].includes(`lang="${destination}"`));
  expect(button).toBeDefined();
  expect(button?.[2].replace(/<[^>]*>/g, '').trim()).toBe(visibleName);
  expect(button?.[1]).toContain(`title="${shellMessages[language].language}"`);
  expect(button?.[1]).not.toContain('aria-label=');
}

test.each(['ar','en'] as const)('desktop and drawer menus match all permission subsets in %s', (language) => {
  const pagePermissions = [...new Set(registeredPages.filter(page => page.kind === 'protected').flatMap(page => page.requiredPermissions))];
  const grantsBefore = JSON.stringify(initialRolePermissions);
  const rendered = new Set<string>();
    for (let mask = 0; mask < 2 ** pagePermissions.length; mask++) {
      const permissions = Object.freeze(pagePermissions.filter((_permission, index) => !!(mask & (1 << index))));
      const allowed = getAllowedLandingPages(permissions);
      // Exhaust permissions, rendering identical menus only once per language.
      const signature=allowed.map(p=>p.id).join(',');
      if(rendered.has(signature))continue;
      rendered.add(signature);
      const html = renderWorkspace({ language, permissions });
      const navigation = menus(html);
      expect(navigation).toHaveLength(2);
      const displayOrder = ['/organization', '/employees', '/leave-center', '/leave-center/annual', '/payroll', '/users', '/permissions', '/settings/numbering', '/audit', '/settings/time', '/settings/leave', '/settings/holidays'];
      const shown = [...allowed].sort((a, b) => displayOrder.indexOf(a.path) - displayOrder.indexOf(b.path));
      for (const links of navigation) {
        expect(links.map(link => link.path)).toEqual(['/', ...shown.map(page => page.path)]);
        expect(links.map(link => link.label)).toEqual([shellMessages[language].workspace, ...shown.map(page => pageLabels(language)[page.id])]);
      }
      expect(html).not.toMatch(/href="\/(leave|leaves|approvals)(?:["/])/);
    }
  expect(JSON.stringify(initialRolePermissions)).toBe(grantsBefore);
}, 15000);

test('HR, a restricted administrator label and independently granted access use actual permissions only', () => {
  for (const [permissions, roleName, expected] of [
    [initialRolePermissions.hr, 'HR', ['/', '/organization', '/employees', '/leave-center', '/leave-center/annual', '/settings/holidays']],
    [initialRolePermissions.system_admin, 'Administrator', ['/', '/organization', '/employees', '/leave-center', '/leave-center/annual', '/users', '/permissions', '/settings/numbering', '/audit', '/settings/time', '/settings/leave', '/settings/holidays']],
    [['settings.manage'], 'Settings manager', ['/', '/settings/numbering', '/settings/time']],
    [['employees.read'], 'Employee reader', ['/', '/employees']],
    [['audit.read'], messages.ar.adminRole, ['/', '/audit']],
    [['users.manage'], 'Unrecognized historical role', ['/', '/users']],
    [['employees.create', 'roles.manage', 'unknown.permission'], messages.ar.adminRole, ['/']],
  ] as const) {
    const html = renderWorkspace({ permissions, roleName });
    for (const links of menus(html)) expect(links.map(link => link.path)).toEqual(expected);
    expect(html).toContain(roleName);
  }
});

test('leave center tabs and settings tabs use only the granted destinations', () => {
  for (const language of ['ar', 'en'] as const) {
    const labels = pageLabels(language);
    const main = (path: string, permissions: readonly string[]) =>
      renderWorkspace({ language, pathname: path, permissions }).split('<main')[1].split('</main>')[0];
    const hr = main('/leave-center/annual', initialRolePermissions.hr);
    expect(hr).toContain(labels['leave-center']);
    expect(hr).not.toContain(labels['time-settings']);
    const admin = main('/settings/leave', initialRolePermissions.system_admin);
    expect(admin).toContain(labels['time-settings']);
    expect(admin).toContain(labels.holidays);
    expect(admin).toContain(labels['leave-routing']);
    expect(admin).not.toContain(labels['annual-policy']);
    expect(admin.match(/aria-pressed="true"/g)).toHaveLength(1);
    const restricted = main('/settings/holidays', ['leave.annual.read']);
    expect(restricted).not.toContain(labels['leave-routing']);
    expect(restricted).not.toContain(labels['time-settings']);
  }
});

test('each menu identifies the exact active destination, including the workspace root', () => {
  for (const page of registeredPages) {
    for (const links of menus(renderWorkspace({ permissions: [...initialRolePermissions.system_admin,...page.requiredPermissions], pathname: page.path }))) {
      expect(links.filter(link => link.current).map(link => link.path)).toEqual([page.path]);
    }
  }
});

test('background verification blocks route links and logout while preserving the mounted page slot', () => {
  const onNavigate = vi.fn(); const onLogout = vi.fn();
  const html = renderWorkspace({ blocked: true, onNavigate, onLogout });
  const navigation = menus(html);
  expect(navigation).toHaveLength(2);
  for (const links of navigation) {
    expect(links).toHaveLength(6);
    for (const link of links) {
      expect(link.blocked).toBe(true); expect(link.skippedByTab).toBe(true);
      expect(link.path).toBeUndefined(); expect(link.role).toBe('link');
    }
  }
  const blockedAnchors = [...html.matchAll(/<a\b([^>]*)>/g)].filter(link => link[1].includes('aria-disabled="true"'));
  expect(blockedAnchors.length).toBeGreaterThan(navigation.flat().length);
  for (const link of blockedAnchors) {
    expect(link[1]).not.toContain('href=');
    expect(link[1]).toContain('role="link"');
    expect(link[1]).toContain('tabindex="-1"');
  }
  const logout = [...html.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)].find(button => button[2].includes(messages.ar.logout));
  expect(logout?.[1]).toMatch(/\bdisabled=""/);
  expect(html.match(/<main\b/g)).toHaveLength(1);
  expect(html.match(/data-testid="single-page-child"/g)).toHaveLength(1);
  expect(html).toMatch(/<main\b[^>]*id="workspace-main"[^>]*>[\s\S]*Draft child sentinel[\s\S]*<\/main>/);
  expect(onNavigate).not.toHaveBeenCalled(); expect(onLogout).not.toHaveBeenCalled();
});

test('both shell languages provide accessible controls and safe identity isolation without duplicate page content', () => {
  expect(Object.keys(shellMessages.ar).sort()).toEqual(Object.keys(shellMessages.en).sort());
  for (const language of ['ar', 'en'] as const) {
    const labels = shellMessages[language];
    for (const label of Object.values(labels)) expect(label.trim().length).toBeGreaterThan(0);
    const html = renderWorkspace({ language, username: '<script>unsafe account</script>', pathname: '/organization', permissions: initialRolePermissions.system_admin });
    expect(html).toContain(`<div class="workspace-shell" dir="${language === 'ar' ? 'rtl' : 'ltr'}"`);
    for (const key of ['navigation', 'openMenu', 'closeMenu', 'closeSection'] as const) {
      expect(html).toContain(`aria-label="${labels[key]}"`);
    }
    expect(html).toContain(`href="#workspace-main"`);
    expect(html).toContain(labels.skipContent);
    expect(html).toMatch(/<dialog\b[^>]*aria-labelledby="workspace-menu-title"/);
    expect(html).toContain('<bdi dir="auto">&lt;script&gt;unsafe account&lt;/script&gt;</bdi>');
    expect(html).not.toContain('<script>');
    expect(html.match(/data-testid="single-page-child"/g)).toHaveLength(1);
    expectLanguageControl(html, language);
  }
});

test('the secondary administration group is present only when at least one registered child is allowed', () => {
  for (const language of ['ar', 'en'] as const) {
    const labels = shellMessages[language];
    for (const permissions of [[], initialRolePermissions.hr, ['roles.manage'], ['users.manage'], ['audit.read'], ['settings.manage']] as const) {
      const html = renderWorkspace({ language, permissions });
      const administrative = getAllowedLandingPages(permissions).filter(page => page.id !== 'organization' && page.id !== 'employees');
      const triggers = [...html.matchAll(/<button\b([^>]*)>/g)].filter(button => button[1].includes(`aria-label="${labels.systemAdministration}"`));
      expect(triggers).toHaveLength(administrative.length ? 2 : 0);
      if (administrative.length) {
        const controlledSections = triggers.map(button => /\baria-controls="([^"]+)"/.exec(button[1])?.[1]);
        expect(new Set(controlledSections).size).toBe(2);
        for (const id of controlledSections) {
          expect(id).toBeDefined();
          expect(html).toMatch(new RegExp(`<section\\b[^>]*id="${id}"[^>]*hidden=""`));
        }
        for (const trigger of triggers) expect(trigger[1]).toContain('aria-expanded="false"');
      } else {
        expect(html).not.toContain('class="shell-section-menu"');
        expect(html).not.toContain('aria-controls="workspace-desktop-administration"');
        expect(html).not.toContain('aria-controls="workspace-touch-administration"');
      }
    }
    const blocked = renderWorkspace({ language, permissions: initialRolePermissions.system_admin, blocked: true });
    const triggers = [...blocked.matchAll(/<button\b([^>]*)>/g)].filter(button => button[1].includes(`aria-label="${labels.systemAdministration}"`));
    expect(triggers).toHaveLength(2);
    for (const trigger of triggers) { expect(trigger[1]).toContain('disabled=""'); expect(trigger[1]).toContain('aria-expanded="false"'); }
    for (const links of menus(blocked)) for (const link of links) { expect(link.path).toBeUndefined(); expect(link.blocked).toBe(true); }
  }
});

test('public shells frame their content once without protected navigation or account identity', () => {
  for (const language of ['ar', 'en'] as const) {
    const html = renderToStaticMarkup(createElement(PublicLayout, { language, onLanguageChange: noop,
      children: createElement('p', { 'data-testid': 'public-state' }, 'Public state sentinel') }));
    expect(html).toContain(`<div class="public-shell" dir="${language === 'ar' ? 'rtl' : 'ltr'}"`);
    expect(html).toContain(messages[language].appName);
    expectLanguageControl(html, language);
    expect(html.match(/<main\b/g)).toHaveLength(1);
    expect(html.match(/data-testid="public-state"/g)).toHaveLength(1);
    expect(menus(html)).toEqual([]);
    expect(html).not.toContain('workspace-sidebar'); expect(html).not.toContain('<dialog');
    expect(html).not.toContain('shell-identity'); expect(html).not.toContain('LAYOUT-QA');
  }
});
