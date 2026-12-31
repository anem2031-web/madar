import PDFDocument from 'pdfkit';
import {createRequire} from 'node:module';
import type {slips} from '../../../database/schema/payroll-review.ts';
import ar from '../../../shared/i18n/ar/payroll.ts';
import en from '../../../shared/i18n/en/payroll.ts';

const font=createRequire(import.meta.url).resolve('@expo-google-fonts/noto-sans-arabic/400Regular/NotoSansArabic_400Regular.ttf');
export async function renderSlip(snapshot:typeof slips.$inferSelect['snapshot'],language:'ar'|'en'){
 const {line:l,month,number,run,paid,returned}=snapshot;
 const rtl=language==='ar',t=rtl?ar:en;
 const pdf=new PDFDocument({size:'A4',margin:40});
 const chunks:Buffer[]=[];
 const output=new Promise<string>((resolve,reject)=>{
  pdf.on('data',chunk=>chunks.push(chunk));
  pdf.on('error',reject);
  pdf.on('end',()=>resolve(Buffer.concat(chunks).toString('base64')));
 });
 const amount=(n:number)=>(n/100).toFixed(2);
 function text(value:string,x:number,y:number,width:number,right:boolean){
  const arabic=/[\u0600-\u06ff]/.test(value);
  // Shape Arabic as a complete run. PDFKit's default word cache reverses each word separately.
  pdf.font(arabic?font:'Helvetica').text(value,x,y,{width,align:right?'right':'left',
    ...(arabic?{features:['liga']}: {})});
 }
 pdf.fillColor('#105e59').fontSize(17);
 text(rtl?'مدار   قسيمة راتب':'Madar   Payslip',40,40,515,rtl);
 pdf.fontSize(11).fillColor('#172e44');
 let y=82;
 function row(label:string,value:string){
  if(y>720){pdf.addPage();y=45}
  const left=rtl?305:40,right=rtl?40:305;
  text(label,left,y,250,rtl);const bottom=pdf.y;
  text(value,right,y,250,!rtl);
  y=Math.max(bottom,pdf.y)+7;
  pdf.moveTo(40,y-4).lineTo(555,y-4).strokeColor('#d9e3ec').stroke();
 }
 row(t.title,run);row(rtl?'رقم القسيمة':'Payslip',number);row(t.month,month);
 row(t.employee,l.number);row(t.employee,rtl?l.name:l.nameEn||l.name);
 row(t.money,'SAR');
 const wage=l.source!.wage;
 for(const k of ['basic','housing','transport'] as const)row(t[k],wage[k]||'0');
 for(const extra of wage.extras)row(extra.name,extra.amount);
 row(t.servicePay,amount(l.service));row(t.overtime,amount(l.overtime));row(t.bonus,l.input.bonus||'0');
 row(t.insuranceLabel,l.input.insurance);row(t.loan,l.input.loan||'0');
 for(const a of l.adjustments){row(t[a.kind],a.number);row(t[a.kind],amount(a.amount))}
 row(t.additions,amount(l.additions));row(t.deductions,amount(l.deductions));row(t.net,amount(l.net));
 row(t.advance,amount(l.net-l.transfer));row(rtl?'المدفوع لاحقًا':'Subsequent payments',amount(paid));
 row(rtl?'المرتجع':'Returned funds',amount(returned));row(t.transfer,amount(l.transfer-paid+returned));
 pdf.end();
 return output;
}
