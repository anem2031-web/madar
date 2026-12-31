import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {test,expect} from 'vitest';
import {Review} from '../../../client/src/modules/payroll/Review.tsx';
import ar from '../../../shared/i18n/ar/payroll.ts';
import en from '../../../shared/i18n/en/payroll.ts';
import type {Flow} from '../../../shared/payroll/contracts.ts';

test.each(['ar','en'] as const)('payroll decisions and slip controls respect individual permissions in %s',language=>{
 const t=language==='ar'?ar:en;
 const flow:Flow={state:'pendingReview',mine:true,history:[],matches:[],number:null,version:1};
 const props={t,language,month:'2026-12',revision:1,flow,run:()=>{}};
 const html=(permissions:string[],single=false)=>renderToStaticMarkup(createElement(Review,{...props,permissions,
   match:single?{employeeId:'test',version:1,state:'matched',entries:[],remaining:0}:undefined}));
 const rights=['payroll.review','payroll.approve'];
 expect(html([])).not.toContain(t.approve);
 expect(html(rights)).toContain(t.maker);
 expect(html(rights)).toContain('disabled=""');
 flow.mine=false;
 expect(html(rights)).not.toContain('disabled=""');
 flow.state='matching';
 expect(html(['payroll.reconcile'])).toContain(t.close);
 expect(html(['payroll.prove'])).not.toContain(t.close);
 const view=html(['payroll.slips.read'],true);
 expect(view).toContain(t.slip);
 expect(view).not.toContain(t.download);
 expect(view).not.toContain(t.print);
 expect(html(['payroll.slips.read','payroll.slips.download'],true)).toContain(t.download);
});
