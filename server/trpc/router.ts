import { previewLeaveInput, writeLeaveInput } from '../modules/employees/leave-validation.ts';
import { deleteDraftInput, draftListInput, draftDetailInput, saveDraftInput } from '../modules/employees/drafts-validation.ts';
import { initTRPC } from '@trpc/server';
import { AuthFault } from '../modules/auth/errors.ts';
import { authRoute } from '../modules/auth/routes.ts';
import { loginInput, passwordInput } from '../modules/auth/validation.ts';
import { UsersFault } from '../modules/users/errors.ts';
import { usersRoute } from '../modules/users/routes.ts';
import { assignRoleInput, createInput, listInput, targetInput } from '../modules/users/validation.ts';
import { OverridesFault } from '../modules/permission-overrides/errors.ts';
import { permissionOverridesRoute } from '../modules/permission-overrides/routes.ts';
import { OrganizationFault } from '../modules/organization/errors.ts';
import { organizationRoute } from '../modules/organization/routes.ts';
import { NumberingFault } from '../core/numbering/errors.ts';
import { numberingSettingsRoute } from '../core/numbering/router.ts';
import { AuditFault } from '../core/audit/errors.ts';
import { auditRoute } from '../core/audit/router.ts';
import { EmployeesFault } from '../modules/employees/errors.ts';
import { employeesRoute } from '../modules/employees/routes.ts';
import type { Query as ConfigQuery, PreviewInput as ConfigPreview, SaveInput as ConfigSave } from '../../shared/leave-configuration/contracts.ts';
import { configRoute, type ConfigContext } from '../modules/leave-configuration/routes.ts';
import { timeSettingsRoute } from '../modules/time-settings/routes.ts';
import { TimeSettingsFault } from '../modules/time-settings/errors.ts';
import { historyInput, revisionInput, previewInput, saveInput } from '../modules/time-settings/validation.ts';
import { leaveCenterRoute } from '../modules/leave-center/routes.ts';
import { LeaveCenterFault } from '../modules/leave-center/errors.ts';
import { listInput as leaveCenterListInput, detailInput as leaveCenterDetailInput,
  createInput as leaveCenterCreateInput, updateInput as leaveCenterUpdateInput } from '../modules/leave-center/validation.ts';
import { listInput as employeesListInput, detailInput as employeesDetailInput, createInput as employeesCreateInput,
  updateInput as employeesUpdateInput, changeStatusInput as employeesChangeStatusInput } from '../modules/employees/validation.ts';
import { listInput as auditListInput, detailInput as auditDetailInput, signalsInput } from '../core/audit/validation.ts';
import { createInput as numberingCreateInput, listInput as numberingListInput, updateInput as numberingUpdateInput } from '../core/numbering/validation.ts';
import { createBranchInput, createDepartmentInput, listBranchesInput, listDepartmentsInput, renameBranchInput, renameDepartmentInput } from '../modules/organization/validation.ts';
import { detailInput as overridesDetailInput, listInput as overridesListInput, saveInput as overridesSaveInput } from '../modules/permission-overrides/validation.ts';
import { timeSettingsErrorCodes, auditErrorCodes, authErrorCodes, employeesErrorCodes, leaveCenterErrorCodes, numberingErrorCodes, organizationErrorCodes, overridesErrorCodes, usersErrorCodes } from '../../shared/errors/contracts.ts';
import { formatPublicTRPCError, knownReason } from '../core/errors/public-error.ts';
import { currentRequestId, requestIdFor } from '../core/errors/request-context.ts';

const t = initTRPC.context<ConfigContext>().create({
  errorFormatter({ shape, error, ctx }) {
    const reason = error.cause instanceof AuthFault ? knownReason(error.cause, authErrorCodes)
      : error.cause instanceof UsersFault ? knownReason(error.cause, usersErrorCodes)
      : error.cause instanceof OverridesFault ? knownReason(error.cause, overridesErrorCodes)
      : error.cause instanceof OrganizationFault ? knownReason(error.cause, organizationErrorCodes)
      : error.cause instanceof NumberingFault ? knownReason(error.cause, numberingErrorCodes)
      : error.cause instanceof AuditFault ? knownReason(error.cause, auditErrorCodes)
      : error.cause instanceof EmployeesFault ? knownReason(error.cause, employeesErrorCodes)
      : error.cause instanceof TimeSettingsFault ? knownReason(error.cause, timeSettingsErrorCodes)
      : error.cause instanceof LeaveCenterFault ? knownReason(error.cause, leaveCenterErrorCodes) : undefined;
    return formatPublicTRPCError({ shape, error, reason,
      requestId: ctx ? requestIdFor(ctx.req, ctx.res) : currentRequestId() });
  },
});

export const appRouter = t.router({
  leaveConfig: t.router({
    personnel:t.procedure.input((raw:unknown)=>raw as import('../../shared/personnel.ts').Command).mutation(({ctx,input})=>configRoute(ctx,(s,r)=>s.personnel(r,input))),
    workspace:t.procedure.input((raw:unknown)=>raw as import('../../shared/workspace.ts').Command).mutation(({ctx,input})=>configRoute(ctx,(s,r)=>s.workspace(r,input))),
    payroll:t.procedure.input((raw:unknown)=>raw as import('../../shared/payroll/contracts.ts').Command).mutation(({ctx,input})=>configRoute(ctx,(s,r)=>s.payroll(r,input))),
    operations:t.procedure.input((raw:unknown)=>raw as import('../../shared/annual-leave/operations.ts').Command).mutation(({ctx,input})=>configRoute(ctx,(s,r)=>s.operations(r,input))),
    inbox: t.procedure.input((raw:unknown)=>raw as import('../../shared/annual-leave/inbox.ts').InboxQuery).mutation(({ctx,input})=>configRoute(ctx,(s,r)=>s.inbox(r,input))),
    file: t.procedure.input((raw:unknown)=>raw as import('../../shared/annual-leave/files.ts').FileCommand).mutation(({ctx,input})=>configRoute(ctx,(s,r)=>s.file(r,input))),
    workflow: t.procedure.input((raw:unknown)=>raw as import('../../shared/annual-leave/workflow.ts').Input).mutation(({ctx,input})=>configRoute(ctx,(s,r)=>s.workflow(r,input))),
    annual: t.procedure.input((raw:unknown)=>raw as import('../../shared/annual-leave/contracts.ts').Request).mutation(({ctx,input})=>configRoute(ctx,(s,r)=>s.annual(r,input))),
    // The service parses untrusted input into a strict command before dispatch.
    read: t.procedure.input((raw:unknown)=>raw as ConfigQuery).mutation(({ctx,input})=>configRoute(ctx,(s,r)=>s.read(r,input))),
    preview: t.procedure.input((raw:unknown)=>raw as ConfigPreview).mutation(({ctx,input})=>configRoute(ctx,(s,r)=>s.preview(r,input))),
    save: t.procedure.input((raw:unknown)=>raw as ConfigSave).mutation(({ctx,input})=>configRoute(ctx,(s,r)=>s.save(r,input))),
  }),
  timeSettings: t.router({
    current: t.procedure.query(({ ctx }) => timeSettingsRoute(ctx, (service, request) => service.current(request))),
    history: t.procedure.input(historyInput).query(({ ctx, input }) => timeSettingsRoute(ctx, (service, request) => service.history(request, input))),
    detail: t.procedure.input(revisionInput).query(({ ctx, input }) => timeSettingsRoute(ctx, (service, request) => service.detail(request, input))),
    preview: t.procedure.input(previewInput).mutation(({ ctx, input }) => timeSettingsRoute(ctx, (service, request) => service.preview(request, input))),
    save: t.procedure.input(saveInput).mutation(({ ctx, input }) => timeSettingsRoute(ctx, (service, request) => service.save(request, input))),
  }),
  leaveCenter: t.router({
    list: t.procedure.input(leaveCenterListInput).query(({ ctx, input }) => leaveCenterRoute(ctx, (service, request) => service.list(request, input))),
    detail: t.procedure.input(leaveCenterDetailInput).query(({ ctx, input }) => leaveCenterRoute(ctx, (service, request) => service.detail(request, input))),
    create: t.procedure.input(leaveCenterCreateInput).mutation(({ ctx, input }) => leaveCenterRoute(ctx, (service, request) => service.create(request, input))),
    update: t.procedure.input(leaveCenterUpdateInput).mutation(({ ctx, input }) => leaveCenterRoute(ctx, (service, request) => service.update(request, input))),
  }),
  employees: t.router({
    previewLeaveData: t.procedure.input(previewLeaveInput).mutation(({ctx,input})=>employeesRoute(ctx,(service,request)=>service.previewLeaveData(request,input))),
    saveLeaveData: t.procedure.input(writeLeaveInput).mutation(({ctx,input})=>employeesRoute(ctx,(service,request)=>service.saveLeaveData(request,input))),
    draftsDelete: t.procedure.input(deleteDraftInput).mutation(({ ctx, input }) => employeesRoute(ctx, (service, request) => service.deleteDraft(request, input))),
    draftsList: t.procedure.input(draftListInput).query(({ ctx, input }) => employeesRoute(ctx, (service, request) => service.listDrafts(request, input))),
    draftsOpen: t.procedure.input(draftDetailInput).query(({ ctx, input }) => employeesRoute(ctx, (service, request) => service.openDraft(request, input))),
    draftsSave: t.procedure.input(saveDraftInput).mutation(({ ctx, input }) => employeesRoute(ctx, (service, request) => service.saveDraft(request, input))),
    list: t.procedure.input(employeesListInput).query(({ ctx, input }) => employeesRoute(ctx, (service, request) => service.list(request, input))),
    detail: t.procedure.input(employeesDetailInput).query(({ ctx, input }) => employeesRoute(ctx, (service, request) => service.detail(request, input))),
    create: t.procedure.input(employeesCreateInput).mutation(({ ctx, input }) => employeesRoute(ctx, (service, request) => service.create(request, input))),
    update: t.procedure.input(employeesUpdateInput).mutation(({ ctx, input }) => employeesRoute(ctx, (service, request) => service.update(request, input))),
    changeStatus: t.procedure.input(employeesChangeStatusInput).mutation(({ ctx, input }) => employeesRoute(ctx, (service, request) => service.changeStatus(request, input))),
  }),
  audit: t.router({
    track: t.procedure.input(signalsInput).mutation(({ ctx, input }) => auditRoute(ctx, (service, request) => service.track(request, input))),
    list: t.procedure.input(auditListInput).query(({ ctx, input }) => auditRoute(ctx, (service, request) => service.list(request, input))),
    detail: t.procedure.input(auditDetailInput).query(({ ctx, input }) => auditRoute(ctx, (service, request) => service.detail(request, input))),
  }),
  auth: t.router({
    session: t.procedure.query(({ ctx }) => authRoute(ctx, (auth, request) => auth.session(request))),
    login: t.procedure.input(loginInput).mutation(({ ctx, input }) => authRoute(ctx, (auth, request) => auth.login(request, input))),
    changePassword: t.procedure.input(passwordInput).mutation(({ ctx, input }) => authRoute(ctx, (auth, request) => auth.changePassword(request, input))),
    logout: t.procedure.mutation(({ ctx }) => authRoute(ctx, (auth, request) => auth.logout(request))),
    activity: t.procedure.mutation(({ ctx }) => authRoute(ctx, (auth, request) => auth.activity(request))),
  }),
  users: t.router({
    list: t.procedure.input(listInput).query(({ ctx, input }) => usersRoute(ctx, (service, request) => service.list(request, input))),
    roles: t.procedure.query(({ ctx }) => usersRoute(ctx, (service, request) => service.roles(request))),
    create: t.procedure.input(createInput).mutation(({ ctx, input }) => usersRoute(ctx, (service, request) => service.create(request, input))),
    assignRole: t.procedure.input(assignRoleInput).mutation(({ ctx, input }) => usersRoute(ctx, (service, request) => service.assignRole(request, input))),
    disable: t.procedure.input(targetInput).mutation(({ ctx, input }) => usersRoute(ctx, (service, request) => service.disable(request, input))),
    resetPassword: t.procedure.input(targetInput).mutation(({ ctx, input }) => usersRoute(ctx, (service, request) => service.resetPassword(request, input))),
  }),
  organization: t.router({
    listBranches: t.procedure.input(listBranchesInput).query(({ ctx, input }) => organizationRoute(ctx, (service, request) => service.listBranches(request, input))),
    listDepartments: t.procedure.input(listDepartmentsInput).query(({ ctx, input }) => organizationRoute(ctx, (service, request) => service.listDepartments(request, input))),
    createBranch: t.procedure.input(createBranchInput).mutation(({ ctx, input }) => organizationRoute(ctx, (service, request) => service.createBranch(request, input))),
    renameBranch: t.procedure.input(renameBranchInput).mutation(({ ctx, input }) => organizationRoute(ctx, (service, request) => service.renameBranch(request, input))),
    createDepartment: t.procedure.input(createDepartmentInput).mutation(({ ctx, input }) => organizationRoute(ctx, (service, request) => service.createDepartment(request, input))),
    renameDepartment: t.procedure.input(renameDepartmentInput).mutation(({ ctx, input }) => organizationRoute(ctx, (service, request) => service.renameDepartment(request, input))),
  }),
  numberingSettings: t.router({
    list: t.procedure.input(numberingListInput).query(({ ctx, input }) => numberingSettingsRoute(ctx, (service, request) => service.list(request, input))),
    create: t.procedure.input(numberingCreateInput).mutation(({ ctx, input }) => numberingSettingsRoute(ctx, (service, request) => service.create(request, input))),
    update: t.procedure.input(numberingUpdateInput).mutation(({ ctx, input }) => numberingSettingsRoute(ctx, (service, request) => service.update(request, input))),
  }),
  permissionOverrides: t.router({
    list: t.procedure.input(overridesListInput).query(({ ctx, input }) => permissionOverridesRoute(ctx, (service, request) => service.list(request, input))),
    detail: t.procedure.input(overridesDetailInput).query(({ ctx, input }) => permissionOverridesRoute(ctx, (service, request) => service.detail(request, input))),
    save: t.procedure.input(overridesSaveInput).mutation(({ ctx, input }) => permissionOverridesRoute(ctx, (service, request) => service.save(request, input))),
  }),
});

export type AppRouter = typeof appRouter;
