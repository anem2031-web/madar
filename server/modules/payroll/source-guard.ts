import {eq,sql} from 'drizzle-orm';
import {sourceGuard} from '../../../database/schema/payroll-review.ts';
import type {DatabaseTransaction} from '../../core/database/connection.ts';
import {ensure} from './calculation.ts';

// Every source writer increments the same row inside its own transaction.
// A locking read can be newer than the transaction snapshot on TiDB.
export async function touchSources(tx:DatabaseTransaction){
  const [info]=await tx.update(sourceGuard).set({version:sql`${sourceGuard.version}+1`}).where(eq(sourceGuard.id,1));
  ensure(info.affectedRows===1,'setup');
}
export async function lockSources(tx:DatabaseTransaction){
  const query=()=>tx.select().from(sourceGuard).where(eq(sourceGuard.id,1));
  const [snapshot]=await query();
  const [latest]=await query().for('update');
  ensure(snapshot&&latest&&snapshot.version===latest.version,'stale');
}
