import {randomUUID} from 'node:crypto';
import {eq} from 'drizzle-orm';
import {annualEntries,requestSteps,leaveRequests,cases} from '../../../database/schema/index.ts';
import {activePolicy} from '../../../shared/leave-configuration/contracts.ts';
import type {AuthUser} from '../auth/store.ts';
import {sqlUtc} from '../auth/repository.ts';
import type {DatabaseTransaction as Tx} from '../../core/database/connection.ts';
import type {snapshot} from '../annual-leave/repository.ts';
import {preview} from '../annual-leave/engine.ts';
import {statement,openingEntries} from '../annual-leave/ledger.ts';
import {Days} from '../annual-leave/math.ts';
import {annualCoverage} from '../annual-leave/coverage.ts';
import {allocate,total} from './policy.ts';
import {held} from './records.ts';
import {referAnnualShortfall} from '../settlements/annual.ts';
import {check} from './operation-rules.ts';
type Context=Awaited<ReturnType<typeof snapshot>>;
export async function adjust(tx:Tx,x:Context,c:typeof cases.$inferSelect,user:AuthUser,now:Date,operationId:string,commit:boolean){
  const {s,entries,requests}=x;
  const original=requests.find(r=>r.request.id===c.annualId);
  check(original&&original.request.state==='approved'&&original.request.revision===c.base,'stale');
  const {step,request:r}=original;
  const {start,end,employeeId}=c,cancel=c.action==='cancel';
  const policy=activePolicy(s.policies,start);
  check(cancel||policy,'policy');
  const restored=step.allocations.map((p,part)=>({kind:'restored',effective:s.today,source:c.id,part,year:p.year,
    from:r.start,through:r.end,amount:new Days(BigInt(p.n),BigInt(p.d))}));
  const available=statement(s,entries,s.today).add(total(step.allocations));
  const holds=held(requests),otherHolds=total(holds),free=available.add(otherHolds.scale(-1));
  const calc=cancel?{...step.calculation,extension:0,days:0,detail:[],possible:'0.00',shortfall:'0.00'}:
    preview({...s,routing:{...s.routing,retro:'unlimited'}},start,end,free,free);
  if(!commit)return calc;
  check(calc.days===c.data.quantity&&calc.extension===c.data.extension,'stale');
  const parts=cancel?[]:allocate(s,[...entries,...restored],holds,annualCoverage(calc.days,available,otherHolds).covered);
  const revision=r.revision+1,actorId=user.id,at=sqlUtc(now),requestId=r.id;
  await tx.update(leaveRequests).set({state:cancel?'cancelled':'approved',start,end,days:calc.days,revision,
    policyId:cancel?r.policyId:policy!.id,evidence:cancel?r.evidence:policy!.rules.evidence}).where(eq(leaveRequests.id,requestId));
  await tx.insert(requestSteps).values({requestId,revision,actorId,at,action:'approve',roleId:user.roleId,
    calculation:calc,allocations:parts,basis:x.revision,note:c.number});
  const usage=parts.map((p,part)=>({kind:'used',source:c.id,part,effective:s.today,year:p.year,from:start,through:end,amount:new Days(-BigInt(p.n),BigInt(p.d))}));
  const changes=[...restored,...usage];
  if(changes.length){
    if(!entries.some(e=>e.kind==='opening'))changes.unshift(...openingEntries(s));
    await tx.insert(annualEntries).values(changes.map(p=>({employeeId,id:randomUUID(),actorId,at,kind:p.kind,
      source:p.source,part:p.part,effective:p.effective,numerator:String(p.amount.n),denominator:String(p.amount.d),
      details:{from:p.from,through:p.through,year:p.year,revision:x.revision}})));
  }
  await referAnnualShortfall(tx,{requestId,revision,actor:{id:actorId,roleId:user.roleId,roleCode:user.roleCode},
    now,operationId,balanceBeforeConsumption:available,otherHolds});
  return calc;
}
