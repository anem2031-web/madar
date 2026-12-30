import {test,expect} from 'vitest';
import {reminder,validInbox} from './inbox.ts';
test('only the submitter is reminded up to deadline, then HR sees the overdue item',()=>{
  const r={state:'returned',reminder:'2026-12-04',deadline:'2026-12-06',submittedBy:'a'};
  expect(reminder(r,'2026-12-03','a',true)).toBeNull();
  expect(reminder(r,'2026-12-04','a',false)).toBe('due');
  expect(reminder(r,'2026-12-06','b',true)).toBeNull();
  expect(reminder(r,'2026-12-07','a',false)).toBeNull();
  expect(reminder(r,'2026-12-07','b',true)).toBe('expired');
  for(const state of ['pending','approved','withdrawn','rejected'])
    expect(reminder({...r,state},'2026-12-07','a',true)).toBeNull();
  expect(reminder(r,null,'a',true)).toBeNull();
});
test('bounded inbox query',()=>{
  const q={filter:'all',search:'',page:0} as const;
  expect(validInbox(q)).toBe(true);
  expect(validInbox({...q,page:-1})).toBe(false);
  expect(validInbox({...q,search:'x'.repeat(101)})).toBe(false);
});
