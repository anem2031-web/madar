import type {State} from './workflow.ts';
export const inboxFilters=['all','pending','returned','approved','rejected','withdrawn','cancelled','due'] as const;
export type Filter=typeof inboxFilters[number];
export type InboxQuery={filter:Filter;page:number;search:string};
export type InboxItem={id:string;employeeId:string;employeeNumber:string;name:string;nameEn:string|null;
  number:string;state:State;start:string;end:string;deadline:string|null;alert:'due'|'expired'|null};
export type InboxPage={items:InboxItem[];more:boolean;alerts:number;otherAlerts:number;today:string|null};
