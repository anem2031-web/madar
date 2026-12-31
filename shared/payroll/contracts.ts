import type { Wage, Category } from '../annual-leave/operations.ts';

export const payrollAccess = ['payroll.read','employees.read','employees.wages.read','settlements.read','leave.requests.read'] as const;
export const amountKeys = ['insurance','bonus','minutes','actualHourly','basicHourly','loan','advance'] as const;
export type Entry = Record<typeof amountKeys[number],string> & {
  reference:string; confirmed:boolean; basis:string;
};
export const emptyEntry: Entry = {insurance:'',bonus:'',minutes:'',actualHourly:'',basicHourly:'',loan:'',advance:'',reference:'',confirmed:false,basis:''};
export type Inputs = Record<string,Entry>;
export type Impact = {number:string;kind:Category;start:string;end:string};
export type Adjustment = {id:string;number:string;revision:number;amount:number;kind:'credit'|'deduct'};
export type Problem = 'missingWage'|'service'|'insurance'|'evidence'|'loanLimit'|'limit'|'negative'|'annualAdvance'|'outside';
export type Line = {
  id:string; name:string; nameEn:string|null; number:string; input:Entry; events:Impact[]; adjustments:Adjustment[];
  problems:Problem[]; source?:{wage:Wage;revision:number;effectiveMonth:string;serviceDays:number;monthlyHalalas:number;from:string;through:string};
  service:number; overtime:number; additions:number; deductions:number; net:number; transfer:number;
};
export type Policy = {revision:number;day:number};
export type Header = {id:string;month:string;revision:number;due:string;payOn:string;count:number;issues:number;transfer:number};
export type Draft = {month:string;revision:number;due:string;payOn:string;policy:Policy;lines:Line[];transfer:number;issues:number;digest:string};
export const workflowRights={
 submit:['prepare','submit'],review:['review'],return:['review','return'],approve:['review','approve'],
 withdraw:['withdraw'],beginMatching:['prove'],record:['prove'],confirm:['prove'],recordReturn:['reverse'],
 reconcile:['reconcile'],close:['reconcile'],slip:['slips.read'],print:['slips.read','slips.print'],download:['slips.read','slips.download']
} as const;
export type Action=keyof typeof workflowRights;
export type Bank={source:string;reference:string;batch:string;lineKey:string;amount:number;date:string|null;state:string};
export type Movement=Bank&{id:string;originalId:string|null};
export type Match={employeeId:string;version:number;state:string;remaining:number;entries:Movement[]};
export type Stage='draft'|'pendingReview'|'returned'|'approved'|'withdrawn'|'matching'|'closed';
export type Flow={state:Stage;version:number;number:string|null;mine:boolean;matches:Match[];
 history:{action:string;reason:string|null;at:string;revision:number}[]};
export type Workflow={op:'workflow';action:Action;month:string;revision:number;version:number;operationId?:string;
 batchRows?:{employeeId:string;matchVersion:number;lineKey:string;amount:number}[];
 employeeId?:string;matchVersion?:number;reason?:string;bank?:Bank;entryId?:string;language?:'ar'|'en';checked?:boolean};
export type Command =
  | Workflow
  | {op:'list'}
  | {op:'open';month:string}
  | {op:'configure';revision:number;day:number;operationId:string}
  | {op:'preview';month:string;revision:number;inputs:Inputs}
  | {op:'save';month:string;revision:number;inputs:Inputs;digest:string;operationId:string};
export type ErrorCode = 'invalid'|'stale'|'setup'|'empty'|'conflict'|'unavailable'|'calendar'|'locked'|'maker'|'series'|'mismatch'|'incomplete'|'duplicate'|'unknownBank'|'excess'|'evidenceRequired';
export type Reply =
  | {op:'list';policy:Policy|null;runs:Header[]}
  | {op:'open'|'preview';draft:Draft;flow?:Flow}
  | {op:'document';pdf:string;number:string}
  | {op:'review';flow:Flow}
  | {op:'saved'}
  | {op:'error';code:ErrorCode};
