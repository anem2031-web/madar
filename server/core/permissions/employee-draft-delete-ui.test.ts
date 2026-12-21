import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test, vi } from 'vitest';
import type { EmployeeDraftSummary } from '../../../shared/employees/drafts.ts';
import { EmployeeDraftDeleteConfirmation, EmployeeDraftRows } from '../../../client/src/modules/employees/EmployeeDraftList.tsx';
import { employeeMessages } from '../../../client/src/modules/employees/locale.ts';

const createDraft: EmployeeDraftSummary = { id: '00000000-0000-4000-8000-000000000001', employeeId: null,
  baseEmployeeVersion: null, step: 2, version: 3, updatedAt: '2026-12-02T08:00:00.000Z' };
const editDraft: EmployeeDraftSummary = { ...createDraft, id: '00000000-0000-4000-8000-000000000002',
  employeeId: '00000000-0000-4000-8000-000000000003', baseEmployeeVersion: 1, step: 0 };

test('deletion confirmation explains the permanent effect in both languages and identifies the selected draft accessibly', () => {
  for (const language of ['ar', 'en'] as const) {
    for (const draft of [createDraft, editDraft]) {
      const labels = employeeMessages[language], confirm = vi.fn(), cancel = vi.fn();
      const html = renderToStaticMarkup(createElement(EmployeeDraftDeleteConfirmation, { labels, draft, onConfirm: confirm, onCancel: cancel }));
      const title = /aria-labelledby="([^"]+)"/.exec(html)?.[1], description = /aria-describedby="([^"]+)"/.exec(html)?.[1];
      expect(html).toContain('<dialog'); expect(html).toContain('aria-modal="true"');
      expect(html).toContain(`id="${title}"`); expect(html).toContain(`id="${description}"`);
      expect(html).toContain(labels.draftDeleteConfirm); expect(html).toContain(labels.draftDeletePermanently);
      expect(html).toContain(draft.employeeId ? labels.edit : labels.add); expect(html).toContain(`<bdi>${draft.id}</bdi>`);
      expect(html).toContain(`${draft.step + 1}/3`); expect(html).not.toContain('name="');
      expect(html.indexOf(`>${labels.cancel}</button>`)).toBeLessThan(html.indexOf(`>${labels.draftDeletePermanently}</button>`));
      expect(html.match(/<button data-activity="(?:cancel|confirmDelete)" type="button"/g)).toHaveLength(2);
      expect(confirm).not.toHaveBeenCalled(); expect(cancel).not.toHaveBeenCalled();
    }
  }
});

test('draft actions follow the current permission of each draft kind and never expose an unconditional deletion', () => {
  for (const language of ['ar', 'en'] as const) {
    const props = { labels: employeeMessages[language], rows: [createDraft, editDraft], disabled: false,
      onOpen: vi.fn(), onDelete: vi.fn() };
    for (const canCreate of [false, true]) {
      for (const canUpdate of [false, true]) {
        const html = renderToStaticMarkup(createElement(EmployeeDraftRows, { ...props, canCreate, canUpdate }));
        const buttons = html.match(/<button\b[^>]*>/g) ?? [];
        expect(buttons).toHaveLength(4);
        expect(buttons.map(button => button.includes('disabled=""'))).toEqual([!canCreate, !canCreate, !canUpdate, !canUpdate]);
        expect(html.match(new RegExp(`>${props.labels.deleteDraft}</button>`, 'g'))).toHaveLength(2);
        expect(props.onDelete).not.toHaveBeenCalled(); expect(props.onOpen).not.toHaveBeenCalled();
      }
    }
  }
});

test('pending or uncertain deletion disables every resume and delete action for every draft', () => {
  const html = renderToStaticMarkup(createElement(EmployeeDraftRows, { labels: employeeMessages.en,
    rows: [createDraft, editDraft], disabled: true, canCreate: true, canUpdate: true, onOpen: vi.fn(), onDelete: vi.fn() }));
  const buttons = html.match(/<button\b[^>]*>/g) ?? [];
  expect(buttons).toHaveLength(4); expect(buttons.every(button => button.includes('disabled=""'))).toBe(true);
  expect(html).not.toContain('PRIVATE-');
});
