export const employeeFieldSchemaVersion = 2 as const;

// Required flags apply to new writes. A migration may leave existing rows
// incomplete until their owner supplies the missing values through the app.
export const employeeFieldDefinitions = {
  employeeNumber: { kind: 'text', required: true, max: 64, group: 'basic' },
  fullName: { kind: 'text', required: true, max: 200, group: 'basic' },
  fullNameEn: { kind: 'text', required: true, max: 200, group: 'basic' },
  branchId: { kind: 'reference', required: true, group: 'employment' },
  departmentId: { kind: 'reference', required: true, group: 'employment' },
  jobTitle: { kind: 'text', required: true, max: 150, group: 'employment' },
  jobTitleEn: { kind: 'text', required: true, max: 150, group: 'employment' },
  contractType: { kind: 'text', required: true, max: 100, group: 'employment' },
  nationality: { kind: 'text', required: true, max: 100, group: 'basic' },
  email: { kind: 'email', required: true, max: 254, group: 'contact' },
  mobile: { kind: 'text', required: true, max: 32, group: 'contact' },
  identityNumber: { kind: 'text', required: true, max: 64, group: 'documents' },
  identityExpiresOn: { kind: 'date', required: true, group: 'documents' },
  gender: { kind: 'text', required: true, max: 32, group: 'basic' },
  maritalStatus: { kind: 'text', required: true, max: 64, group: 'basic' },
  addressAr: { kind: 'text', required: true, max: 500, group: 'contact' },
  addressEn: { kind: 'text', required: true, max: 500, group: 'contact' },
  joinedOn: { kind: 'date', required: true, group: 'employment' },
  birthDate: { kind: 'date', required: true, group: 'basic' },
  annualLeaveOpeningBalance: { kind: 'decimal', required: true, group: 'employment' },
  passportNumber: { kind: 'text', required: false, max: 64, group: 'documents' },
  passportExpiresOn: { kind: 'date', required: false, group: 'documents' },
  managerEmployeeNumber: { kind: 'text', required: true, max: 64, group: 'employment' },
  contractExpiresOn: { kind: 'date', required: true, group: 'employment' },
  socialInsuranceNumber: { kind: 'text', required: false, max: 64, group: 'documents' },
  drivingLicenseNumber: { kind: 'text', required: false, max: 64, group: 'documents' },
  drivingLicenseExpiresOn: { kind: 'date', required: false, group: 'documents' },
  identityVersion: { kind: 'text', required: true, max: 32, group: 'documents' },
  probationDays: { kind: 'integer', required: false, group: 'employment' },
  destinationCountry: { kind: 'text', required: false, max: 100, group: 'other' },
  rentalContractNumber: { kind: 'text', required: false, max: 64, group: 'other' },
  extensionNumber: { kind: 'text', required: false, max: 32, group: 'contact' },
  allowRedirection: { kind: 'boolean', required: false, group: 'other' },
  bankName: { kind: 'text', required: false, max: 150, group: 'payment' },
  iban: { kind: 'text', required: false, max: 64, group: 'payment' },
  paymentMethod: { kind: 'text', required: false, max: 64, group: 'payment' },
  companyCode: { kind: 'text', required: true, max: 64, group: 'employment' },
  team: { kind: 'text', required: false, max: 150, group: 'employment' },
  insuranceOccupation: { kind: 'text', required: false, max: 150, group: 'employment' },
  employeeReference: { kind: 'text', required: false, max: 64, group: 'other' },
  biometricNumber: { kind: 'text', required: false, max: 64, group: 'employment' },
  employmentStatus: { kind: 'status', required: true, group: 'employment' },
} as const;

export type EmployeeFieldKey = keyof typeof employeeFieldDefinitions;
export const employeeFieldKeys = Object.keys(employeeFieldDefinitions) as EmployeeFieldKey[];
export type EmployeeFieldGroup = typeof employeeFieldDefinitions[EmployeeFieldKey]['group'];
