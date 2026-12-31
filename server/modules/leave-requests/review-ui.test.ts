import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {expect,test} from 'vitest';
import {Review} from '../../../client/src/modules/annual-leave/Operations.tsx';
import {approverLabel} from '../../../client/src/modules/annual-leave/labels.ts';
import {permits,type MoneyItem,type Resolution} from '../../../shared/annual-leave/operations.ts';
import ar from '../../../shared/i18n/ar/operations.ts';
import en from '../../../shared/i18n/en/operations.ts';

const proposal:Resolution={treatment:'waive',amount:'0',month:'',reason:'review',reference:'ref'};
function render(t:typeof ar,p:Resolution,permissions:string[],state='pending'){
  const item:MoneyItem={id:'test',revision:1,employee:'test',number:'Set',source:'Lev',unit:'days',amount:'2',
    start:'2027-01-03',end:'2027-01-09',targetYear:'2027-11-20',state,proposal:p,suggested:null};
  return renderToStaticMarkup(createElement(Review,{t,item,permissions,save:()=>{}}));
}
test('uses the selected language for the two built-in roles and preserves custom labels',()=>{
  expect(approverLabel('en','system_admin','مدير النظام')).toBe('System administrator');
  expect(approverLabel('en','hr','الموارد البشرية')).toBe('Human resources');
  expect(approverLabel('ar','system_admin','Admin')).toBe('مدير النظام');
  expect(approverLabel('ar','hr','HR')).toBe('الموارد البشرية');
  expect(approverLabel('en','custom','Supervisor')).toBe('Supervisor');
});
for(const t of [ar,en]){
  test(t.review+' — independent actions and finality',()=>{
    const html=render(t,proposal,[permits.reviewMoney]);
    expect(html).toContain(t.openReview);
    expect(html).toContain(t.review);
    expect(html).not.toContain(t.confirm);
    expect(html).not.toContain(' · 0 · ');
    const approval=render(t,proposal,[permits.approveMoney]);
    expect(approval).toContain(t.confirm);
    expect(approval).not.toContain(t.review);
    const closed=render(t,{...proposal,treatment:'nextYear',targetYear:'2027-11-20'},[permits.reviewMoney,permits.approveMoney],'resolved');
    expect(closed).toContain('2027-11-20');
    expect(closed).not.toContain('<button');
  });
  test(t.review+' — missing agreement or invalid payment blocks save',()=>{
    for(const p of [{...proposal,reference:' '},{...proposal,reason:''},{...proposal,treatment:'deduct' as const,amount:'0',month:'2027-01'},
       {...proposal,treatment:'credit' as const,amount:'12.50',month:''}]){
      const html=render(t,p,[permits.reviewMoney]);
      expect(html).toContain(p.treatment==='waive'?t.agreement:t.paymentRequired);
      expect(html).toMatch(/<button[^>]*disabled/);
    }
    expect(render(t,{...proposal,treatment:'deduct',amount:'12.50',month:'2027-01'},[permits.reviewMoney])).not.toContain('disabled');
  });
}
