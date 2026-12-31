import PDFDocument from 'pdfkit';
import {createRequire} from 'node:module';
import type {slips} from '../../../database/schema/payroll-review.ts';
import ar from '../../../shared/i18n/ar/payroll.ts';
import en from '../../../shared/i18n/en/payroll.ts';

const resolveFont=createRequire(import.meta.url).resolve;
const regular=resolveFont('@expo-google-fonts/noto-sans-arabic/400Regular/NotoSansArabic_400Regular.ttf');
const bold=resolveFont('@expo-google-fonts/noto-sans-arabic/700Bold/NotoSansArabic_700Bold.ttf');
const money=new Intl.NumberFormat('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
const ink='#183348',teal='#105e59',muted='#465f71',rule='#d9e5ea';
type Snapshot=typeof slips.$inferSelect['snapshot'];

export async function renderSlip(snapshot:Snapshot,language:'ar'|'en',sample=false){
  const {line:l,month,number,run,paid,returned}=snapshot;
  const rtl=language==='ar',t=rtl?ar:en;
  const pdf=new PDFDocument({size:'A4',margin:0,info:{Title:t.slipTitle,Author:'Madar'}});
  const chunks:Buffer[]=[];
  const output=new Promise<string>((resolve,reject)=>{
    pdf.on('data',chunk=>chunks.push(chunk));
    pdf.on('error',reject);
    pdf.on('end',()=>resolve(Buffer.concat(chunks).toString('base64')));
  });
  const amount=(n:number)=>money.format(n/100);
  const decimal=(value:string)=>money.format(Number(value||0));
  const edge=38,width=pdf.page.width-2*edge;
  let page=0,y=0;
  // Logical offsets mirror the layout without reversing reference numbers or amounts.
  function box(start:number,top:number,w:number,h:number,color:string){
    pdf.rect(edge+(rtl?width-start-w:start),top,w,h).fill(color);
  }
  function label(value:string,start:number,top:number,w:number,size=10,strong=false,color=ink,end=false,measureOnly=false){
    const arabic=/[\u0600-\u06ff]/.test(value);
    pdf.font(arabic?(strong?bold:regular):(strong?'Helvetica-Bold':'Helvetica')).fontSize(size);
    // Shape each Arabic line as one run, including spaces.
    const options:PDFKit.Mixins.TextOptions=arabic?{features:['liga']}: {};
    const measure=(s:string)=>pdf.widthOfString(s,options);
    const x=edge+(rtl?width-start-w:start);
    let line='',baseline=top;
    function draw(){
      if(measureOnly)return;
      pdf.fillColor(color).text(line,x+(rtl!==end?w-measure(line):0),baseline,
        {...options,baseline:'alphabetic',lineBreak:false});
    }
    for(const word of value.split(/\s+/)){
      const next=line?line+' '+word:word;
      if(measure(next)<=w){line=next;continue}
      if(line){draw();baseline+=size*1.65;line=''}
      for(const char of word){
        if(line&&measure(line+char)>w){draw();baseline+=size*1.65;line=''}
        line+=char;
      }
    }
    draw();
    return baseline;
  }
  function header(){
    if(page>0)pdf.addPage();
    page++;
    box(0,34,width,3,teal);
    label(t.slipTitle,0,68,260,20,true,teal);
    label(sample?t.sampleSlip:t.money,264,66,width-264,10,true,teal,true);
    const refs=[[t.month,month],[t.runNumberLabel,run],[t.slipNumber,number]];
    y=0;
    refs.forEach(([key,value],i)=>{
      const start=i*width/3;
      label(key,start,95,width/3-8,9,false,muted);
      y=Math.max(y,label(value,start,113,width/3-8,11,true));
    });
    box(0,y+12,width,0.8,rule);
    label(t.employee,0,y+33,320,9,false,muted);
    label(t.staffNumber,335,y+33,width-335,9,false,muted);
    y=Math.max(label(rtl?l.name:l.nameEn||l.name,0,y+52,320,12,true),
      label(l.number,335,y+52,width-335,11,true))+14;
    box(0,789,width,0.8,rule);
    label(t.slipFooter,0,808,210,9,false,muted);
    label(String(page),width-40,808,40,10,true,muted,true);
    if(sample)label(t.money,215,808,width-260,9,false,muted);
  }
  let sectionTitle='';
  function section(title:string){
    sectionTitle=title;
    if(y+(title===t.paymentDetails?127:85)>780)header();
    y+=9;
    box(0,y,width,26,'#e5f2f0');
    box(0,y,3,26,teal);
    label(title,11,y+18,width-22,11,true,teal);
    y+=26;
  }
  function row(key:string,value:string,total=false,reference?:string){
    const description=(measureOnly:boolean)=>Math.max(
      label(key,11,y+16,reference?198:355,10,total,total?teal:ink,false,measureOnly),
      reference?label(reference,215,y+16,144,10,false,muted,false,measureOnly):0);
    if(description(true)+7>780){header();section(sectionTitle)}
    const bottom=description(false);
    label(value,width-154,y+16,143,total?11:10,total,total?teal:ink,true);
    y=bottom+7;
    box(0,y,width,0.6,rule);
  }
  const remaining=l.transfer-paid+returned;
  header();
  box(0,y,width,57,teal);
  for(const [offset,key,value] of [[0,t.netSalary,l.net],[width/2,t.balanceDue,remaining]] as const){
    label(key,offset+14,y+20,width/2-28,10,false,'#ffffff');
    label(amount(value),offset+14,y+44,width/2-28,18,true,'#ffffff');
  }
  box(width/2,y+10,0.7,37,'#8fc8c2');
  y+=62;
  const source=l.source!,wage=source.wage;
  section(t.wageComponents);
  for(const k of ['basic','housing','transport'] as const)row(t[k],decimal(wage[k]));
  for(const extra of wage.extras)row(extra.name,decimal(extra.amount));
  row(t.gross,amount(source.monthlyHalalas),true);
  section(t.periodCalculation);
  row(t.servicePay,amount(l.service));
  row(t.overtime,amount(l.overtime));
  row(t.bonus,decimal(l.input.bonus));
  for(const a of l.adjustments)if(a.kind==='credit')row(t.credit,amount(a.amount),false,a.number);
  row(t.additions,amount(l.additions),true);
  row(t.insuranceLabel,decimal(l.input.insurance));
  row(t.loan,decimal(l.input.loan));
  for(const a of l.adjustments)if(a.kind==='deduct')row(t.deduct,amount(a.amount),false,a.number);
  row(t.deductions,amount(l.deductions),true);
  row(t.netSalary,amount(l.net),true);
  section(t.paymentDetails);
  row(t.advance,amount(l.net-l.transfer));
  row(t.laterPayments,amount(paid));
  row(t.returnedFunds,amount(returned));
  row(t.balanceDue,amount(remaining),true);
  pdf.end();
  return output;
}
