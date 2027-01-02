import {createContext} from 'react';
import type {EmployeeListInput} from '../../../../shared/employees/contracts.ts';
export type Target={vacancy?:string;employee?:string;inbox?:'pending'|'other'|'due';filters?:Omit<EmployeeListInput,'cursor'>};
export const Destination=createContext<Target>({});
export function today(){return new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Riyadh'}).format(new Date())}
