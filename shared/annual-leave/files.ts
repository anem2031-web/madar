export const fileRights={upload:'leave.files.upload',view:'leave.files.view',download:'leave.files.download'} as const;
export const fileTypes={pdf:'application/pdf',jpg:'image/jpeg',png:'image/png'} as const;
export type Format=keyof typeof fileTypes;
export const maxFiles=5,maxBytes=10*1024*1024;
export type FileInfo={id:string;format:Format;size:number};
export type FileCommand={other?:boolean;employeeId:string}&(
 | {kind:'upload';operationId:string;format:Format;data:string;requestId?:string}
 | {kind:'view'|'download';requestId:string;fileId:string});
export type FileResult={kind:'file';file:FileInfo;data?:string}|{kind:'error';issue:'badFile'|'fileLimit'|'blocked'|'failed'};
