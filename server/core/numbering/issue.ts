import {randomUUID} from 'node:crypto';
import {and,eq} from 'drizzle-orm';
import {numberingSeries,numberingCounters,numberingIssuances} from '../../../database/schema/numbering.ts';
import {numberingFormat,numberingPaddingWidth} from '../../../shared/numbering/settings.ts';
import type {DatabaseTransaction} from '../database/connection.ts';
import {sqlUtc} from '../../modules/auth/repository.ts';
import {NumberingFault} from './errors.ts';
import {calendarYearInRiyadh} from './formatter.ts';

type Issue = {prefix:'Hrm'|'Set'|'Lev'|'Pay'|'Slp'; actorId:string; operationId:string; now:Date; targetId:string; payloadHash:Buffer};

// Called only inside the business transaction after authorization and receipt reservation.
export async function issueNumber(tx:DatabaseTransaction,input:Issue){
  const {prefix,actorId,operationId,now,targetId,payloadHash}=input;
  const [series]=await tx.select().from(numberingSeries).where(eq(numberingSeries.prefix,prefix)).for('update');
  if(!series?.enabled || series.format!==numberingFormat || series.paddingWidth!==numberingPaddingWidth ||
    !['annual','continuous'].includes(series.resetPolicy)) throw new NumberingFault('NUMBERING_UNAVAILABLE');
  const year=String(calendarYearInRiyadh(now));
  const periodKey=series.resetPolicy==='annual'?year:'ALL';
  const seriesId=series.id;
  const where=and(eq(numberingCounters.seriesId,seriesId),eq(numberingCounters.periodKey,periodKey));
  const [counter]=await tx.select().from(numberingCounters).where(where).for('update');
  const sequenceValue=(counter?.lastValue??0n)+1n;
  if(sequenceValue>18446744073709551615n)throw new NumberingFault('NUMBERING_UNAVAILABLE');
  if(counter)await tx.update(numberingCounters).set({lastValue:sequenceValue}).where(where);
  else await tx.insert(numberingCounters).values({seriesId,periodKey,lastValue:sequenceValue});
  const formattedNumber=[prefix,year,String(sequenceValue).padStart(series.paddingWidth,'0')].join('-');
  const id=randomUUID();
  const targetModule=({Hrm:'personnel',Set:'settlements',Lev:'leave_requests',Pay:'payroll',Slp:'payroll_slips'} as const)[prefix];
  await tx.insert(numberingIssuances).values({id,seriesId,periodKey,sequenceValue,formattedNumber,
    configSnapshot:{code:series.code,prefix,format:series.format,paddingWidth:series.paddingWidth,
      resetPolicy:series.resetPolicy,version:series.version},
    issuedAt:sqlUtc(now),actorUserId:actorId,actionKey:targetModule+'.issue',requestKey:operationId,
    payloadHash,targetModule,targetId});
  return {id,formattedNumber};
}
