import {and,eq,isNull,lte} from 'drizzle-orm';
import {leaveFiles as files,leaveFileParts as parts} from '../../../database/schema/index.ts';
import type {DatabaseConnection} from '../../core/database/connection.ts';
import {sqlUtc} from '../auth/repository.ts';

export async function removeExpired(db:DatabaseConnection,now:Date){
  const expired=and(isNull(files.caseId),isNull(files.requestId),lte(files.expires,sqlUtc(now)));
  const rows=await db.db.select({id:files.id}).from(files).where(expired).orderBy(files.expires,files.id).limit(50);
  for(const {id} of rows)await db.transaction(async tx=>{
    const predicate=and(eq(files.id,id),expired);
    const [row]=await tx.select({id:files.id}).from(files).where(predicate).for('update');
    if(!row)return;
    await tx.delete(parts).where(eq(parts.fileId,id));
    await tx.delete(files).where(predicate);
  });
}
export function cleanTemporaryFiles(db:DatabaseConnection){
  let running:Promise<void>|undefined;
  function run(){
    running??=removeExpired(db,new Date()).catch(()=>{console.error('LEAVE_FILE_CLEANUP_FAILED')})
      .finally(()=>{running=undefined});
  }
  run();
  const timer=setInterval(run,60000);
  timer.unref();
  return ()=>{clearInterval(timer);return running};
}
