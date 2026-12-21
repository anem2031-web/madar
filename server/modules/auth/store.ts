import type { EmployeeFields, EmployeeStatus } from '../../../shared/employees/contracts.ts';
import type { AuditModule } from '../../../shared/audit/contracts.ts';
import type { CalendarKind } from '../../../shared/time-settings/contracts.ts';

export type AuthUser = {
  id: string;
  username: string;
  passwordHash: string;
  roleId: string;
  roleCode: string;
  accountStatus: string;
  mustChangePassword: boolean;
  authVersion: number;
  rolePermissions: string[];
  overrides: { permissionCode: string; effect: string }[];
};

export type SessionUser = Omit<AuthUser, 'passwordHash'>;
export type SessionSnapshot = { session: AuthSession; user: SessionUser | null };

export type AuthSession = {
  id: string;
  tokenHash: Buffer;
  userId: string | null;
  stage: 'preauth' | 'password_change' | 'authenticated';
  authVersion: number | null;
  authenticatedAt: Date | null;
  absoluteExpiresAt: Date | null;
  createdAt: Date;
  lastActivityAt: Date;
  expiresAt: Date;
  revokedAt: Date | null;
  version: number;
};

export type AuthAudit = {
  eventId: string;
  occurredAt: Date;
  actorUserId: string | null;
  actorRoleId: string | null;
  actorRoleCode: string | null;
  module: AuditModule;
  action: string;
  entityId: string | null;
  entityVersion?: number;
  requestId: string;
  result: 'success' | 'denied' | 'failed';
  reasonCode: string | null;
  beforeValues?: Partial<{ roleId: string; accountStatus: string; mustChangePassword: boolean; authVersion: number; name: string; nameEn: string | null; branchId: string; departmentId: string; employmentStatus: EmployeeStatus; version: number;
    calendarKind: CalendarKind; startMinute: number; effectiveDate: string;
    code: string; prefix: string; format: string; paddingWidth: number; resetPolicy: 'annual' | 'continuous'; enabled: boolean; state: 'draft'; policy: import('../../../shared/leave-center/contracts.ts').LeavePolicy;
    overrides: { permissionCode: string; effect: 'grant' | 'deny' }[] }>;
  afterValues?: Partial<{ roleId: string; accountStatus: string; mustChangePassword: boolean; authVersion: number; name: string; nameEn: string | null; branchId: string; departmentId: string; employmentStatus: EmployeeStatus; version: number;
    calendarKind: CalendarKind; startMinute: number; effectiveDate: string;
    code: string; prefix: string; format: string; paddingWidth: number; resetPolicy: 'annual' | 'continuous'; enabled: boolean; state: 'draft'; policy: import('../../../shared/leave-center/contracts.ts').LeavePolicy;
    overrides: { permissionCode: string; effect: 'grant' | 'deny' }[] }>;
  metadata?: { trace?: import('../../../shared/audit/activity.ts').Trace; count?: number; changed?: boolean; entityType?: 'branch' | 'department'; filterTypes?: string[];
    operationId?: string; replayed?: boolean; changedFields?: (keyof EmployeeFields)[] };
};

export interface AuthTransaction {
  // Session display and browser signals need no credential material.
  sessionSnapshot?(tokenHash: Buffer): Promise<SessionSnapshot | null>;
  // Read-only snapshot for one permission. Never used to authorize a write.
  readSnapshot?(tokenHash: Buffer, permission: string):
    Promise<{ session: AuthSession; user: AuthUser | null } | null>;
  // Optional, permission-scoped projection. Never used for login, session views or user administration.
  readAuthorization?(tokenHash: Buffer, permission: string, lockActor: boolean):
    Promise<{ session: AuthSession; user: AuthUser } | null>;
  findUserByUsername(normalizedUsername: string): Promise<AuthUser | null>;
  getUser(userId: string): Promise<AuthUser | null>;
  getSession(tokenHash: Buffer): Promise<AuthSession | null>;
  insertSession(session: AuthSession): Promise<void>;
  revokeSession(sessionId: string, now: Date): Promise<void>;
  revokeUserSessions(userId: string, now: Date): Promise<void>;
  updatePassword(userId: string, expectedAuthVersion: number, passwordHash: string, now: Date): Promise<boolean>;
  touchSession(sessionId: string, expectedVersion: number, now: Date, expiresAt: Date): Promise<boolean>;
  consumeThrottle(keys: Buffer[], now: Date, limit: number, windowMs: number): Promise<boolean>;
  appendAudit(event: AuthAudit): Promise<void>;
}

export interface AuthStore {
  // A single non-locking SELECT on the managed connection. Only for session restoration.
  sessionSnapshot?(tokenHash: Buffer): Promise<SessionSnapshot | null>;
  transaction<T>(work: (tx: AuthTransaction) => Promise<T>): Promise<T>;
}
