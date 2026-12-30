import {cases} from './leave-operations.ts';
import {customType,index,int,mysqlTable,primaryKey,tinyint} from 'drizzle-orm/mysql-core';
import {identifier,asciiKey,sha256,utcTimestamp} from './columns.ts';
import {leaveRequests} from './settlements.ts';
import {employees} from './employees.ts';
import {users} from './auth.ts';

const restrict={onDelete:'restrict',onUpdate:'restrict'} as const;
export const leaveFiles=mysqlTable('leave_files',{
  id:identifier('id').primaryKey(),
  employeeId:identifier('employee_id').notNull().references(()=>employees.id,restrict),
  actorId:identifier('actor_id').notNull().references(()=>users.id,restrict),
  caseId:identifier('case_id').references(()=>cases.id,restrict),
  requestId:identifier('request_id').references(()=>leaveRequests.id,restrict),
  format:asciiKey('format',{length:4}).notNull(),
  size:int('byte_count',{unsigned:true}).notNull(),
  digest:sha256('digest').notNull(),
  created:utcTimestamp('created_at').notNull(),
  expires:utcTimestamp('expires_at')
},t=>[index('ix_leave_files_case').on(t.caseId,t.id),index('ix_leave_files_request').on(t.requestId,t.id),
  index('ix_leave_files_employee').on(t.employeeId,t.actorId),
  index('ix_leave_files_actor').on(t.actorId,t.expires),
  index('ix_leave_files_expiry').on(t.expires,t.id)]);
const blob=customType<{data:Buffer}>({dataType:()=>'mediumblob'});
export const leaveFileParts=mysqlTable('leave_file_parts',{
  fileId:identifier('file_id').notNull().references(()=>leaveFiles.id,restrict),
  part:tinyint('part_no',{unsigned:true}).notNull(),
  bytes:blob('content').notNull()
},t=>[primaryKey({columns:[t.fileId,t.part]})]);
