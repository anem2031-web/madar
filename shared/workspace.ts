export type Command={permission:string}&(
  |{op:'home';month:string}
  |{op:'header'}
  |{op:'favorites';paths:string[];version:number}
  |{op:'publish';kind:'announcement'|'event';day:string;title:string;body:string;id:string});
export type Post={id:string;kind:string;day:string;title:string;body:string};
export type Overview={paths:string[];version:number;conflict?:boolean;pending?:number;alerts?:number;other?:number;
  vacancies?:{id:string;title:string;due:string}[];birthdays?:{name:string;en:string|null;day:string}[];
  linked?:string|null;posts?:Post[];more?:boolean;groups?:{branchId:string;departmentId:string;name:string;nameEn:string|null;branch:string;branchEn:string|null;active:number;total:number}[]};
export function validFavorites(paths:unknown,allowed:string[]){
  return Array.isArray(paths)&&paths.length<=8&&new Set(paths).size===paths.length&&paths.every(p=>allowed.includes(p));
}
export function validDay(day:unknown):day is string{
  return typeof day==='string'&&/^(19|20|21)\d\d-\d\d-\d\d$/.test(day)&&!isNaN(Date.parse(day))&&new Date(day).toISOString().startsWith(day);
}
