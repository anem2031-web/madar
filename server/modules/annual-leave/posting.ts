import {randomUUID} from 'node:crypto';
import {annualEntries} from '../../../database/schema/index.ts';
import type {DatabaseConnection} from '../../core/database/connection.ts';
import {executeWriteOperation} from '../../core/write-operations/service.ts';
import {writeOperationsTransaction} from '../../core/write-operations/repository.ts';
import {authTransaction,sqlUtc} from '../auth/repository.ts';
import {isRequestId} from '../../../shared/errors/contracts.ts';
import {snapshot} from './repository.ts';
import {stop} from './engine.ts';
import {due,openingEntries,statement} from './ledger.ts';

// Internal transaction only. No scheduler, user endpoint or implicit production identity.
export function postDue(db:DatabaseConnection,secret:string,actor:{id:string;roleId:string;roleCode:string},
  employeeId:string,operationId:string,now:Date){
  return db.transaction(async tx=>{
    const result=await executeWriteOperation(writeOperationsTransaction(tx),{
      actorUserId:actor.id,operationId,operationCode:'leave_config.posting',input:{employeeId},now,
      readResponse(raw){
        const r=raw as {id:string};
        if(!isRequestId(r?.id))throw Error('Invalid receipt');
        return r;
      },
      async execute(){
        const {s,entries,clock,revision}=await snapshot(tx,employeeId,now,secret,true);
        if(!clock.day)stop('gap');
        statement(s,entries,s.today);
        const rows=[...(entries.some(e=>e.kind==='opening')?[]:openingEntries(s)),...due(s,entries,s.today)];
        const values=rows.map(({year,from,through,amount,...row})=>({...row,id:randomUUID(),employeeId,
          numerator:String(amount.n),denominator:String(amount.d),details:{year,from,through,revision},actorId:actor.id,at:sqlUtc(now)}));
        if(values.length)await tx.insert(annualEntries).values(values);
        return {id:values.at(-1)?.id??entries[0].id};
      }
    });
    await authTransaction(tx).appendAudit({eventId:randomUUID(),requestId:operationId,occurredAt:now,module:'leave_config',
      action:result.replayed?'leave_config.replay':'leave_config.posting',actorUserId:actor.id,actorRoleId:actor.roleId,
      actorRoleCode:actor.roleCode,entityId:result.value.id,result:'success',reasonCode:null,metadata:{operationId,replayed:result.replayed}});
    return result;
  });
}
