import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, test, vi } from 'vitest';
import { NameForm } from '../../../../client/src/modules/organization/NameForm.tsx';
import { OrganizationScreen } from '../../../../client/src/modules/organization/OrganizationScreen.tsx';
import { organizationMessages, organizationName } from '../../../../client/src/modules/organization/locale.ts';

const fixture = vi.hoisted(() => ({ state: {} as Record<string, unknown> }));
vi.mock('../../../../client/src/modules/organization/useOrganization.ts', () => ({ useOrganization: () => fixture.state }));
const branch = { id: 'branch', name: 'الفرع العربي', nameEn: 'English branch', version: 1 };
const legacy = { id: 'legacy', name: 'فرع قديم', nameEn: null, version: 1 };
const accessHandlers = { onSessionInvalid: vi.fn(), onReadForbidden: vi.fn(), onActionForbidden: vi.fn() };
const foregroundActions = { begin: () => true, end: () => {} };
beforeEach(() => {
  fixture.state = { branches: [branch, legacy], departments: [{ id: 'department', branchId: branch.id, name: 'القسم العربي', nameEn: 'English department', version: 1 }],
    selectedBranch: branch, loadingBranches: false, loadingDepartments: false, pending: false, error: null, notice: null, reviewRequired: false,
    branchPage: 1, departmentPage: 1, hasPreviousBranch: false, hasNextBranch: false, hasPreviousDepartment: false, hasNextDepartment: false,
    clearFeedback: vi.fn(), refresh: vi.fn(), selectBranch: vi.fn(), nextBranch: vi.fn(), previousBranch: vi.fn(), nextDepartment: vi.fn(), previousDepartment: vi.fn() };
});

test('name form collects two independent required names and preserves missing legacy English as an empty input', () => {
  for (const language of ['ar', 'en'] as const) {
    const labels = organizationMessages[language];
    const html = renderToStaticMarkup(createElement(NameForm, { title: labels.renameBranch, fieldLabel: labels.branchName,
      fieldLabelEn: labels.branchNameEn, initialName: legacy.name, initialNameEn: null,
      labels, disabled: false, pending: false, onSave: async () => true, onCancel: vi.fn() }));
    expect(html.match(/ required=""/g)).toHaveLength(2);
    expect(html).toMatch(/<input id="organization-name"[^>]*dir="rtl"[^>]*lang="ar"[^>]*name="organization-name"/);
    expect(html).toMatch(/<input id="organization-name-en"[^>]*dir="ltr"[^>]*lang="en"[^>]*name="organization-name-en"/);
    expect(html).toContain('value="فرع قديم"');
    expect(html).toContain('value=""');
    expect(html).toContain(labels.branchNameEn);
  }
});

test('reference display selects the requested language and falls back without inventing a translation', () => {
  expect(organizationName(branch, 'ar')).toBe(branch.name);
  expect(organizationName(branch, 'en')).toBe(branch.nameEn);
  expect(organizationName(legacy, 'en')).toBe(legacy.name);
  expect(organizationName({ name: 'قديم', nameEn: '  ' }, 'en')).toBe('قديم');
});

test('organization screen shows both saved names and marks incomplete legacy references', () => {
  const html = renderToStaticMarkup(createElement(OrganizationScreen, { language: 'en', canWrite: true,
    verificationPending: false, accessHandlers, foregroundActions }));
  expect(html).toContain('English branch'); expect(html).toContain('الفرع العربي');
  expect(html).toContain('English department'); expect(html).toContain('القسم العربي');
  expect(html).toContain(organizationMessages.en.translationMissing);
});

test('read-only organization access keeps bilingual references but exposes no write controls', () => {
  const html = renderToStaticMarkup(createElement(OrganizationScreen, { language: 'ar', canWrite: false,
    verificationPending: false, accessHandlers, foregroundActions }));
  expect(html).toContain('English branch'); expect(html).toContain('الفرع العربي');
  expect(html).not.toContain(organizationMessages.ar.addBranch);
  expect(html).not.toContain(organizationMessages.ar.renameDepartment);
});
