import { and, eq, getTableColumns, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import { auditOutbox } from '../../../database/schema/audit.ts';
import { authThrottles, sessions, users } from '../../../database/schema/auth.ts';
import { permissions, rolePermissions, roles } from '../../../database/schema/permissions.ts';
import { permissionCodes, type PermissionCode } from '../../../shared/permissions/catalog.ts';
import { userPermissionOverrides } from '../../../database/schema/permission-overrides.ts';
import type { DatabaseConnection, DatabaseTransaction } from '../../core/database/connection.ts';
import { normalizeAuditEvent } from '../../core/audit/event.ts';
import { requestTrace } from '../../core/errors/request-context.ts';
import type { AuthAudit, AuthSession, AuthStore, AuthTransaction, AuthUser } from './store.ts';

export const sqlUtc = (date: Date) => date.toISOString().slice(0, 23).replace('T', ' ');
const readUtc = (value: string) => new Date(value.replace(' ', 'T') + 'Z');
const nullableDate = (value: string | null) => value === null ? null : readUtc(value);

function readSession(row: typeof sessions.$inferSelect): AuthSession {
  if (!['preauth', 'password_change', 'authenticated'].includes(row.stage)) {
    throw new Error('Invalid stored authentication state.');
  }
  return {
    ...row,
    stage: row.stage as AuthSession['stage'],
    tokenHash: Buffer.from(row.tokenHash),
    authenticatedAt: nullableDate(row.authenticatedAt),
    absoluteExpiresAt: nullableDate(row.absoluteExpiresAt),
    createdAt: readUtc(row.createdAt),
    lastActivityAt: readUtc(row.lastActivityAt),
    expiresAt: readUtc(row.expiresAt),
    revokedAt: nullableDate(row.revokedAt),
  };
}

async function lockAccount(tx: DatabaseTransaction, hash: Buffer) {
  const [actor] = await tx.select({ session: sessions, user: users })
    .from(sessions).innerJoin(users, eq(users.id, sessions.userId))
    .where(eq(sessions.tokenHash, hash)).limit(1).for('update');
  return actor;
}

// A single permission can have at most one role grant and one override. A snapshot
// is sufficient for reads. For an actual mutation lock the session and account,
// never the role shared by every operator. Role changes and overrides bump the
// account's authVersion and revoke its sessions in the same transaction.
export function permissionReader(tx: DatabaseTransaction): NonNullable<AuthTransaction['readAuthorization']> {
  const grant = rolePermissions.permissionCode;
  const override = userPermissionOverrides;
  const accessColumns = { roleCode: roles.code, grant, effect: override.effect };
  return async (hash, permission, lockActor) => {
    const token = eq(sessions.tokenHash, hash);
    const grantForRole = and(eq(rolePermissions.roleId, roles.id), eq(grant, permission));
    const locked = async () => {
      const actor = await lockAccount(tx, hash);
      if (!actor) return null;
      const [access] = await tx.select(accessColumns).from(roles)
        .leftJoin(rolePermissions, grantForRole)
        .leftJoin(override, and(eq(override.userId, actor.user.id), eq(override.permissionCode, permission)))
        .where(eq(roles.id, actor.user.roleId)).limit(1);
      return access ? { ...actor, ...access } : null;
    };
    const row = lockActor ? await locked() : (await tx.select({ session: sessions, user: users, ...accessColumns })
      .from(sessions).innerJoin(users, eq(users.id, sessions.userId)).innerJoin(roles, eq(roles.id, users.roleId))
      .leftJoin(rolePermissions, grantForRole)
      .leftJoin(override, and(eq(override.userId, users.id), eq(override.permissionCode, permission)))
      .where(token).limit(1))[0];
    if (!row) return null;
    return {
      session: readSession(row.session),
      user: { ...row.user, roleCode: row.roleCode, rolePermissions: row.grant ? [row.grant] : [],
        overrides: row.effect === null ? [] : [{ permissionCode: permission, effect: row.effect }] },
    };
  };
}

// Multi-section screens must also see individual grants that are absent from the role.
// Drive both joins by the fixed server catalog, so there is at most one row per code.
export function permissionSetReader(tx: DatabaseTransaction, scope: readonly PermissionCode[]):
  NonNullable<AuthTransaction['readAuthorization']> {
  const code = permissions.code;
  const scoped = inArray(code, [...scope]);
  const grant = rolePermissions.permissionCode;
  const override = userPermissionOverrides;
  const grantForRole = and(eq(rolePermissions.roleId, roles.id), eq(grant, code));
  const columns = { roleCode: roles.code, code, grant, effect: override.effect };
  function project(actor: Awaited<ReturnType<typeof lockAccount>>,
    access: { roleCode: string; code: string; grant: string | null; effect: string | null }[]) {
    if (!actor || !access.length) return null;
    return {
      session: readSession(actor.session),
      user: { ...actor.user, roleCode: access[0].roleCode,
        rolePermissions: access.flatMap(row => row.grant === null ? [] : [row.grant]),
        overrides: access.flatMap(row => row.effect === null ? [] : [{ permissionCode: row.code, effect: row.effect }]) },
    };
  }
  return async (hash, required, lockActor) => {
    if (!scope.some(value => value === required)) return null;
    // Changing a user's role or overrides bumps authVersion and revokes sessions
    // under the same account lock. Never lock a shared role for an employee save.
    if (lockActor) {
      const locked = await lockAccount(tx, hash);
      if (!locked) return null;
      const access = await tx.select(columns).from(roles).innerJoin(permissions, scoped)
        .leftJoin(rolePermissions, grantForRole)
        .leftJoin(override, and(eq(override.userId, locked.user.id), eq(override.permissionCode, code)))
        .where(eq(roles.id, locked.user.roleId));
      return project(locked, access);
    }
    const access = await tx.select({ session: sessions, user: users, ...columns }).from(sessions)
      .innerJoin(users, eq(users.id, sessions.userId)).innerJoin(roles, eq(roles.id, users.roleId))
      .innerJoin(permissions, scoped).leftJoin(rolePermissions, grantForRole)
      .leftJoin(override, and(eq(override.userId, users.id), eq(override.permissionCode, code)))
      .where(eq(sessions.tokenHash, hash));
    return project(access[0], access);
  };
}

export async function appendAuditEvents(tx: DatabaseTransaction, events: AuthAudit[]) {
  await tx.insert(auditOutbox).values(events.map(event => {
    const trace = event.module === 'activity' ? undefined : requestTrace(event.requestId);
    const safe = normalizeAuditEvent(trace ? { ...event, metadata: { ...event.metadata, trace } } : event);
    return { ...safe, nextAttemptAt: safe.occurredAt, deliveryState: 'pending', attemptCount: 0 };
  }));
}

async function sessionSnapshot(tx: Pick<DatabaseTransaction, 'select'>, hash: Buffer) {
  // Only the session view needs the entire catalog. Keep pre-auth sessions and
  // individual grants even when there are no corresponding role grants.
  const code = permissions.code;
  const grant = rolePermissions.permissionCode;
  const override = userPermissionOverrides;
  // The session hash is the lookup key. Avoid returning it and repeating credentials
  // and account history on every row of the permission catalog.
  const { tokenHash: _hash, ...sessionFields } = getTableColumns(sessions);
  const account = { id: users.id, username: users.username, roleId: users.roleId, accountStatus: users.accountStatus,
    mustChangePassword: users.mustChangePassword, authVersion: users.authVersion };
  const rows = await tx.select({ session: sessionFields, user: account, roleCode: roles.code,
    code, grant, effect: override.effect }).from(sessions)
    .leftJoin(users, eq(users.id, sessions.userId))
    .leftJoin(roles, eq(roles.id, users.roleId))
    .leftJoin(permissions, and(isNotNull(roles.id), inArray(code, [...permissionCodes])))
    .leftJoin(rolePermissions, and(eq(rolePermissions.roleId, roles.id), eq(grant, code)))
    .leftJoin(override, and(eq(override.userId, users.id), eq(override.permissionCode, code)))
    .where(eq(sessions.tokenHash, hash));
  const row = rows[0];
  if (!row) return null;
  const session = readSession({ ...row.session, tokenHash: hash });
  if (session.stage === 'preauth') return { session, user: null };
  if (!row.user || !row.roleCode) return null;
  return { session, user: { ...row.user, roleCode: row.roleCode,
    rolePermissions: rows.flatMap(r => r.grant === null ? [] : [r.grant]),
    overrides: rows.flatMap(r => r.effect === null || r.code === null ? [] : [{ permissionCode: r.code, effect: r.effect }]) } };
}

export function authTransaction(tx: DatabaseTransaction): AuthTransaction {
  async function readUser(row: typeof users.$inferSelect | undefined): Promise<AuthUser | null> {
    if (!row) return null;
    const [role] = await tx.select().from(roles).where(eq(roles.id, row.roleId)).limit(1).for('update');
    if (!role) return null;
    const grants = await tx.select({ permissionCode: rolePermissions.permissionCode })
      .from(rolePermissions).where(eq(rolePermissions.roleId, row.roleId)).for('update');
    const overrides = await tx.select({ permissionCode: userPermissionOverrides.permissionCode, effect: userPermissionOverrides.effect })
      .from(userPermissionOverrides).where(eq(userPermissionOverrides.userId, row.id)).for('update');
    return { ...row, roleCode: role.code, rolePermissions: grants.map(g => g.permissionCode), overrides };
  }

  return {
    sessionSnapshot: hash => sessionSnapshot(tx, hash),
    readSnapshot: (hash, permission) => permissionReader(tx)(hash, permission, false),
    async findUserByUsername(normalizedUsername) {
      const [row] = await tx.select().from(users).where(eq(users.usernameNormalized, normalizedUsername)).limit(1).for('update');
      return readUser(row);
    },
    async getUser(userId) {
      const [row] = await tx.select().from(users).where(eq(users.id, userId)).limit(1).for('update');
      return readUser(row);
    },
    async getSession(tokenHash) {
      const [row] = await tx.select().from(sessions).where(eq(sessions.tokenHash, tokenHash)).limit(1).for('update');
      return row ? readSession(row) : null;
    },
    async insertSession(session) {
      await tx.insert(sessions).values({
        ...session,
        authenticatedAt: session.authenticatedAt ? sqlUtc(session.authenticatedAt) : null,
        absoluteExpiresAt: session.absoluteExpiresAt ? sqlUtc(session.absoluteExpiresAt) : null,
        createdAt: sqlUtc(session.createdAt), lastActivityAt: sqlUtc(session.lastActivityAt),
        expiresAt: sqlUtc(session.expiresAt), revokedAt: session.revokedAt ? sqlUtc(session.revokedAt) : null,
      });
    },
    async revokeSession(sessionId, now) {
      await tx.update(sessions).set({ revokedAt: sqlUtc(now), version: sql`${sessions.version} + 1` })
        .where(and(eq(sessions.id, sessionId), isNull(sessions.revokedAt)));
    },
    async revokeUserSessions(userId, now) {
      await tx.update(sessions).set({ revokedAt: sqlUtc(now), version: sql`${sessions.version} + 1` })
        .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)));
    },
    async updatePassword(userId, expectedAuthVersion, passwordHash, now) {
      const [result] = await tx.update(users).set({ passwordHash, mustChangePassword: false,
        authVersion: sql`${users.authVersion} + 1`, updatedAt: sqlUtc(now) })
        .where(and(eq(users.id, userId), eq(users.authVersion, expectedAuthVersion), eq(users.accountStatus, 'active')));
      return result.affectedRows === 1;
    },
    async touchSession(sessionId, expectedVersion, now, expiresAt) {
      const [result] = await tx.update(sessions).set({ lastActivityAt: sqlUtc(now), expiresAt: sqlUtc(expiresAt),
        version: sql`${sessions.version} + 1` })
        .where(and(eq(sessions.id, sessionId), eq(sessions.version, expectedVersion), isNull(sessions.revokedAt)));
      return result.affectedRows === 1;
    },
    async consumeThrottle(keys, now, limit, windowMs) {
      let allowed = true;
      const ordered = [...new Map(keys.map(key => [key.toString('hex'), key])).values()].sort(Buffer.compare);
      for (const key of ordered) {
        // Materialize the unique key first; no reliance on a lock covering a missing row.
        await tx.insert(authThrottles).values({ counterKey: key, windowStartedAt: sqlUtc(now),
          expiresAt: sqlUtc(new Date(now.getTime() + windowMs)), updatedAt: sqlUtc(now), attempts: 0 })
          .onDuplicateKeyUpdate({ set: { counterKey: sql`${authThrottles.counterKey}` } });
        const [row] = await tx.select().from(authThrottles).where(eq(authThrottles.counterKey, key)).limit(1).for('update');
        if (!row) throw new Error('Authentication counter unavailable.');
        // Apply a shorter policy to existing windows without extending an earlier expiry.
        const effectiveExpiry = new Date(Math.min(readUtc(row.expiresAt).getTime(), readUtc(row.windowStartedAt).getTime() + windowMs));
        const reset = now.getTime() >= effectiveExpiry.getTime();
        const attempts = reset ? 1 : Math.min(row.attempts + 1, 4_294_967_295);
        const expires = reset ? new Date(now.getTime() + windowMs) : effectiveExpiry;
        const blocked = attempts > limit;
        await tx.update(authThrottles).set({ attempts, updatedAt: sqlUtc(now),
          windowStartedAt: reset ? sqlUtc(now) : row.windowStartedAt,
          expiresAt: sqlUtc(expires), blockedUntil: blocked ? sqlUtc(expires) : null,
        }).where(eq(authThrottles.counterKey, key));
        if (blocked) allowed = false;
      }
      return allowed;
    },
    appendAudit: event => appendAuditEvents(tx, [event]),
  };
}

export function createAuthStore(connection: DatabaseConnection): AuthStore {
  return {
    sessionSnapshot: hash => sessionSnapshot(connection.db, hash),
    transaction: work => connection.transaction(tx => work(authTransaction(tx))),
  };
}
