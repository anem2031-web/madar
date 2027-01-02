import { describe, expect, test } from 'vitest';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { emptyEntry, payrollAccess } from '../../../shared/payroll/contracts.ts';
import { resolvePageAccess } from '../../../shared/permissions/pages.ts';
import { initialRolePermissions } from '../../../shared/permissions/catalog.ts';
import { normalizeAuditEvent } from '../../core/audit/event.ts';
import { memoryAuditEvent } from '../../core/audit/tests/memory-store.ts';
import { assemble, type sources } from './repository.ts';
import { payDates, readEntry } from './calculation.ts';
import { required, validate } from './service.ts';
import { renderSlip } from './pdf.ts';

const employeeId=randomUUID(),month='2026-12';
const policy={revision:1,day:27};
const person={id:employeeId,name:'Example',nameEn:null,joinedOn:'2026-01-01',status:'active',number:'T1'};
const wage={basic:'2000',housing:'550',transport:'600',extras:[]};
const rate={employeeId,month,revision:1,wage};
const entry={...emptyEntry,insurance:'250',bonus:'200',advance:'210',confirmed:true,reference:'document'};
const adjustment={employeeId,number:'Set-2026-0001',revision:2,id:randomUUID(),
  proposal:{treatment:'deduct' as const,month,amount:'100',reference:'test',reason:'test'}};
function data():Awaited<ReturnType<typeof sources>>{
  return {people:[person],periods:[],rates:[rate],breaks:[],closures:[],annual:[],other:[],approved:[]};
}
const run=(source=data(),input=entry)=>{
  const base=assemble(source,policy,month,0,{},'test');
  return assemble(source,policy,month,0,{[employeeId]:{...input,basis:base.lines[0].input.basis}},'test');
};

describe('payslip PDF',()=>{
  test.each(['ar','en'] as const)('renders one A4 page and paginates long statements in %s',async language=>{
    const line=structuredClone(run().lines[0]);
    const snapshot={line,month,number:'Slp-2026-0001',run:'Pay-2026-0001',paid:line.transfer,returned:0};
    const pages=async()=>{
      const pdf=Buffer.from(await renderSlip(snapshot,language),'base64').toString('latin1');
      expect(pdf.startsWith('%PDF-')).toBe(true);
      expect(pdf).toContain('/MediaBox [0 0 595.28 841.89]');
      return pdf.match(/\/Type \/Page\b/g)?.length;
    };
    expect(await pages()).toBe(1);
    line.name='موظف تجريبي '.repeat(15);
    line.nameEn='Sample employee '.repeat(12);
    line.source!.wage.extras=Array.from({length:30},(_,i)=>({name:'X'.repeat(78)+i,amount:'1'}));
    expect(await pages()).toBeGreaterThan(1);
  });
});

describe('payroll draft',()=>{
  test('approved leave and settlement invalidate only the affected employee and cannot be counted twice',()=>{
    const d=data(),other=randomUUID();
    d.people.push({...person,id:other,number:'T2'});
    d.rates.push({...rate,employeeId:other});
    const preview=assemble(d,policy,month,0,{},'test');
    const inputs=Object.fromEntries(preview.lines.map(l=>[l.id,{...entry,basis:l.input.basis}]));
    const draft=()=>assemble(d,policy,month,0,inputs,'test');
    const original=draft();
    expect(original.issues).toBe(0);
    const unaffected=original.lines.find(l=>l.id===other)!;
    d.annual.push({employeeId,number:'Lev-2026-0001',start:'2026-12-08',end:'2026-12-09'});
    const leave=draft().lines.find(l=>l.id===employeeId)!;
    expect(leave.problems).toContain('evidence');
    expect(leave.deductions).toBe(25000);
    inputs[employeeId].basis=leave.input.basis;
    expect(draft().issues).toBe(0);
    d.approved.push(adjustment);
    const changed=draft();
    expect(changed.lines.find(l=>l.id===other)).toEqual(unaffected);
    expect(changed.transfer).toBe(unaffected.transfer);
    const affected=changed.lines.find(l=>l.id===employeeId)!;
    expect(affected.problems).toContain('evidence');
    inputs[employeeId].basis=affected.input.basis;
    const checked=draft();
    expect(checked.issues).toBe(0);
    expect(checked.transfer).toBe(original.transfer-10000);
    d.approved.push({...adjustment});
    expect(draft).toThrow(/^conflict$/);
  });

  test('deduct and credit once, ignore non-cash and different month',()=>{
    const d=data();
    d.approved=[adjustment,{...adjustment,id:randomUUID(),proposal:{...adjustment.proposal,treatment:'credit',amount:'50'}},
      {...adjustment,proposal:{...adjustment.proposal,treatment:'gift'}},
      {...adjustment,proposal:{...adjustment.proposal,month:'2027-01'}}];
    d.other=[{employeeId,number:'Abs',kind:'unexcused',start:'2026-12-02',end:'2026-12-03'}];
    d.annual=[{employeeId,number:'Lev',start:'2026-12-11',end:'2026-12-12'}];
    const draft=run(d);
    expect(draft.lines[0]).toMatchObject({service:315000,additions:25000,deductions:35000,net:305000,transfer:284000,problems:[]});
    expect(draft.transfer).toBe(284000);
    expect(draft.lines[0].events).toHaveLength(2);
    d.approved.push(adjustment);
    expect(()=>run(d)).toThrow('conflict');
  });
  test('source or input changes invalidate preview, stable for reordered keys',()=>{
    const draft=run(),d=data();
    expect(run(d,Object.fromEntries(Object.entries(entry).reverse()) as typeof entry).digest).toEqual(draft.digest);
    d.rates=[{...rate,revision:2}];
    const refreshed=assemble(d,policy,month,0,{[employeeId]:draft.lines[0].input},'test');
    expect(refreshed.lines[0].input.confirmed).toBe(false);
    expect(refreshed.transfer).toBe(0);
    expect(run(d).digest).not.toBe(draft.digest);
    expect(run(data(),{...entry,bonus:'201'}).digest).not.toBe(draft.digest);
  });
  test('overtime per minute with one rounding',()=>{
    const line=run(data(),{...entry,minutes:'120',basicHourly:'14',actualHourly:'20'}).lines[0];
    expect(line.overtime).toBe(5400);
    expect(line.additions).toBe(25400);
  });
  test.each([{loan:'316'},{insurance:'1576'},{insurance:''},{reference:''},{confirmed:false},{advance:'9999'}])('flags unresolved inputs %o',change=>{
    expect(run(data(),{...entry,...change})).toMatchObject({issues:1,transfer:0});
  });
  test('missing wage, missing service and missing advance need review',()=>{
    const d=data();d.rates=[];d.breaks=[{employeeId}];
    d.annual=[{employeeId,start:'2026-12-01',end:'2026-12-03',number:'Lev'}];
    expect(run(d,{...entry,advance:''}).lines[0].problems).toEqual(expect.arrayContaining(['service','missingWage','annualAdvance']));
  });
  test('documented end and inclusive service period',()=>{
    const d=data();d.periods=[{employeeId,start:'2026-01-01',end:'2026-12-10'}];
    expect(run(d).lines[0].service).toBe(105000);
  });
  test.each([{insurance:'-1'},{bonus:'1.001'},{loan:'NaN'},{minutes:'1.5'},{minutes:'60'},{reference:'a'.repeat(161)}])('fails closed on %o',change=>{
    expect(()=>readEntry({...entry,...change})).toThrow('invalid');
  });
  test('short month, weekend and public closure',()=>{
    expect(payDates('2026-02',31,[{start:'2026-02-26',end:'2026-02-26'}]))
      .toEqual({due:'2026-02-28',payOn:'2026-02-25'});
    expect(()=>payDates(month,0,[])).toThrow();
  });
  test('200 employees have independent source records',()=>{
    const d=data();
    d.people=Array.from({length:200},(_,i)=>({...person,id:randomUUID(),number:String(i)}));
    d.rates=d.people.map(p=>({...rate,employeeId:p.id}));
    const initial=assemble(d,policy,month,0,{},'test');
    const inputs=Object.fromEntries(initial.lines.map(p=>[p.id,{...entry,basis:p.input.basis}]));
    const draft=assemble(d,policy,month,0,inputs,'test');
    expect(draft.lines).toHaveLength(200);
    expect(draft.transfer).toBe(200*289000);
  });
  test('guard denies incomplete access, no grants and independent writes',()=>{
    const access=(permissions:string[])=>resolvePageAccess({pathname:'/payroll',session:{state:'authenticated',permissions}});
    expect(access([...payrollAccess]).kind).toBe('render');
    for(const code of payrollAccess)expect(access(payrollAccess.filter(x=>x!==code)).kind).not.toBe('render');
    for(const grants of Object.values(initialRolePermissions))expect(grants).not.toContain('payroll.read');
    expect(required({op:'preview',inputs:{},month,revision:0})).toEqual([...payrollAccess,'payroll.prepare']);
    expect(required({op:'configure',day:1,revision:0,operationId:randomUUID()})).toEqual([...payrollAccess,'payroll.configure']);
    expect(()=>validate({op:'save',inputs:{},revision:0,month,operationId:randomUUID(),digest:''})).toThrow();
  });
  test('audit accepts the five operations without salary payloads',()=>{
    for(const action of ['list','open','preview','configure','save']){
      const event=memoryAuditEvent({module:'payroll',action:'payroll.'+action,beforeValues:null,afterValues:null,metadata:{operationId:randomUUID(),replayed:false}});
      expect(normalizeAuditEvent(event).module).toBe('payroll');
      expect(()=>normalizeAuditEvent({...event,metadata:{amount:9}})).toThrow();
    }
  });
  test('migration is additive and reserves each settlement once',()=>{
    const sql=readFileSync('database/migrations/0018_payroll_drafts.sql','utf8');
    expect(sql.match(/CREATE TABLE/g)).toHaveLength(4);
    expect(sql.match(/FOREIGN KEY/g)).toHaveLength(7);
    expect(sql).toContain('PRIMARY KEY(`settlement_id`)');
    expect(sql).not.toMatch(/INSERT INTO (role_permissions|user_permission_overrides)|DROP |SET GLOBAL/i);
    expect(sql.lastIndexOf('CREATE INDEX')).toBeLessThan(sql.indexOf('ALTER TABLE'));
  });
});
