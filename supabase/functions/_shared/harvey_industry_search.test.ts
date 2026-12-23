import {parseIndustrySearch,executeIndustrySearch} from "./harvey_industry_search.ts";
const assert=(v:unknown,m:string)=>{if(!v)throw new Error(m)};
Deno.test("industry state search preserves exact vertical through refinements",()=>{
 const p=parseIndustrySearch("Find 25 Electronics companies in Georgia");
 assert(p?.vertical==="Electronics"&&p.state==="Georgia","exact source fields");
 assert(parseIndustrySearch("Only Texas","Find 25 Electronics companies in Georgia")?.vertical==="Electronics","industry preserved");
 assert(parseIndustrySearch("Only 10","Find 25 Electronics companies in Georgia")?.limit===10,"limit");
 for(const q of ["Find 25 technology companies in Georgia","Find 25 Electronics companies in Georgia importing from Germany","Find 25 Electronics companies in Georgia ranked by TEU"])assert(!parseIndustrySearch(q),q);
});
Deno.test("industry query is bounded and applies exact recorded vertical",async()=>{
 const calls:unknown[][]=[];
 const q:any={select(){return q},eq(...a:unknown[]){calls.push(a);return q},ilike(...a:unknown[]){calls.push(a);return q},order(){return q},limit(n:number){calls.push(["limit",n]);return Promise.resolve({data:[],error:null})}};
 const result=await executeIndustrySearch({from:(t:string)=>{calls.push(["table",t]);return q}},{vertical:"Electronics",state:"Georgia",limit:10});
 assert(result.ok&&calls.some(x=>x[0]==="vertical"&&x[1]==="Electronics")&&calls.some(x=>x[0]==="state"&&x[1]==="Georgia")&&calls.some(x=>x[0]==="limit"&&x[1]===11),"exact filters");
});
