import { describe, expect, test } from 'vitest';
import { draftServicePay } from './service-pay.ts';

const staff = { employeeId: 'A', joinedOn: '2024-01-01', lastPayableOn: null };
const source = {
  employeeId: 'A', month: '2024-01', revision: 1,
  wage: { basic: '2000', housing: '550', transport: '600', extras: [] },
};

describe('monthly service pay in halalas', () => {
  test.each([['2026-02', 28], ['2024-02', 29], ['2026-04', 30], ['2026-01', 31]])(
    'full month %s', (month, serviceDays) => {
      expect(draftServicePay(String(month), [staff], [source])[0])
        .toMatchObject({ serviceDays, serviceHalalas: 315000 });
    });

  test.each([
    ['2026-04-16', null, 157500],
    ['2024-01-01', '2026-04-10', 105000],
    ['2026-04-19', '2026-04-19', 10500],
  ])('inclusive service %s through %s', (joinedOn, lastPayableOn, serviceHalalas) => {
    const row = { ...staff, joinedOn, lastPayableOn };
    expect(draftServicePay('2026-04', [row], [{ ...source, month: joinedOn.slice(0, 7) }])[0])
      .toMatchObject({ serviceHalalas });
  });

  test.each([['1000', 10000], ['1000.05', 10001]])('round once for three days of %s', (basic, expected) => {
    const wage = { basic, housing: '0', transport: '0', extras: [] };
    expect(draftServicePay('2026-04', [{ ...staff, lastPayableOn: '2026-04-03' }], [{ ...source, wage }])[0])
      .toMatchObject({ serviceHalalas: expected });
  });

  test('selects effective month before revision, includes named allowances and isolates staff', () => {
    const april = { ...source, month: '2026-04', revision: 3 };
    const history = [
      { ...source, month: '2026-05', revision: 6 },
      { ...april, revision: 4, wage: { ...source.wage, extras: [{ name: 'اتصال', amount: '150' }] } },
      april, { ...source, revision: 5 }, { ...source, employeeId: 'B' },
    ];
    const employees = [staff, { ...staff, employeeId: 'B' }];
    const result = draftServicePay('2026-04', employees, history);
    expect(result).toMatchObject([{ revision: 4, serviceHalalas: 330000 }, { revision: 1, serviceHalalas: 315000 }]);
    expect(draftServicePay('2026-04', employees, history.reverse())).toEqual(result);
  });

  test('missing rates never become zero salary', () => {
    const result = draftServicePay('2026-04', [
      staff, { ...staff, employeeId: 'B', joinedOn: '2026-05-01' },
      { ...staff, employeeId: 'C', lastPayableOn: '2026-03-31' },
    ], [{ ...source, month: '2026-05' }]);
    expect(result.map(row => row.status)).toEqual(['missingWage', 'outsideService', 'outsideService']);
  });

  test('rejects duplicate inputs, corrupt rates and invalid dates', () => {
    expect(() => draftServicePay('2026-04', [staff, staff], [])).toThrow();
    expect(() => draftServicePay('2026-04', [staff], [source, source])).toThrow();
    expect(() => draftServicePay('2026-04', [staff], [{ ...source, wage: { ...source.wage, basic: '-1' } }])).toThrow();
    expect(() => draftServicePay('2026-13', [staff], [])).toThrow();
    expect(() => draftServicePay('2026-04', [{ ...staff, joinedOn: '2026-02-30' }], [])).toThrow();
    expect(() => draftServicePay('2026-04', [{ ...staff, lastPayableOn: '2023-12-31' }], [])).toThrow();
  });
});
