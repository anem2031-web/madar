import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { expect, test } from 'vitest';
import { initialRolePermissions, leaveTypePermissions } from '../../../../shared/permissions/catalog.ts';

test('0011 grants only the three leave permissions and preserves explicit denials', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(`
      CREATE TABLE permissions(code TEXT PRIMARY KEY);
      CREATE TABLE roles(id TEXT PRIMARY KEY, code TEXT);
      CREATE TABLE role_permissions(role_id TEXT,permission_code TEXT REFERENCES permissions(code),PRIMARY KEY(role_id,permission_code));
      CREATE TABLE user_permission_overrides(user_id TEXT,permission_code TEXT REFERENCES permissions(code),effect TEXT,updated_at TEXT,PRIMARY KEY(user_id,permission_code));
      INSERT INTO roles VALUES ('a','system_admin'),('h','hr'),('x','other');
      INSERT INTO permissions VALUES ('settings.manage');
      INSERT INTO user_permission_overrides VALUES ('u','settings.manage','deny','old'),('v','settings.manage','grant','old');
    `);
    db.exec(readFileSync('database/migrations/0011_leave_type_permissions.sql','utf8'));
    const roles = db.prepare('SELECT role_id,permission_code FROM role_permissions').all();
    expect(roles).toHaveLength(6);
    for (const [id,role] of [['a','system_admin'],['h','hr']] as const) {
      expect(roles.filter(r=>r.role_id===id).map(r=>r.permission_code).sort()).toEqual(
        initialRolePermissions[role].filter(code=>code.startsWith('leave.types.')).sort());
    }
    expect(db.prepare("SELECT * FROM user_permission_overrides WHERE permission_code <> 'settings.manage' ORDER BY permission_code").all())
      .toEqual([...leaveTypePermissions].sort().map(code=>({user_id:'u',permission_code:code,effect:'deny',updated_at:'old'})));
  } finally { db.close(); }
});
