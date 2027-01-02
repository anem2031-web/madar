export type Consent = {revision:number;required:boolean};
export type Request =
  | {kind:'settings'}
  | {kind:'configure';revision:number;operationId:string;required:boolean}
  | {kind:'balance';employeeId:string;effective?:string;before?:string}
  | {kind:'preview';employeeId:string;start:string;end:string;revision:string}
  | {kind:'agreement';employeeId:string;effective:string;days:number;revision:string;operationId:string;consentDate?:string;reference?:string};
export type Issue='clock'|'service'|'inactive'|'policy'|'accrualPolicy'|'opening'|'rest'|'dates'|'empty'|'booking'|'retro'|'settlement'|'consent'|'minimum'|'stale'|'unsupported'|'invalid'|'gap'|'routing'|'future';
export type Rate={minimum:number;days:number;monthly:string};
export type Statement={from:string;through:string;effective:string;kind:string;year:string;amount:string;source:string};
export type Balance={revision:string;today:string;effective:string;resume:string|null;rule:Consent;
  rate:Rate|null;issue?:Issue;opening:string|null;reserved:string;available:string|null;postedAsOf?:string;
  prior:{reference:string;start:string;end:string;days:string;included:boolean}[];
  history:{effective:string;days:number;previous:number}[];
  entries:Statement[];next:string|null;last:string|null;pending:boolean};
export type Preview={days:number;extension:number;back:string;possible:string;shortfall:string;expected:string;
  detail:{day:string;effect:'counted'|'rest'|'holiday'|'extend'}[]};
export type Outcome={kind:'issue';issue:Issue}|{kind:'settings';rule:Consent}|{kind:'balance';value:Balance}
  |{kind:'preview';value:Preview}|{kind:'saved';id:string};
