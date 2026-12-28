import {Days,zero} from './math.ts';

// The balance includes this request's hold. Subtract only competing reservations.
export function annualCoverage(days:number,balance:Days,otherHolds:Days=zero){
  if(!Number.isSafeInteger(days)||days<=0||otherHolds.n<0n)throw Error('Invalid annual coverage');
  const requested=new Days(BigInt(days));
  const available=balance.add(otherHolds.scale(-1));
  const covered=available.n<=0n?zero:available.n>=requested.n*available.d?requested:available;
  return {covered,shortfall:requested.add(covered.scale(-1))};
}
