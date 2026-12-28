import {randomUUID} from 'node:crypto';
import {describe,it,expect} from 'vitest';
import {leaveRequests,annualReferrals,settlements,numberingSeries,numberingCounters,numberingIssuances,auditOutbox} from '../../../database/schema/index.ts';
import type {DatabaseTransaction} from '../../core/database/connection.ts';
import {Days,zero} from '../annual-leave/math.ts';
import {annualCoverage} from '../annual-leave/coverage.ts';
import {referAnnualShortfall,referralPlan} from './annual.ts';

const days=Days.decimal;
function fixture(){
  const input={requestId:randomUUID(),revision:2,operationId:randomUUID(),now:new Date('2026-12-31T21:00:00Z'),
    actor:{id:randomUUID(),roleId:randomUUID(),roleCode:'hr'},balanceBeforeConsumption:days('7'),otherHolds:zero};
  const request={id:input.requestId,state:'approved',revision:2,days:10,employeeId:randomUUID(),start:'2027-01-01',end:'2027-01-10'};
  const series={id:randomUUID(),code:'SET',prefix:'Set',enabled:true,version:1,resetPolicy:'annual',format:'{PREFIX}-{YYYY}-{SEQ}',paddingWidth:4};
  const records=new Map<unknown,unknown[]>([[leaveRequests,[request]],[numberingSeries,[series]]]);
  const list=(key:unknown)=>records.get(key)??[];
  const tx={
    select:()=>({from:(key:unknown)=>({where:()=>{
      // Referral history is appended in revision order. The repository reads newest first.
      const query={orderBy:()=>query,limit:()=>query,for:()=>key===annualReferrals?list(key).slice(-1):list(key)};
      return query;
    }})}),
    insert:(key:unknown)=>({values:(row:unknown)=>records.set(key,list(key).concat(row))}),
    update:(key:unknown)=>({set:(fields:object)=>({where:()=>Object.assign(list(key)[0] as object,fields)})})
  };
  const run=()=>referAnnualShortfall(tx as unknown as DatabaseTransaction,input);
  return {input,request,series,records,list,run,tx};
}

describe('annual coverage and internal settlement referral',()=>{
  it.each([[7,'7','7.00','0.00'],[10,'7','7.00','3.00'],[5,'0','0.00','5.00'],[5,'-1','0.00','5.00'],
    [5,'10','5.00','0.00'],[5,'1.75','1.75','3.25']] as const)('%i days on %s',(n,b,c,s)=>{
    const result=annualCoverage(n,days(b));
    expect([result.covered.text(),result.shortfall.text()]).toEqual([c,s]);
  });
  it('subtracts other holds once and preserves exact fractions',()=>{
    expect(annualCoverage(7,days('7'),new Days(1n,3n)).shortfall).toEqual(new Days(1n,3n));
    expect(()=>annualCoverage(0,zero)).toThrow();
    expect(()=>annualCoverage(1,zero,days('-1'))).toThrow();
  });
  it('does not require a series or write a row for full coverage',async()=>{
    const f=fixture();f.request.days=7;f.series.enabled=false;
    expect(await f.run()).toBeNull();expect(f.records.size).toBe(2);
  });
  it('issues once, audits once and updates then closes the pending referral',async()=>{
    const f=fixture(),id=await f.run();
    expect(id).toBeTruthy();expect(await f.run()).toBe(id);
    expect(f.list(numberingIssuances)).toMatchObject([{formattedNumber:'Set-2027-0001',targetId:id}]);
    expect(f.list(settlements)).toMatchObject([{state:'pending',numerator:'3',denominator:'1'}]);
    expect(f.list(auditOutbox)).toMatchObject([{action:'leave_config.referral',entityId:id}]);
    for(const n of [9,10]){
      f.input.revision=++f.request.revision;
      f.input.operationId=randomUUID();
      f.input.balanceBeforeConsumption=days(String(n));
      expect(await f.run()).toBe(id);
      expect(f.list(settlements)).toMatchObject([{state:n===10?'closed':'pending',numerator:String(10-n)}]);
    }
    expect(f.list(annualReferrals)).toHaveLength(3);expect(f.list(numberingIssuances)).toHaveLength(1);
  });
  it('keeps the continuous counter and expands beyond four digits',async()=>{
    const f=fixture();f.series.resetPolicy='continuous';f.records.set(numberingCounters,[{lastValue:9999n}]);
    await f.run();expect(f.list(numberingIssuances)).toMatchObject([{periodKey:'ALL',formattedNumber:'Set-2027-10000'}]);
  });
  it('rejects stale or unapproved decisions and inconsistent replay',async()=>{
    const f=fixture();f.request.state='pending';await expect(f.run()).rejects.toThrow();
    f.request.state='approved';f.input.revision=1;await expect(f.run()).rejects.toThrow();
    f.input.revision=2;await f.run();f.input.balanceBeforeConsumption=zero;await expect(f.run()).rejects.toThrow();
  });
  it('propagates numbering and audit failures to the calling transaction',async()=>{
    const f=fixture();f.series.enabled=false;await expect(f.run()).rejects.toThrow('NUMBERING_UNAVAILABLE');
    expect(f.records.size).toBe(2);f.series.enabled=true;
    const insert=f.tx.insert;f.tx.insert=k=>{if(k===auditOutbox)throw Error('audit failed');return insert(k)};
    await expect(f.run()).rejects.toThrow('audit failed');
  });
  it('only reverses the difference after resolution',()=>{
    const prior={id:'original',revision:1,state:'resolved',amount:days('2'),shortfall:days('2')};
    expect(referralPlan(days('1'),prior)).toEqual({kind:'create',amount:days('-1')});
    expect(referralPlan(days('2'),prior)).toBeNull();
    expect(referralPlan(zero,{...prior,state:'pending',shortfall:days('1'),amount:days('-1')})).toEqual({kind:'update',amount:days('-2')});
  });
});
