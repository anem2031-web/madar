import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {drizzle} from 'drizzle-orm/mysql2';
import type {Pool} from 'mysql2/promise';
import {expect,test} from 'vitest';
import {initialRolePermissions,permissionCodes} from '../../../shared/permissions/catalog.ts';
import {configLabels} from '../../../client/src/modules/leave-configuration/locale.ts';
import {conversionVersion} from '../../core/operational-day/index.ts';
import type {DatabaseTransaction} from '../../core/database/connection.ts';
import type {AuthUser} from '../auth/store.ts';
import type {Command} from '../../../shared/leave-configuration/contracts.ts';
import {load} from './repository.ts';
import {persist} from './persist.ts';
import {queryFor} from './policy.ts';

const id=randomUUID(),other=randomUUID(),now=new Date('2026-12-18T06:00:00Z');
const admin:AuthUser={id,roleId:id,roleCode:'system_admin',rolePermissions:[...initialRolePermissions.system_admin],
  authVersion:1,accountStatus:'active',username:'QA',mustChangePassword:false,overrides:[],passwordHash:''};
function queries(snapshot: [string,unknown][] = [], latest=0,lockError?:number,existingRouting?:unknown[]){
  const log:{sql:string;params:unknown[]}[]=[];
  const client={async query(q:{sql:string},params:unknown[]){
    const sql=q.sql.replaceAll(String.fromCharCode(96),'').toLowerCase();
    log.push({sql,params});
    if(sql.startsWith('select')){
      if(sql.includes('from leave_routing')&&existingRouting)return [[existingRouting]];
      if(sql.includes('as config_rows'))return [snapshot.map(([kind,data])=>[kind,JSON.stringify(data)])];
      if(sql.includes('from leave_config_history')&&sql.includes('for update')){
        if(lockError)throw Object.assign(new Error('fixture'),{errno:lockError});
        return [latest?[[latest]]:[]];
      }
      if(sql.includes('from users left join user_employee_links')&&sql.includes('auth_version'))return [[[other,'QA',null,1]]];
      if(sql.includes('from employees inner join branches'))return [[[id,'QA','Employee',null,'branch','Branch',id,'2025-01-01']]];
      if(sql.includes('count('))return [[[1]]];
      return [[]];
    }
    return [{affectedRows:1}];
  }};
  return {tx:drizzle(client as unknown as Pool) as unknown as DatabaseTransaction,log};
}
test('link lookup selects a limited employee projection and changes only the chosen user and their sessions',async()=>{
  const {tx,log}=queries();
  const command:Command={kind:'link',userId:other,employeeId:id,reason:'verified'};
  const {view}=await load(tx,admin,queryFor(command),now,command,true);
  expect(view.people[0]).toMatchObject({number:'QA',branchEn:'Branch'});
  expect(log.some(q=>q.sql.includes('from users')&&q.sql.includes('for update'))).toBe(true);
  expect(log.map(q=>q.sql).join(' ')).not.toMatch(/password_hash|iban|identity_number|passport|salary/);
  expect(await persist(tx,view,command,id,now,Buffer.alloc(32))).toEqual({id:other,revision:1});
  const writes=log.filter(q=>!q.sql.startsWith('select'));
  expect(writes.map(q=>q.sql.split(' ').slice(0,2).join(' '))).toEqual(['update users','insert into','update sessions','delete from','insert into']);
  expect(writes[0].params).toContain(other);
  expect(writes[1].sql).toContain('user_employee_links');
  expect(writes[2].params).toContain(other);
  expect(writes.at(-1)?.sql).toContain('leave_config_history');
  expect(writes.at(-1)?.params).toContain('verified');
});
test('read-only holiday access returns no employee data or restricted history',async()=>{
  const {tx,log}=queries();
  await load(tx,admin,{section:'holidays'},now);
  expect(log.some(q=>q.sql.includes('from employees')||q.sql.includes('holiday_exceptions'))).toBe(false);
  expect(log.find(q=>q.sql.includes('inner join users'))?.params).toContain('holiday');
});
test('all configuration read paths can start empty before the first time version',async()=>{
  for(const section of ['routing','annual','holidays'] as const){
    const {tx}=queries();
    const {view}=await load(tx,admin,{section},now);
    expect(view).toMatchObject({section,revision:0,today:null,routing:null,annual:[],history:[]});
  }
});
test('migration orders supporting indexes before references and seeds the approved grants only',()=>{
  const file=readFileSync('database/migrations/0010_annual_leave_configuration.sql','utf8');
  expect(file.match(/CREATE TABLE /g)).toHaveLength(6);
  expect(file.match(/FOREIGN KEY /g)).toHaveLength(11);
  expect(file.lastIndexOf('CREATE INDEX')).toBeLessThan(file.indexOf('ALTER TABLE'));
  expect(file).not.toMatch(/SET GLOBAL|DROP |TRUNCATE|DELETE FROM|INSERT INTO .*(?:users|annual_policies|leave_routing)\s*\(/i);
  const newCodes=permissionCodes.filter(code=>(code.startsWith('leave.')&&!code.startsWith('leave.types.')&&!code.startsWith('leave.balance.')&&!code.startsWith('leave.entitlement.'))||code==='users.link_employee');
  expect(newCodes).toHaveLength(7);
  const inserts=file.split('--> statement-breakpoint').filter(part=>part.includes('INSERT INTO'));
  expect(inserts).toHaveLength(3);
  expect([...inserts[0].matchAll(/'([^']+)'/g)].map(m=>m[1]).sort()).toEqual(newCodes.sort());
  for(const role of ['hr','system_admin'] as const){
    const grant=inserts.find(line=>line.includes("r.code = '"+role+"'"))!;
    expect([...grant.matchAll(/'([^']+)'/g)].map(m=>m[1]).slice(1).sort())
      .toEqual(initialRolePermissions[role].filter(code=>newCodes.includes(code)).sort());
  }
  expect(file).not.toMatch(/leave.annual.approve|leave.sick.verify/);
});
test('configuration keys match across Arabic and English',()=>{
  expect(Object.keys(configLabels.ar).sort()).toEqual(Object.keys(configLabels.en).sort());
  for(const dict of Object.values(configLabels))expect(Object.values(dict).every(v=>v.trim().length)).toBe(true);
});
test('annual read combines only the authorized section, sorts independently of UNION order and keeps the cursor',async()=>{
  const history=Array.from({length:26},(_,i):[string,unknown]=>['history',{revision:i+1,kind:'prepare',
    at:'2026-12-18 06:00:00.001',by:'QA',reason:'',before:null,after:{definition:{name:'Annual'}}}]);
  const {tx,log}=queries([...history,['latest',{revision:42}],['annual',{version:3,id:'b',cancelled:0}],
    ['annual',{version:4,id:'a',cancelled:1}]]);
  const {view}=await load(tx,admin,{section:'annual',before:27},now);
  expect(log).toHaveLength(1);
  expect(log[0].sql).toContain('operational_day_versions');
  expect(log[0].sql).toContain('leave_type_definitions');
  expect(log[0].sql).toContain('order by leave_config_history.revision desc limit 26');
  expect(log[0].sql).not.toMatch(/employee_id|leave_holidays|leave_routing|password_hash|for update/);
  expect(log[0].params).toEqual(expect.arrayContaining(['annual',27]));
  expect(view.revision).toBe(42);
  expect(view.annual.map(p=>p.cancelled)).toEqual([true,false]);
  expect(view.history).toHaveLength(25);
  expect(view.history[0]).toMatchObject({revision:26,at:'2026-12-18T06:00:00.001Z',after:'Annual'});
  expect(view.history.at(-1)?.revision).toBe(2);
  expect(view.more).toBe(true);
});
test('outdated snapshots and a change during lock acquisition stop before taking definition locks',async()=>{
  const command:Command={kind:'prepare',definitionId:id,id:null,rules:{count:'working',divisor:'actual',evidence:'optional'}};
  for(const [expected,total] of [[3,1],[4,2]]){
    const {tx,log}=queries([['latest',{revision:4}]],5);
    await expect(load(tx,admin,queryFor(command),now,command,true,expected)).rejects.toMatchObject({problem:'stale'});
    expect(log).toHaveLength(total);
    expect(log[0].sql).not.toMatch(/leave_type_definitions|inner join users/);
    if(total===2)expect(log[1].sql).toContain('for update');
  }
});
test('holiday impact and search keep their separate scopes in the combined query',async()=>{
  const c:Command={kind:'holiday',id:other,holiday:{name:'Test',nameEn:'Test',branchId:id,start:'2027-01-01',end:'2027-01-02'}};
  const {tx,log}=queries([['impact',{affected:12,dependent:2,reserved:0}]]);
  const impact=await load(tx,admin,queryFor(c),now,c);
  expect(impact).toMatchObject({covered:false,affected:12,dependent:2});
  expect(log).toHaveLength(1);
  expect(log[0].params.filter(p=>p===id)).toHaveLength(2);
  expect(log[0].params).toContain(other);
  expect(log[0].sql).not.toMatch(/inner join users|full_name|identity_number/);
  const reserved=queries([['impact',{affected:12,dependent:2,reserved:1}]]);
  await expect(load(reserved.tx,admin,queryFor(c),now,c)).rejects.toMatchObject({problem:'reservedReplacement'});
});
test('only a specific TiDB NOWAIT conflict is a retryable busy revision',async()=>{
  const command:Command={kind:'prepare',definitionId:id,id:null,rules:{count:'working',divisor:'actual',evidence:'optional'}};
  const locked=queries([],0,3572);
  await expect(load(locked.tx,admin,queryFor(command),now,command,true,0)).rejects.toMatchObject({problem:'busy'});
  expect(locked.log.at(-1)?.sql).toMatch(/for update nowait/);
  const fault=queries([],0,1105);
  await expect(load(fault.tx,admin,queryFor(command),now,command,true,0)).rejects.not.toHaveProperty('problem');
  expect(fault.log).toHaveLength(2);
  for(const {concurrentSave,stale,busy} of Object.values(configLabels)){
    expect(concurrentSave.trim().length).toBeGreaterThan(0);
    expect(concurrentSave).not.toBe(stale);
    expect(concurrentSave).not.toBe(busy);
  }
});
test('clock snapshot retains the previous workday, the gap, the exact boundary and future revision',async()=>{
  const at=async (hour:string)=>{
    const row={id,revision:1,effectiveDate:'2025-01-01',inputDate:'2025-01-01',inputCalendar:'gregorian',
      calendarKind:'hijri',startMinute:270,endMinute:120,timeZone:'Asia/Riyadh',basisRef:null,
      supersedesId:null,conversionVersion,createdBy:other,createdAt:'2025-01-01 00:00:00.000'};
    const {tx}=queries([['clock',row],['revision',{revision:2}]]);
    return (await load(tx,admin,{section:'annual'},new Date('2026-12-18T'+hour+':00+03:00'))).view;
  };
  expect(await at('01:59')).toMatchObject({clockRevision:2,today:'2026-12-17'});
  expect(await at('02:00')).toMatchObject({clockRevision:2,today:null});
  expect(await at('04:30')).toMatchObject({clockRevision:2,today:'2026-12-18'});
});

test('a first retroactive save writes no approvals or other defaults',async()=>{
  const {tx,log}=queries();
  const {view}=await load(tx,admin,{section:'routing'},now);
  const routing={retro:'limited',retroDays:30,retroCount:'calendar'} as const;
  await persist(tx,view,{kind:'routing',group:'retroactive',routing},id,now,Buffer.alloc(32));
  const insert=log.find(q=>q.sql.startsWith('insert into leave_routing'))!;
  expect(insert.params).toContain(JSON.stringify(routing));
  expect(insert.sql).toContain('default, default, default, default');
  expect(log.at(-1)?.params).toContain(JSON.stringify(routing));
});
test('updating one group preserves roles, backup and other options, with scoped history',async()=>{
  const options={scope:'new',allowChange:false,allowCancellation:true,completionDays:7,reminderDays:2};
  const {tx,log}=queries([],0,undefined,[other,'annual',id,id,other,null,options,1]);
  const {view}=await load(tx,admin,{section:'routing'},now);
  expect(view.routing).toEqual({...options,approverRole:id,reviewerRole:id,approverBackup:other,reviewerBackup:null});
  const routing={completionDays:10,reminderDays:3};
  await persist(tx,view,{kind:'routing',group:'followUp',routing},id,now,Buffer.alloc(32));
  const update=log.find(q=>q.sql.startsWith('update leave_routing'))!;
  expect(update.params).toContain(JSON.stringify({...options,...routing}));
  expect(update.sql).not.toMatch(/approver_role|reviewer_role|approver_backup|reviewer_backup/);
  expect(log.at(-1)?.params).toEqual(expect.arrayContaining([JSON.stringify({completionDays:7,reminderDays:2}),JSON.stringify(routing)]));
});

test('a retroactive-only row round trips without loading approval candidates during review',async()=>{
  const routing={retro:'limited',retroDays:30,retroCount:'calendar'} as const;
  const {tx,log}=queries([],0,undefined,[other,'annual',null,null,null,null,routing,1]);
  const {view}=await load(tx,admin,{section:'routing'},now,{kind:'routing',group:'retroactive',routing});
  expect(view.routing).toEqual(routing);
  expect(log.some(q=>q.sql.includes('from users left join user_employee_links'))).toBe(false);
});
