import {cases} from '../../../database/schema/index.ts';
import {editable} from './follow-up.ts';
import {randomUUID} from 'node:crypto';
import {and,eq,gt,inArray,isNull} from 'drizzle-orm';
import {leaveFiles as files,leaveFileParts as parts,leaveRequests,employees} from '../../../database/schema/index.ts';
import {fileRights,fileTypes,maxFiles,type FileCommand,type FileInfo,type FileResult,type Format} from '../../../shared/annual-leave/files.ts';
import {rights} from '../../../shared/annual-leave/workflow.ts';
import {permissionCodes} from '../../../shared/permissions/catalog.ts';
import {isRequestId} from '../../../shared/errors/contracts.ts';
import type {Result} from '../../../shared/leave-configuration/contracts.ts';
import type {DatabaseConnection,DatabaseTransaction as Tx} from '../../core/database/connection.ts';
import {hasPermission} from '../../core/permissions/guard.ts';
import {executeWriteOperation} from '../../core/write-operations/service.ts';
import {writeOperationsTransaction} from '../../core/write-operations/repository.ts';
import {authTransaction,permissionSetReader,sqlUtc} from '../auth/repository.ts';
import {AuthFault} from '../auth/errors.ts';
import type {AuthRequest,AuthService} from '../auth/service.ts';
import type {AuthAudit,AuthUser} from '../auth/store.ts';
import {required} from './routing.ts';
import {chunks,decodeFile,digest} from './file-content.ts';
import {fail} from './policy.ts';

type Request=typeof leaveRequests.$inferSelect;
export function canAppend(user:AuthUser,r:Request){
  return ['pending','returned'].includes(r.state)&&['submission','approval','optional'].includes(r.evidence??'')&&
    (r.submittedBy===user.id||user.roleCode==='hr')&&hasPermission(user,rights.submit)&&hasPermission(user,fileRights.upload);
}
export async function linked(tx:Tx,ids:string[],lock=false){
  if(!ids.length)return [];
  const query=tx.select({id:files.id,requestId:files.requestId,format:files.format,size:files.size})
    .from(files).where(inArray(files.requestId,ids)).orderBy(files.id);
  // A snapshot taken before waiting for the request lock can miss a concurrent attachment.
  return lock?query.for('update'):query;
}
export async function claimFiles(tx:Tx,user:AuthUser,employeeId:string,ids:string[],now:Date,requestId?:string,other=false){
  if(!ids.length)return;
  if(!hasPermission(user,fileRights.upload)||ids.length>maxFiles)fail('blocked');
  const owned=and(inArray(files.id,ids),eq(files.employeeId,employeeId),eq(files.actorId,user.id),
    isNull(files.requestId),isNull(files.caseId),gt(files.expires,sqlUtc(now)));
  if(requestId){
    const [result]=await tx.update(files).set({...other?{caseId:requestId}:{requestId},expires:null}).where(owned);
    if(result.affectedRows!==ids.length)fail('evidence');
  }else if((await tx.select({id:files.id}).from(files).where(owned)).length!==ids.length)fail('evidence');
}
class FileFault extends Error{
  readonly issue:'badFile'|'fileLimit';
  constructor(issue:'badFile'|'fileLimit'){super(issue);this.issue=issue}
}
function deny():never{throw new AuthFault('AUTH_FORBIDDEN')}
export function createFileService(db:DatabaseConnection,auth:AuthService){
  return async(request:AuthRequest,c:FileCommand):Promise<Result<FileResult>>=>{
    await auth.checkMutation(request);
    const event:AuthAudit={eventId:randomUUID(),requestId:request.requestId,occurredAt:new Date(),
      module:'leave_config',action:'leave_config.file_view',actorUserId:null,actorRoleId:null,
      actorRoleCode:null,entityId:null,result:'success',reasonCode:null};
    try{
      if(!c||!isRequestId(c.employeeId)||!['upload','view','download'].includes(c.kind))deny();
      event.action='leave_config.file_'+c.kind;
      const value=await db.transaction<FileResult>(async tx=>{
        const access={...authTransaction(tx),readAuthorization:permissionSetReader(tx,permissionCodes)};
        const {user}=await auth.authorizeInTransaction(access,request,fileRights[c.kind],new Date(),u=>{
          event.actorRoleId=u.roleId;event.actorUserId=u.id;event.actorRoleCode=u.roleCode;
        },c.kind==='upload'?'write':'read');
        if(!required.every(k=>hasPermission(user,k)))deny();
        const {employeeId,requestId}=c,now=new Date();
        if(c.other&&!requestId)deny();
        if(requestId!==undefined&&!isRequestId(requestId))deny();
        const scope=requestId?and(eq(leaveRequests.id,requestId),eq(leaveRequests.employeeId,employeeId)):undefined;
        let file:FileInfo,data:string|undefined;
        if(c.kind==='upload'){
          if(!isRequestId(c.operationId)||(!c.other&&!hasPermission(user,rights.submit)))deny();
          const bytes=decodeFile(c.format,c.data);
          if(!bytes)throw new FileFault('badFile');
          const hash=digest(bytes);
          const receipt=await executeWriteOperation<FileInfo>(writeOperationsTransaction(tx),{
            operationId:c.operationId,actorUserId:user.id,operationCode:event.action,now,
            input:{employeeId,...(c.other?{other:true}:{}),requestId:requestId??null,format:c.format,digest:hash.toString('hex')},
            readResponse(raw){
              const info=raw as FileInfo;
              if(!isRequestId(info?.id)||info.format!==c.format||info.size!==bytes.length)deny();
              return info;
            },
            async execute(){
              const [employee]=await tx.select({id:employees.id}).from(employees).where(eq(employees.id,employeeId)).for('update');
              if(!employee)deny();
              if(c.other&&requestId){
                const [r]=await tx.select().from(cases).where(and(eq(cases.id,requestId),eq(cases.employeeId,employeeId))).for('update');
                if(!r||!editable(user,r))deny();
                if((await tx.select({id:files.id}).from(files).where(eq(files.caseId,requestId)).for('update')).length>=maxFiles)throw new FileFault('fileLimit');
              }else if(requestId){
                const [row]=await tx.select().from(leaveRequests).where(scope).for('update');
                if(!row||!canAppend(user,row))deny();
                if((await linked(tx,[requestId],true)).length>=maxFiles)throw new FileFault('fileLimit');
              }
              const info={id:randomUUID(),format:c.format,size:bytes.length};
              await tx.insert(files).values({...info,actorId:user.id,employeeId,...(c.other?{caseId:requestId}:{requestId:requestId??null}),
                digest:hash,created:sqlUtc(now),expires:requestId?null:sqlUtc(new Date(now.getTime()+86400000))});
              let part=0;
              for(const content of chunks(bytes))await tx.insert(parts).values({fileId:info.id,part:part++,bytes:content});
              return info;
            }});
          file=receipt.value;
          event.metadata={operationId:c.operationId,replayed:receipt.replayed};
        }else{
          if(!requestId||!isRequestId(c.fileId))deny();
          const [item]=c.other?await tx.select({file:files}).from(files).innerJoin(cases,eq(cases.id,files.caseId))
            .where(and(eq(cases.id,requestId),eq(cases.employeeId,employeeId),eq(files.employeeId,employeeId),eq(files.id,c.fileId))):
            await tx.select({file:files}).from(files).innerJoin(leaveRequests,eq(leaveRequests.id,files.requestId))
            .where(and(scope,eq(files.id,c.fileId),eq(files.employeeId,employeeId)));
          if(!item||!Object.hasOwn(fileTypes,item.file.format))deny();
          const rows=await tx.select().from(parts).where(eq(parts.fileId,c.fileId)).orderBy(parts.part);
          const bytes=Buffer.concat(rows.map(r=>r.bytes));
          if(bytes.length!==item.file.size||!digest(bytes).equals(item.file.digest))throw new FileFault('badFile');
          file={id:c.fileId,format:item.file.format as Format,size:bytes.length};
          data=bytes.toString('base64');
        }
        event.entityId=file.id;
        await access.appendAudit(event);
        return {kind:'file',file,data};
      });
      return {ok:true,value};
    }catch(error){
      const reason=error instanceof AuthFault?error.reason:error instanceof FileFault?error.issue:'failed';
      await db.transaction(tx=>authTransaction(tx).appendAudit({...event,result:'denied',reasonCode:reason}));
      if(error instanceof FileFault)return {ok:true,value:{kind:'error',issue:error.issue}};
      throw error;
    }
  };
}
