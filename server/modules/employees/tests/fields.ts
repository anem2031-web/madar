import type { EmployeeFields } from '../../../../shared/employees/contracts.ts';

export function employeeFields(branchId: string, departmentId: string, changes: Partial<EmployeeFields> = {}): EmployeeFields {
  return {
    employeeNumber: '00Ab', fullName: 'موظف تجريبي', fullNameEn: 'Synthetic employee', branchId, departmentId,
    jobTitle: 'وظيفة تجريبية', jobTitleEn: 'Synthetic position', contractType: 'Synthetic contract', nationality: 'Synthetic nationality',
    email: 'synthetic@example.invalid', mobile: '+99 custom 002', identityNumber: 'ID-0001', identityExpiresOn: '2030-01-01',
    gender: 'Synthetic gender', maritalStatus: 'Synthetic status', addressAr: 'عنوان اصطناعي', addressEn: 'Synthetic address',
    joinedOn: '2026-11-01', birthDate: '1990-01-01', annualLeaveOpeningBalance: '0.00', passportNumber: null,
    passportExpiresOn: null, managerEmployeeNumber: 'MGR-0001', contractExpiresOn: '2028-01-01', socialInsuranceNumber: null,
    drivingLicenseNumber: null, drivingLicenseExpiresOn: null, identityVersion: '1', probationDays: null, destinationCountry: null,
    rentalContractNumber: null, extensionNumber: null, allowRedirection: null, bankName: null, iban: null, paymentMethod: null,
    companyCode: 'Company-01', team: null, insuranceOccupation: null, employeeReference: null, biometricNumber: null,
    medicalInsuranceAnnualCost: null, endOfServiceAnnualCost: null, residencyAnnualCost: null, housingDailyCost: null, socialInsuranceDailyCost: null,
    employmentStatus: 'active', ...changes,
  };
}
