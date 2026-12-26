import { and, eq, getTableColumns, gte, lt, lte, sql } from 'drizzle-orm';
import { annualPolicies, branches, configHistory as history, employees, holidays, holidayExceptions,
  leaveTypeDefinitions as definitions, operationalDayVersions as versions, users } from '../../../database/schema/index.ts';
import {routingKeys,type RoutingGroup} from '../../../shared/leave-configuration/contracts.ts';
import type { AuditLine, Command, ConfigView, Definition, Query } from '../../../shared/leave-configuration/contracts.ts';
import type { DatabaseTransaction } from '../../core/database/connection.ts';
import { snapshotProjector } from '../../core/database/snapshot-row.ts';
import { resolveWorkday } from '../../core/operational-day/timeline.ts';
import { clockRows, type ClockRow } from '../time-settings/clock-rows.ts';
import { readVersion } from '../time-settings/repository.ts';
import { fail } from './validation.ts';

type DefinitionSource = Pick<typeof definitions.$inferSelect, 'id' | 'name' | 'nameEn' | 'version' | 'policyJson'>;
type Row =
  | ClockRow
  | {kind:'latest'; body:{revision:number}}
  | {kind:'definition'; body:DefinitionSource}
  | {kind:'annual'; body:typeof annualPolicies.$inferSelect}
  | {kind:'branch'; body:ConfigView['branches'][number]}
  | {kind:'holiday'; body:typeof holidays.$inferSelect}
  | {kind:'coverage'; body:typeof versions.$inferSelect}
  | {kind:'impact'; body:{affected:number; dependent:number; reserved:number}}
  | {kind:'history'; body:Omit<AuditLine,'before'|'after'|'group'> & {before:unknown; after:unknown}};

const project=snapshotProjector<Row>();
export const definitionFields={id:definitions.id,name:definitions.name,nameEn:definitions.nameEn,
  version:definitions.version,policyJson:definitions.policyJson};

export function projectDefinition(d:DefinitionSource):Definition {
  const p=d.policyJson;
  return {id:d.id,name:d.name,nameEn:d.nameEn,version:d.version,annual:p.annualEntitlementDays,
    senior:p.annualEntitlementAfterFiveYearsDays,eligible:p.balanceEffect==='annual'&&p.durationUnit==='days'&&p.payMode==='paid'
    && Number(p.annualEntitlementDays)>=21 && Number(p.annualEntitlementAfterFiveYearsDays)>=30
    && !p.includeWorkerCosts && !p.repeatIncludeWorkerCosts && p.requiresApproval};
}

function historyRows(q:Query,exceptions:boolean){
  const fields=project('history',{revision:history.revision,kind:history.kind,at:history.at,by:users.username,
    reason:history.reason,before:history.before,after:history.after});
  const predicate=and(eq(history.section,q.section),q.before?lt(history.revision,q.before):undefined,
    q.userId?eq(history.entityId,q.userId):undefined,
    q.section==='holidays'&&!exceptions?eq(history.kind,'holiday'):undefined);
  return sql`(${fields} FROM ${history} INNER JOIN ${users} ON ${eq(history.actorId,users.id)}
    WHERE ${predicate} ORDER BY ${history.revision} DESC LIMIT 26)`;
}

function holidayImpact(c:Extract<Command,{kind:'holiday'}>){
  const h=c.holiday;
  const scope=h.branchId?eq(employees.branchId,h.branchId):undefined;
  const replacement=and(scope,gte(holidayExceptions.replacement,h.start),lte(holidayExceptions.replacement,h.end));
  return project('impact',{
    affected:sql`(SELECT COUNT(*) FROM ${employees} ${scope?sql`WHERE ${scope}`:sql.empty()})`,
    dependent:c.id?sql`(SELECT COUNT(*) FROM ${holidayExceptions} WHERE ${eq(holidayExceptions.holidayId,c.id)})`:sql`0`,
    reserved:sql`EXISTS(SELECT 1 FROM ${holidayExceptions} INNER JOIN ${employees}
      ON ${eq(employees.id,holidayExceptions.employeeId)} WHERE ${replacement})`,
  });
}

function label(value:unknown) {
  if(!value||typeof value!=='object')return null;
  const obj=value as Record<string,unknown>;
  const definition=obj.definition as {name?:string}|undefined;
  const name=definition?[definition.name,obj.effective].filter(Boolean).join(' · '):obj.label??obj.name??obj.original;
  return typeof name==='string'?name:null;
}

export async function configurationSnapshot(tx:DatabaseTransaction,q:Query,now:Date,exceptions:boolean,c?:Command,writing=false){
  const parts=clockRows(now,false);
  parts.push(sql`(${project('latest',{revision:history.revision})} FROM ${history} ORDER BY ${history.revision} DESC LIMIT 1)`);
  if(!c && q.search===undefined)parts.push(historyRows(q,exceptions));
  if(q.section==='annual'){
    // On writes the definitions must be read with a current lock, never from this snapshot.
    if(!writing)parts.push(sql`${project('definition',definitionFields)} FROM ${definitions}`);
    parts.push(sql`${project('annual',getTableColumns(annualPolicies))} FROM ${annualPolicies}`);
  }
  if(q.section==='holidays'){
    parts.push(sql`${project('branch',{id:branches.id,name:branches.name,nameEn:branches.nameEn})} FROM ${branches}`,
      sql`${project('holiday',getTableColumns(holidays))} FROM ${holidays}`);
    if(c?.kind==='holiday'){
      parts.push(holidayImpact(c),sql`(${project('coverage',getTableColumns(versions))} FROM ${versions}
        WHERE ${lte(versions.effectiveDate,c.holiday.start)}
        ORDER BY ${versions.effectiveDate} DESC, ${versions.revision} DESC LIMIT 1)`);
    }
  }
  const rows=await tx.select({kind:sql<string>`config_rows.kind`,body:sql<string>`config_rows.body`})
    .from(sql`(${sql.join(parts,sql` UNION ALL `)}) AS config_rows`);
  const v:ConfigView={section:q.section,revision:0,clockRevision:0,today:null,people:[],candidates:[],roles:[],
    routing:null,definitions:[],annual:[],branches:[],holidays:[],exceptions:[],links:[],history:[],more:false};
  const clock: (typeof versions.$inferSelect)[]=[];
  let covered=c?.kind!=='holiday',affected=0,dependent=0;
  for(const raw of rows){
    const row={kind:raw.kind,body:JSON.parse(raw.body)} as Row;
    switch(row.kind){
      case 'revision': v.clockRevision=row.body.revision;break;
      case 'clock': clock.push(row.body);break;
      case 'latest': v.revision=row.body.revision;break;
      case 'definition':
        if(row.body.policyJson.balanceEffect==='annual')v.definitions.push(projectDefinition(row.body));
        break;
      case 'annual': v.annual.push({...row.body,cancelled:Boolean(row.body.cancelled)});break;
      case 'branch': v.branches.push(row.body);break;
      case 'holiday': v.holidays.push(row.body);break;
      case 'impact':
        if(row.body.reserved)fail('reservedReplacement');
        affected=row.body.affected; dependent=row.body.dependent; break;
      case 'coverage': readVersion(row.body);covered=true;break;
      case 'history':{
        const r=row.body;
        const after=r.after;
        const group=r.kind==='routing'&&after&&typeof after==='object'
          ?(Object.keys(routingKeys) as RoutingGroup[]).find(g=>Object.keys(after).length===routingKeys[g].length&&routingKeys[g].every(k=>Object.hasOwn(after,k)))
          :undefined;
        v.history.push({...r,group,at:r.at.replace(' ','T')+'Z',before:label(r.before),after:label(r.after)});
        break;
      }
      default: throw new Error('Unexpected configuration row.');
    }
  }
  if(!Number.isSafeInteger(v.clockRevision)||v.clockRevision<0||v.clockRevision>0xffff_ffff)
    throw new Error('Invalid clock revision.');
  const compare=(a:string,b:string)=>a<b?-1:a>b?1:0;
  // UNION ALL has no implicit order. Both the UI cursor and the signed preview require stable ordering.
  v.definitions.sort((a,b)=>compare(a.id,b.id));
  v.annual.sort((a,b)=>b.version-a.version||compare(a.id,b.id));
  v.branches.sort((a,b)=>compare(a.id,b.id));
  v.holidays.sort((a,b)=>compare(b.start,a.start)||compare(a.id,b.id));
  v.history.sort((a,b)=>b.revision-a.revision);
  v.more=v.history.length>25;
  if(v.more)v.history.length=25;
  clock.sort((a,b)=>compare(b.effectiveDate,a.effectiveDate));
  const state=await resolveWorkday({
    async getEffectiveVersion(date){
      const row=clock.find(r=>r.effectiveDate<=date);
      return row?readVersion(row):null;
    },
    async getNextVersion(){return null;}
  },v.clockRevision,now);
  v.today=state.workday;
  return {view:v,covered,affected,dependent};
}
