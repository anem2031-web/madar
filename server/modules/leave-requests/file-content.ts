import {createHash} from 'node:crypto';
import {fileTypes,maxBytes,type Format} from '../../../shared/annual-leave/files.ts';

export const digest=(bytes:Buffer)=>createHash('sha256').update(bytes).digest();
export function* chunks(bytes:Buffer){
  const size=1024*1024;
  for(let i=0;i<bytes.length;i+=size)yield bytes.subarray(i,i+size);
}
export function decodeFile(format:Format,data:string){
  if(typeof format!=='string'||!Object.hasOwn(fileTypes,format)||typeof data!=='string'||
    !data.length||data.length>4*Math.ceil(maxBytes/3))return;
  const b=Buffer.from(data,'base64');
  if(b.length>maxBytes||b.length<24||b.toString('base64')!==data)return;
  if(format==='png'){
    if(b.subarray(0,16).toString('hex')!=='89504e470d0a1a0a0000000d49484452'||
      b.subarray(-12).toString('hex')!=='0000000049454e44ae426082')return;
    const width=b.readUInt32BE(16),height=b.readUInt32BE(20);
    if(!width||!height||width*height>50000000)return;
    let image=false;
    for(let i=8;i<b.length;){
      if(i+12>b.length)return;
      const n=b.readUInt32BE(i),tag=b.toString('latin1',i+4,i+8);
      i+=n+12;
      if(i>b.length)return;
      if(tag==='IDAT'&&n)image=true;
      if(tag==='IEND')return image&&i===b.length?b:undefined;
    }
    return;
  }
  if(format==='jpg'){
    if(b.readUInt16BE()!==0xffd8||b.readUInt16BE(b.length-2)!==0xffd9)return;
    let frame=false;
    for(let i=2;i+4<b.length;){
      if(b[i++]!==255)return;
      const marker=b[i++],n=b.readUInt16BE(i);
      if(n<2||i+n>b.length)return;
      if([192,193,194].includes(marker)&&n>=11){
        const pixels=b.readUInt16BE(i+3)*b.readUInt16BE(i+5);
        if(!pixels||pixels>50000000)return;
        frame=true;
      }
      if(marker===218)return frame&&n>=6&&i+n<b.length-2?b:undefined;
      i+=n;
    }
    return;
  }
  const pdf=b.toString('latin1');
  if(/^%PDF-(1\.[0-7]|2\.0)[\r\n]/.test(pdf)&&/\/Type\s*\/Page\b/.test(pdf)&&
     /startxref\s+\d+\s+%%EOF\s*$/.test(pdf)&&
     !/\/(?:JavaScript|JS|OpenAction|AA|Launch|EmbeddedFile|RichMedia|Encrypt|XFA)\b/i.test(pdf))return b;
}
