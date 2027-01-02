import { PayrollScreen } from '../payroll/PayrollScreen.tsx';
import { ConfigurationScreen } from '../leave-configuration/ConfigurationScreen.tsx';
import type { ReactNode } from 'react';
import type { ProtectedPageId } from '../../../../shared/permissions/pages.ts';
import type { Language } from '../../i18n/locale.ts';
import { OrganizationScreen } from '../organization/OrganizationScreen.tsx';
import { PermissionsScreen } from '../permission-overrides/PermissionsScreen.tsx';
import { UsersScreen } from '../users/UsersScreen.tsx';
import { NumberingScreen } from '../settings/numbering/NumberingScreen.tsx';
import { TimeSettingsScreen } from '../settings/time/TimeSettingsScreen.tsx';
import type { TimeAttemptScope } from '../settings/time/useTimeSettings.ts';
import { AuditScreen } from '../audit/AuditScreen.tsx';
import { EmployeesScreen } from '../employees/EmployeesScreen.tsx';
import { LeaveCenterScreen } from '../leave-center/LeaveCenterScreen.tsx';
import type { LeaveAttemptScope } from '../leave-center/pending-attempt.ts';
import type { AccessFailureHandlers } from './access-failures.ts';

type PageProps = {
  language: Language;
  username: string;
  roleCode?: string;
  permissions: readonly string[];
  verifying: boolean;
  accessHandlers: AccessFailureHandlers;
  leaveAttemptScope: LeaveAttemptScope | null;
  timeAttemptScope: TimeAttemptScope | null;
  onSelfResetResult: (username: string, password: string) => void;
  foregroundActions: { begin: () => boolean; end: (options?: { skipQueuedRefresh?: boolean }) => void };
};

// Exhaustive rendering registration: a new protected policy requires a component here.
export const protectedPageComponents = {
  organization: (props: PageProps) => <OrganizationScreen language={props.language} canWrite={props.permissions.includes('settings.manage')}
    verificationPending={props.verifying} accessHandlers={props.accessHandlers} foregroundActions={props.foregroundActions} />,
  users: (props: PageProps) => <UsersScreen canLink={props.roleCode==='system_admin' && props.permissions.includes('users.link_employee') && props.permissions.includes('employees.read')} language={props.language} actorUsername={props.username} verificationPending={props.verifying}
    accessHandlers={props.accessHandlers} onSelfResetResult={props.onSelfResetResult} foregroundActions={props.foregroundActions} />,
  permissions: (props: PageProps) => <PermissionsScreen language={props.language} actorUsername={props.username} verificationPending={props.verifying}
    accessHandlers={props.accessHandlers} foregroundActions={props.foregroundActions} />,
  numbering: (props: PageProps) => <NumberingScreen language={props.language} verificationPending={props.verifying}
    accessHandlers={props.accessHandlers} foregroundActions={props.foregroundActions} />,
  audit: (props: PageProps) => <AuditScreen language={props.language} verificationPending={props.verifying} accessHandlers={props.accessHandlers} />,
  employees: (props: PageProps) => <EmployeesScreen role={props.roleCode} language={props.language} permissions={props.permissions} verificationPending={props.verifying}
    accessHandlers={props.accessHandlers} foregroundActions={props.foregroundActions} />,
  'leave-center': (props: PageProps) => <LeaveCenterScreen key={props.permissions.filter(p => p.startsWith('leave.types.')).join(',')} language={props.language} verificationPending={props.verifying}
    permissions={props.permissions}
    attemptScope={props.leaveAttemptScope}
    accessHandlers={props.accessHandlers} foregroundActions={props.foregroundActions} />,
  'annual-policy': (props: PageProps) => <ConfigurationScreen {...props} section="annual" />,
  'leave-routing': (props: PageProps) => <ConfigurationScreen {...props} section="routing" />,
  payroll: (props:PageProps) => <PayrollScreen key={props.username+props.permissions.join(',')} {...props} />,
  holidays: (props: PageProps) => <ConfigurationScreen {...props} section="holidays" />,
  'time-settings': (props: PageProps) => <TimeSettingsScreen language={props.language} verificationPending={props.verifying}
    attemptScope={props.timeAttemptScope} accessHandlers={props.accessHandlers} foregroundActions={props.foregroundActions} />,
} satisfies Record<ProtectedPageId, (props: PageProps) => ReactNode>;
