// Rational days: retain exact signed fractions until final display.
export class Days {
  readonly n:bigint;readonly d:bigint;
  constructor(n:bigint,d=1n){this.n=n;this.d=d;if(d<=0n)throw Error('Invalid denominator')}
  static decimal(s:string){
    if(!/^-?\d+(\.\d+)?$/.test(s))throw Error('Invalid amount');
    return new Days(BigInt(s.replace('.','')),10n**BigInt(s.split('.')[1]?.length??0));
  }
  add(b:Days){
    const n=this.n*b.d+b.n*this.d,d=this.d*b.d;
    let x=n<0n?-n:n,y=d;
    while(y)[x,y]=[y,x%y];
    return new Days(n/x,d/x);
  }
  scale(n:number,d=1){return new Days(this.n*BigInt(n),this.d*BigInt(d))}
  text(){
    const a=((this.n<0n?-this.n:this.n)*200n+this.d)/(2n*this.d);
    return (this.n<0n&&a?'-':'')+(a/100n)+'.'+String(a%100n).padStart(2,'0');
  }
}
export const zero=new Days(0n);
