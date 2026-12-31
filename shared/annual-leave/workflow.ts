import type {FileInfo} from './files.ts';
import type {Preview,Issue} from './contracts.ts';
export const rights={
  list:'leave.requests.read',submit:'leave.requests.submit',withdraw:'leave.requests.withdraw',
  approve:'leave.annual.approve',reject:'leave.annual.reject',return:'leave.annual.return',
  resubmit:'leave.requests.submit',retroactive:'leave.requests.retroactive',settlement:'settlements.read'
} as const;
export type Operation='submit'|'approve'|'reject'|'return'|'resubmit'|'withdraw';
export type State='pending'|'returned'|'approved'|'rejected'|'withdrawn'|'cancelled';
export type Input={employeeId:string}&(
  | {kind:'list'}
  | {kind:'review';action:Operation;fileIds?:string[];id?:string;start?:string;end?:string;note:string}
  | {kind:'commit';action:Operation;fileIds?:string[];id?:string;start?:string;end?:string;note:string;token:string;operationId:string});
export type Change=Exclude<Input,{kind:'list'}>;
export type Row={revision?:number;files?:FileInfo[];canAppend?:boolean;id:string;number:string;state:State;start:string;end:string;days:number;
  held:string;used:string;note:string;deadline:string|null;actions:Operation[];
  settlement?:{number:string;days:string;state:string}};
export type Review={token:string;preview?:Preview;name:string;nameEn:string;number?:string;route?:string;routeCode?:string};
export type Failure=Issue|'noApprover'|'series'|'followUp'|'evidence'|'noFiles'|'overlap'|'noteRequired'|'self'|'blocked';
export type Response={kind:'list';rows:Row[]}|{kind:'review';review:Review}|{kind:'saved';number:string}|{kind:'error';issue:Failure};
