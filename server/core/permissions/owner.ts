import { sql } from 'drizzle-orm';
import type { DatabaseConnection } from '../database/connection.ts';

// One connected database per server process. Never resolve ownership from login input.
let ownerId: string | undefined;

export async function bindOwner(database: DatabaseConnection) {
  if (ownerId) throw new Error('Owner already bound');
  // Delivery can leave the same bootstrap event in both tables.
  const [rows] = await database.db.execute(sql`
    SELECT DISTINCT u.id FROM users u
    JOIN (
      SELECT entity_id FROM audit_events WHERE module='auth' AND action='auth.bootstrap_admin'
        AND result='success' AND actor_user_id IS NULL
      UNION
      SELECT entity_id FROM audit_outbox WHERE module='auth' AND action='auth.bootstrap_admin'
        AND result='success' AND actor_user_id IS NULL
    ) origin ON origin.entity_id=u.id
    WHERE u.username='ADMIN' LIMIT 2
  `);
  if (!Array.isArray(rows) || rows.length !== 1) return false;
  const id = (rows[0] as {id?: unknown}).id;
  if (typeof id !== 'string' || !id) return false;
  ownerId = id;
  return true;
}

export function isOwner(id: string) {
  return ownerId !== undefined && id === ownerId;
}
