import { join } from 'node:path';
import { createExpressMiddleware } from '@trpc/server/adapters/express';
import express from 'express';
import { appRouter } from './trpc/router.ts';
import { createAuthService } from './modules/auth/service.ts';
import type { AuthStore } from './modules/auth/store.ts';
import { createUsersService } from './modules/users/service.ts';
import type { UsersStore } from './modules/users/store.ts';
import { createPermissionOverridesService } from './modules/permission-overrides/service.ts';
import type { PermissionOverridesStore } from './modules/permission-overrides/store.ts';
import { createOrganizationService } from './modules/organization/service.ts';
import type { OrganizationStore } from './modules/organization/store.ts';
import { createNumberingSettingsService } from './core/numbering/service.ts';
import type { NumberingSettingsStore } from './core/numbering/store.ts';
import { createAuditService } from './core/audit/service.ts';
import type { AuditStore } from './core/audit/store.ts';
import { createEmployeesService } from './modules/employees/service.ts';
import type { EmployeesStore } from './modules/employees/store.ts';
import type { DatabaseConnection } from './core/database/connection.ts';
import { createConfigurationService } from './modules/leave-configuration/service.ts';
import { createTimeSettingsService } from './modules/time-settings/service.ts';
import type { TimeSettingsStore } from './modules/time-settings/store.ts';
import { createLeaveCenterService } from './modules/leave-center/service.ts';
import type { LeaveCenterStore } from './modules/leave-center/store.ts';
import { registeredPagePaths } from '../shared/permissions/pages.ts';
import { requestContextMiddleware, requestIdFor } from './core/errors/request-context.ts';
import { httpErrorHandler, jsonRequestContent, notFoundHandler } from './core/errors/http.ts';
import { logTechnicalFailure } from './core/errors/technical-log.ts';

type AppOptions = {
  clientDirectory?: string;
  pingDatabase?: () => Promise<void>;
  authStore?: AuthStore;
  authConfig?: { origin: string; secret: string };
  usersStore?: UsersStore;
  permissionOverridesStore?: PermissionOverridesStore;
  organizationStore?: OrganizationStore;
  numberingSettingsStore?: NumberingSettingsStore;
  auditStore?: AuditStore;
  employeesStore?: EmployeesStore;
  configurationDatabase?: DatabaseConnection;
  timeSettingsStore?: TimeSettingsStore;
  leaveCenterStore?: LeaveCenterStore;
};

export function createApp({ clientDirectory, pingDatabase, authStore, authConfig, usersStore, permissionOverridesStore, organizationStore, numberingSettingsStore, auditStore, employeesStore, leaveCenterStore, timeSettingsStore, configurationDatabase }: AppOptions = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.use(requestContextMiddleware);
  const secureCookies = authConfig?.origin.startsWith('https://') ?? false;
  const auth = authStore && authConfig ? createAuthService(authStore, authConfig) : undefined;
  const users = usersStore && auth ? createUsersService(usersStore, auth) : undefined;
  const permissionOverrides = permissionOverridesStore && auth ? createPermissionOverridesService(permissionOverridesStore, auth) : undefined;
  const organization = organizationStore && auth ? createOrganizationService(organizationStore, auth) : undefined;
  const numberingSettings = numberingSettingsStore && auth ? createNumberingSettingsService(numberingSettingsStore, auth) : undefined;
  const audit = auditStore && auth ? createAuditService(auditStore, auth) : undefined;
  const employees = employeesStore && auth ? createEmployeesService(employeesStore, auth, {secret: authConfig?.secret}) : undefined;
  const leaveConfig = configurationDatabase && auth && users && authConfig ? createConfigurationService(configurationDatabase, auth, users, authConfig.secret) : undefined;
  const timeSettings = timeSettingsStore && auth && authConfig ? createTimeSettingsService(timeSettingsStore, auth, authConfig.secret) : undefined;
  const leaveCenter = leaveCenterStore && auth ? createLeaveCenterService(leaveCenterStore, auth) : undefined;
  app.use((_request, response, next) => {
    response.set('X-Content-Type-Options', 'nosniff');
    next();
  });

  app.get('/health', async (request, response) => {
    response.set('Cache-Control', 'no-store');
    try {
      if (pingDatabase) {
        await pingDatabase();
        response.json({ status: 'ready' });
        return;
      }
    } catch (error) {
      logTechnicalFailure({ requestId: requestIdFor(request, response), scope: 'http', operation: 'health', code: 'HEALTH_CHECK_FAILURE', error });
    }
    response.status(503).json({ status: 'unavailable' });
  });

  app.use('/api', (_request, response, next) => {
    response.set('Cache-Control', 'no-store');
    next();
  });
  const uploadJson = express.json({limit:'14mb',inflate:false});
  const payrollJson = express.json({ limit: '512kb' });
  const smallJson = express.json({ limit: '8kb' }), employeeJson = express.json({ limit: '32kb' });
  app.use('/api/trpc', jsonRequestContent, (req, res, next) =>
    (req.path==='/leaveConfig.payroll'?payrollJson:req.path==='/leaveConfig.file'?uploadJson:['/leaveConfig.operations','/employees.draftsSave', '/employees.create', '/employees.update'].includes(req.path) ? employeeJson : smallJson)(req, res, next), createExpressMiddleware({ router: appRouter, allowBatching: false, createContext: ({ req, res }) => ({ req, res, auth, users, permissionOverrides, organization, numberingSettings, audit, employees, leaveCenter, timeSettings, leaveConfig, secureCookies }) }));

  if (clientDirectory) {
    for (const path of ['/manifest.webmanifest', '/sw.js', '/offline.html', '/font-license.txt']) {
      app.get(path, (_request, response) => {
        response.set('Cache-Control', 'no-cache');
        if (path === '/manifest.webmanifest') response.type('application/manifest+json');
        response.sendFile(join(clientDirectory, path.slice(1)), { cacheControl: false });
      });
    }
    app.use('/icons', express.static(join(clientDirectory, 'icons'), { maxAge: '1h', index: false }));
    app.use('/assets', express.static(join(clientDirectory, 'assets'), {
      immutable: true,
      maxAge: '1y',
      index: false,
    }));
    app.get([...registeredPagePaths], (_request, response) => {
      response.set('Cache-Control', 'no-cache');
      response.sendFile(join(clientDirectory, 'index.html'), { cacheControl: false });
    });
  }

  app.use(notFoundHandler);
  app.use(httpErrorHandler);

  return app;
}
