export const permits={
  wages:'employees.wages.read',salary:'employees.wages.manage',configure:'leave.operations.configure',
  fileLeave:'leave.other.submit',fileAbsence:'leave.absence.submit',filePermit:'leave.permit.submit',
  approveOther:'leave.other.approve',approveAbsence:'leave.absence.approve',approvePermit:'leave.permit.approve',
  refuse:'leave.operations.reject',returnCase:'leave.operations.return',withdrawCase:'leave.operations.withdraw',
  amend:'leave.requests.amend',cancel:'leave.requests.cancel',extend:'leave.requests.extend',
  reviewMoney:'settlements.review',approveMoney:'settlements.approve'
} as const;
export const types=['partial','unpaid','excused','unexcused','permit'] as const;
export type Kind=typeof types[number];
export type Category=Kind|'annual';
export type Action='new'|'amend'|'cancel';
export type Phase='pending'|'approved'|'rejected'|'withdrawn'|'returned'|'cancelled';
export type Wage={basic:string;housing:string;transport:string;extras:{name:string;amount:string}[]};
export type WageRow=Wage&{month:string;revision:number;gross:string;daily:string};
export type Mode='block'|'warn'|'refer';
export type Options={kind:Kind;definitionId:string|null;roleId:string;enabled:boolean;
  perRequest:number|null;perMonth:number|null;times:number|null;mode:Mode};
export type Setting=Options&{revision:number;version:number;name:string;nameEn:string;percent:string;proof:boolean;maximum:number|null};
export type Period={start:string;end:string;from:string;to:string};
export type Filing=Period&{fileIds?:string[];kind:Category;employeeId:string;action:Action;parent:string|null;revision:number;
  settingRevision:number;reason:string;reference:string};
export type CaseData=Period&{kind:Category;setting:Setting|null;reason:string;reference:string;
  quantity:number;excess:number;charge:number;month:string;extension:number;dates:string[]};
export type CaseRow=Period&{proof:boolean;settingRevision:number;id:string;employeeId:string;employee:string;number:string;action:Action;kind:Category;
  revision:number;state:Phase;note:string;reason:string;reference:string;quantity:number;excess:number;charge:number;
  files:import('./files.ts').FileInfo[];append:boolean;actions:Decision[];deadline:string|null;reminder:'due'|'expired'|null};
export const decisions=['approve','reject','return','withdraw','resubmit','extend'] as const;
export type Decision=typeof decisions[number];
export type Treatment='waive'|'gift'|'deduct'|'credit'|'nextYear';
export type Resolution={treatment:Treatment;amount:string;month:string;reference:string;reason:string;targetYear?:string};
export type MoneyItem={id:string;revision:number;employee:string;number:string;source:string;unit:string;amount:string;
  start:string;end:string;state:string;proposal:Resolution|null;suggested:string|null;targetYear?:string};
export type Read={op:'settings'}|{op:'choices'}|{op:'wages';employeeId:string}|
  {op:'cases'|'money';due?:boolean;page:number;employeeId?:string};
export type Write=({op:'configure';options:Options;revision:number;version:number}|
  {op:'salary';employeeId:string;revision:number;month:string;wage:Wage}|
  {op:'file';input:Filing}|
  {op:'decide';id:string;revision:number;decision:Decision;reason:string;deadline:string}|
  {op:'reviewMoney';id:string;revision:number;proposal:Resolution}|
  {op:'approveMoney';id:string;revision:number})&{operationId:string};
export type Command=Read|Write;
export type Setup={settings:Setting[];roles:{id:string;name:string;code:string}[];types:{id:string;name:string;nameEn:string;version:number;pay:string}[]};
export type Data={op:'settings'|'choices';setup:Setup}|{op:'wages';rows:WageRow[]}|
  {op:'cases';rows:CaseRow[];more:boolean}|{op:'money';rows:MoneyItem[];more:boolean}|
  {op:'saved';number:string}|{op:'problem';code:string;number?:string};
export function money(value:string):number{
  if(typeof value!=='string'||!/^\d{1,9}(?:\.\d{1,2})?$/.test(value))return NaN;
  const [a,b='']=value.split('.');
  return Number(a)*100+Number(b.padEnd(2,'0'));
}
export const showMoney=(n:number)=>(n/100).toFixed(2);
export function gross(w:Wage){
  return [w.basic,w.housing,w.transport,...w.extras.map(x=>x.amount)].reduce((v,x)=>v+money(x),0);
}
export const isAbsence=(k:Category)=>k==='excused'||k==='unexcused';
