import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { expect, test } from 'vitest';
import { batchLimit, isControl } from '../../../../shared/audit/activity.ts';
import { listInput, signalsInput } from '../validation.ts';
import { normalizeAuditEvent, readTrace } from '../event.ts';
import { memoryAuditEvent } from './memory-store.ts';

test('every button in the application declares approved activity codes', () => {
  const root = 'client/src';
  const issues: string[] = [];
  for (const file of readdirSync(root, { recursive:true, encoding:'utf8' }).filter(p=>p.endsWith('.tsx'))) {
    const source = readFileSync(join(root, file),'utf8');
    for (const item of source.matchAll(/<button\b/g)) {
      const head = source.slice(item.index).match(/^<button\s+data-activity=(["'][\w]+["']|\{[^}]+\})/);
      const codes = head && [...head[1].matchAll(/(?:^|[?:])\s*["'](\w+)["']/g)].map(m=>m[1]);
      if (!codes?.length || !codes.every(isControl)) issues.push(file + ' line ' + source.slice(0,item.index).split('\n').length);
    }
  }
  expect(issues).toEqual([]);
});

const signal = { page:'employees',kind:'click',control:'save',ageMs:50 };
test('bounded browser signals reject credentials, input text, forged outcomes, actors, timestamps and unknown pages', () => {
  expect(signalsInput([signal])).toEqual([signal]);
  for (const change of [{text:'private'},{password:'private'},{actorUserId:randomUUID()},{session:'fake'},{ip:'127.0.0.1'},
    {page:'/employees'},{control:'unknown'},{ageMs:-1},{ageMs:31000},{result:'success'},{kind:'employees.create'},{reference:randomUUID()}]) {
    expect(()=>signalsInput([{...signal,...change}])).toThrow();
  }
  expect(()=>signalsInput([])).toThrow();
  expect(()=>signalsInput(Array(batchLimit+1).fill(signal))).toThrow();
});
test('trace survives outbox normalization and rejects unknown fields or arbitrary device strings', () => {
  const trace = {page:'employees',session:'a'.repeat(32),ip:'::1',control:'save',device:'Desktop',browser:'Edge',durationMs:842};
  const item = normalizeAuditEvent(memoryAuditEvent({metadata:{trace}}));
  expect(normalizeAuditEvent(item).metadata?.trace).toEqual(trace);
  for (const bad of [{secret:'private'},{ip:'x-forwarded-for'},{browser:'custom'},{session:'raw'},{page:'private'}]) {
    expect(()=>readTrace(bad)).toThrow();
  }
});
test('server filters validate session, action, control, page and time limits together', () => {
  const input = {from:'2026-12-19T00:00:00.000Z',to:'2026-12-20T00:00:00.000Z',session:'a'.repeat(32),
    control:'save',page:'employees',action:'activity.click',slow:true,username:'admin'};
  expect(listInput(input)).toEqual(input);
  for (const bad of [{session:'x'},{action:'a%'},{control:'invalid'},{page:'/unknown'},{slow:'true'}]) {
    expect(()=>listInput({...input,...bad})).toThrow();
  }
});
