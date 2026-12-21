import { and, asc, eq, sql } from 'drizzle-orm';
import { snapshotProjector } from '../../core/database/snapshot-row.ts';
import { authThrottles, users } from '../../../database/schema/auth.ts';
import { roles } from '../../../database/schema/permissions.ts';
import type { DatabaseConnection, DatabaseTransaction } from '../../core/database/connection.ts';
import { appendAuditEvents, authTransaction, sqlUtc } from '../auth/repository.ts';
import type { ManagedRole, ManagedUser, UsersStore, UsersTransaction } from './store.ts';

type DirectoryRow = { kind: 'user'; body: ManagedUser } | { kind: 'role'; body: ManagedRole };
const project = snapshotProjector<DirectoryRow>();

const fields = { id: users.id, username: users.username, roleId: users.roleId, roleCode: roles.code,
  accountStatus: users.accountStatus, mustChangePassword: users.mustChangePassword, authVersion: users.authVersion };

function managed(row: Omit<ManagedUser, 'accountStatus'> & { accountStatus: string }): ManagedUser {
  if (row.accountStatus !== 'active' && row.accountStatus !== 'disabled') throw new Error('Invalid stored user state.');
  return { id: row.id, username: row.username, roleId: row.roleId, roleCode: row.roleCode,
    accountStatus: row.accountStatus, mustChangePassword: row.mustChangePassword, authVersion: row.authVersion };
}

function usersTransaction(tx: DatabaseTransaction): UsersTransaction {
  return {
    ...authTransaction(tx),
    appendListAudit: (accounts, roles) => appendAuditEvents(tx, [accounts, roles]),
    async clearReauthThrottle(key) {
      await tx.delete(authThrottles).where(eq(authThrottles.counterKey, key));
    },
    async listUsers(cursor, limit) {
      // Independent limits keep every available role even on an empty user page.
      const accounts = sql`(${project('user', fields)} FROM ${users} INNER JOIN ${roles} ON ${roles.id} = ${users.roleId}
        ${cursor ? sql`WHERE ${users.id} > ${cursor}` : sql.empty()} ORDER BY ${users.id} ASC LIMIT ${limit})`;
      const options = sql`(${project('role', { id: roles.id, code: roles.code, name: roles.name })}
        FROM ${roles} ORDER BY ${roles.code} ASC LIMIT 100)`;
      const rows = await tx.select({ kind: sql<string>`directory.kind`, body: sql<string>`directory.body` })
        .from(sql`(${accounts} UNION ALL ${options}) AS directory`);
      const page: ManagedUser[] = [], choices: ManagedRole[] = [];
      for (const row of rows) {
        const item = { kind: row.kind, body: JSON.parse(row.body) } as DirectoryRow;
        if (item.kind === 'user') page.push(managed({ ...item.body, mustChangePassword: Boolean(item.body.mustChangePassword) }));
        else if (item.kind === 'role') choices.push(item.body);
        else throw new Error('Invalid directory row.');
      }
      // UNION ALL has no ordering guarantee. Both keys are unique ASCII binary.
      page.sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
      choices.sort((a, b) => a.code < b.code ? -1 : a.code > b.code ? 1 : 0);
      return { users: page, roles: choices };
    },
    async listRoles() {
      return tx.select({ id: roles.id, code: roles.code, name: roles.name }).from(roles).orderBy(asc(roles.code)).limit(100);
    },
    async getManagedUser(userId) {
      const [row] = await tx.select(fields).from(users).innerJoin(roles, eq(roles.id, users.roleId))
        .where(eq(users.id, userId)).limit(1).for('update');
      return row ? managed(row) : null;
    },
    async getRole(roleId) {
      const [role] = await tx.select({ id: roles.id, code: roles.code, name: roles.name }).from(roles)
        .where(eq(roles.id, roleId)).limit(1).for('update');
      return role ?? null;
    },
    async insertUser(input) {
      await tx.insert(users).values({ id: input.id, username: input.username, roleId: input.roleId,
        passwordHash: input.passwordHash, accountStatus: 'active', mustChangePassword: true,
        authVersion: 1, createdAt: sqlUtc(input.now), updatedAt: sqlUtc(input.now) });
    },
    async assignRole(userId, expectedAuthVersion, roleId, now) {
      const [result] = await tx.update(users).set({ roleId, authVersion: sql`${users.authVersion} + 1`, updatedAt: sqlUtc(now) })
        .where(and(eq(users.id, userId), eq(users.authVersion, expectedAuthVersion)));
      return result.affectedRows === 1;
    },
    async disableUser(userId, expectedAuthVersion, now) {
      const [result] = await tx.update(users).set({ accountStatus: 'disabled', authVersion: sql`${users.authVersion} + 1`, updatedAt: sqlUtc(now) })
        .where(and(eq(users.id, userId), eq(users.authVersion, expectedAuthVersion), eq(users.accountStatus, 'active')));
      return result.affectedRows === 1;
    },
    async resetPassword(userId, expectedAuthVersion, passwordHash, now) {
      const [result] = await tx.update(users).set({ passwordHash, mustChangePassword: true,
        authVersion: sql`${users.authVersion} + 1`, updatedAt: sqlUtc(now) })
        .where(and(eq(users.id, userId), eq(users.authVersion, expectedAuthVersion)));
      return result.affectedRows === 1;
    },
  };
}

export function createUsersStore(connection: DatabaseConnection): UsersStore {
  return { transaction: work => connection.transaction(tx => work(usersTransaction(tx))) };
}
