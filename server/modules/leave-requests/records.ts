import {and,eq,desc,inArray} from 'drizzle-orm';
import {leaveRequests as requests,requestSteps as steps,numberingIssuances as numbers} from '../../../database/schema/index.ts';
import type {DatabaseTransaction as Tx} from '../../core/database/connection.ts';
export async function records(tx:Tx,employeeId:string,lock:boolean,all=false){
  const q=tx.select({request:requests,step:steps,number:numbers.formattedNumber}).from(requests)
    .innerJoin(steps,and(eq(steps.requestId,requests.id),eq(steps.revision,requests.revision)))
    .innerJoin(numbers,eq(numbers.id,requests.issuanceId))
    .where(and(eq(requests.employeeId,employeeId),all?undefined:inArray(requests.state,['pending','returned','approved'])))
    .orderBy(desc(requests.submittedAt),desc(requests.id));
  return lock?q.for('update'):q;
}
export type RecordRow=Awaited<ReturnType<typeof records>>[number];
export function held(rows:RecordRow[],except?:string){
  return rows.filter(x=>x.request.id!==except&&['pending','returned'].includes(x.request.state)).flatMap(x=>x.step.allocations);
}
