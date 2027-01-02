import {date,index,json,mysqlTable,primaryKey} from 'drizzle-orm/mysql-core';
import {asciiKey,identifier,unicodeText,utcTimestamp,version} from './columns.ts';
import {users} from './auth.ts';

const restrict={onDelete:'restrict',onUpdate:'restrict'} as const;
export const favorites=mysqlTable('workspace_favorites',{
  userId:identifier('user_id').notNull().references(()=>users.id,restrict),
  paths:json('paths').$type<string[]>().notNull(),version:version('version'),
},t=>[primaryKey({columns:[t.userId]})]);

export const posts=mysqlTable('workspace_posts',{
  id:identifier('id').notNull(),author:identifier('author').notNull().references(()=>users.id,restrict),
  kind:asciiKey('kind',{length:12}).notNull(),day:date('day',{mode:'string'}).notNull(),
  title:unicodeText('title',{length:120}).notNull(),body:unicodeText('body',{length:1500}).notNull(),
  createdAt:utcTimestamp('created_at').notNull(),
},t=>[primaryKey({columns:[t.id]}),index('ix_posts_author').on(t.author),
  index('ix_posts_kind_day').on(t.kind,t.day,t.createdAt,t.id)]);
