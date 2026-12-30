import { randomUUID } from 'node:crypto';
import { expect, test } from 'vitest';
import { rights } from '../../../../shared/annual-leave/workflow.ts';
import { permissionCodes } from '../../../../shared/permissions/catalog.ts';
import { saveInput } from '../validation.ts';
import { OverridesFault } from '../errors.ts';

test('the override screen has one entry per permission, including shared workflow actions', () => {
  expect(rights.resubmit).toBe(rights.submit);
  expect(permissionCodes.filter(code => code === rights.submit)).toHaveLength(1);
  expect(new Set(permissionCodes).size).toBe(permissionCodes.length);
});

test('annual list and submit grants pass validation together, but duplicate grants do not', () => {
  const overrides = permissionCodes
    .filter(code => code === rights.list || code === rights.submit)
    .map(permissionCode => ({ permissionCode, effect: 'grant' }));
  const input = { userId: randomUUID(), expectedAuthVersion: 1, currentPassword: 'fixture', overrides };
  expect(saveInput(input).overrides.map(item => item.permissionCode)).toEqual([rights.list, rights.submit]);
  expect(() => saveInput({ ...input, overrides: [...overrides, ...overrides] })).toThrow(OverridesFault);
});
