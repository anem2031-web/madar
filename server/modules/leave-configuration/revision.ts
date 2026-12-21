import { desc } from 'drizzle-orm';
import { configHistory } from '../../../database/schema/leave-configuration.ts';
import type { DatabaseTransaction } from '../../core/database/connection.ts';
import { InvalidConfiguration } from './validation.ts';

// Only raised before any domain write. The receipt service cancels the empty reservation
// before this reaches the guard, so we can commit just the denial instead of discarding a connection.
export class RevisionConflict extends InvalidConfiguration {
  constructor(reason:'busy'|'stale'){super(reason);}
}

function lockUnavailable(error:unknown){
  for(let depth=0;depth<6&&error&&typeof error==='object';depth++){
    const e=error as {errno?:number;code?:string;cause?:unknown};
    if(e.errno===3572||e.code==='ER_LOCK_NOWAIT')return true;
    error=e.cause;
  }
  return false;
}

export async function guardRevision(tx:DatabaseTransaction,current:number,expected:number|undefined,writing:boolean){
  if(expected!==undefined&&current!==expected)throw new RevisionConflict('stale');
  if(!writing)return;
  // A locked row means a writer is in progress, not that it necessarily committed.
  // On an empty history the primary key on revision still arbitrates first inserts.
  try{
    const [row]=await tx.select({revision:configHistory.revision}).from(configHistory)
      .orderBy(desc(configHistory.revision)).limit(1).for('update',{noWait:true});
    if((row?.revision??0)!==current)throw new RevisionConflict('stale');
  }catch(error){
    if(lockUnavailable(error))throw new RevisionConflict('busy');
    throw error;
  }
}
