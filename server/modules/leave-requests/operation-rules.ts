import {and,eq,desc} from 'drizzle-orm';
import {policies,leaveTypeDefinitions as definitions,roles} from '../../../database/schema/index.ts';
import {types,permits,isAbsence,gross,money,type Write,type Options,type Setting,type Category,type Wage} from '../../../shared/annual-leave/operations.ts';
import {rights} from '../../../shared/annual-leave/workflow.ts';
import type {DatabaseTransaction as Tx} from '../../core/database/connection.ts';
import {valid} from '../annual-leave/engine.ts';
export class Rule extends Error {}
export function check(ok:unknown,code='invalid'):asserts ok{if(!ok)throw new Rule(code)}
export const note=(s:string)=>typeof s==='string'&&s.trim().length>0&&s.length<=500&&!/[\x00-\x1f]/.test(s);
export const fileRight=(k:Category)=>k==='annual'?rights.submit:k==='permit'?permits.filePermit:isAbsence(k)?permits.fileAbsence:permits.fileLeave;
export const approval=(k:Category)=>k==='annual'?rights.approve:k==='permit'?permits.approvePermit:isAbsence(k)?permits.approveAbsence:permits.approveOther;
export function validateWage(w:Wage,month:string){
  check(valid(month+'-01')&&typeof month==='string'&&w&&Array.isArray(w.extras)&&w.extras.length<=30);
  const names=new Set<string>();
  for(const x of w.extras){
    check(x&&note(x.name)&&x.name.length<=80&&money(x.amount)>0);
    const key=x.name.trim().toLowerCase();check(!names.has(key));names.add(key);
  }
  check(money(w.basic)>0&&gross(w)<=99999999999);
  return {basic:w.basic,housing:w.housing,transport:w.transport,extras:w.extras.map(x=>({name:x.name.trim(),amount:x.amount}))};
}
export function overage(o:Options,duration:number,used:number,count:number){
  if(o.times!==null&&count>=o.times)return duration;
  return Math.max(0,duration-(o.perRequest??Infinity),duration-Math.max(0,(o.perMonth??Infinity)-used));
}
export async function settings(tx:Tx,lock=false){
  const list:Setting[]=[];
  for(const kind of types){
    const q=tx.select({config:policies.config}).from(policies).where(eq(policies.kind,kind)).orderBy(desc(policies.revision)).limit(1);
    const [r]=await (lock?q.for('update'):q);if(r)list.push(r.config);
  }
  return list;
}
export async function configure(tx:Tx,c:Extract<Write,{op:'configure'}>,actorId:string,at:string){
  const o=c.options;
  check(o&&types.includes(o.kind)&&typeof o.enabled==='boolean'&&['block','warn','refer'].includes(o.mode));
  const {kind,roleId,enabled,perRequest,perMonth,times,mode,definitionId}=o;
  const list=await settings(tx,true);
  check((list.find(x=>x.kind===kind)?.revision??0)===c.revision,'stale');
  check((await tx.select().from(roles).where(eq(roles.id,roleId))).length);
  const revision=c.revision+1;
  let config:Setting={kind,roleId,enabled,perRequest,perMonth,times,mode,definitionId,revision,
    version:0,name:'',nameEn:'',proof:false,percent:'0',maximum:null};
  if(kind==='permit'){
    check(definitionId===null&&[perRequest,perMonth,times].every(x=>x===null||(Number.isInteger(x)&&x>0&&x<=44640)));
  }else{
    check(definitionId&&perRequest===null&&perMonth===null&&times===null);
    check(!enabled||!list.some(x=>x.kind!==kind&&x.enabled&&x.definitionId===definitionId),'duplicate');
    const [d]=await tx.select().from(definitions).where(and(eq(definitions.id,definitionId),eq(definitions.version,c.version))).for('update');
    check(d,'stale');const p=d.policyJson;
    check(p.payMode===(isAbsence(kind)?'deduction':kind)&&p.balanceEffect==='none'&&p.durationUnit==='days'&&p.requiresApproval,'policy');
    const percent=kind==='partial'?Number(p.payPercentage):0;
    check(kind!=='partial'||(percent>0&&percent<100),'policy');
    config={...config,name:d.name,nameEn:d.nameEn,version:d.version,proof:p.requiresEvidence,
      percent:String(percent),maximum:p.maximumDuration===null?null:Number(p.maximumDuration)};
  }
  await tx.insert(policies).values({kind,roleId,definitionId,revision,actorId,at,config});
  return {id:definitionId??roleId,number:''};
}
