import { exactState, type DirectoryToolPlan } from "./harvey_company_tool.ts";
import { planForwarderLookup } from "./harvey_forwarder_plan.ts";

type Scope = { state: string; limit: number; provider: string | null; exclude: boolean };
const providerPattern = "DSV(?: air and sea)?|Expeditors|Kuehne(?:\\s*\\+\\s*| and | )Nagel|BCO direct|direct to carrier";
const pattern = new RegExp("^(?:find|show|list|get|give me) (?:(\\d{1,3}) )?companies in ([a-z ]+?)(?: (?:using|with historical records for) (" + providerPattern + "))?(?:[;,]? exclude (?:freight forwarders|logistics companies))?$", "i");
const prefixPattern = new RegExp("^(?:find|show|list|get|give me) (?:(\\d{1,3}) )?([a-z ]+?) companies(?: (?:using|with historical records for) (" + providerPattern + "))?(?:[;,]? exclude (?:freight forwarders|logistics companies))?$", "i");
function clean(value: string) { return value.trim().replace(/[?.!]$/, "").replace(/\s+/g, " "); }
function toQuestion(s: Scope) {
  return "Find " + s.limit + " companies in " + s.state + (s.provider ? " using " + s.provider + (s.exclude ? "; exclude freight forwarders" : "") : "");
}
function check(s: Scope): boolean {
  if (s.provider) {
    const {plan} = planForwarderLookup(toQuestion(s));
    return !!plan && plan.state === s.state && plan.limit === s.limit && plan.excludeLogisticsCompanies === s.exclude;
  }
  return !s.exclude && s.limit >= 1 && s.limit <= 25;
}
export function parseScopedQuestion(question: string): Scope | null {
  const q=clean(question);
  const m=q.match(pattern) ?? q.match(prefixPattern);
  if (!m) return null;
  const state=exactState(m[2]),limit=m[1]?Number(m[1]):25,provider=m[3]??null;
  if (typeof state !== "string") return null;
  const scope={state,limit,provider,exclude:/\bexclude\b/i.test(q)};
  return check(scope)?scope:null;
}
export function resolveScopedQuestion(question: string, previousQuestion?: string):
  {question:string; directory:DirectoryToolPlan|null; scope:Scope} | null {
  let scope=parseScopedQuestion(question);
  if (!scope && previousQuestion) {
    const previous=parseScopedQuestion(previousQuestion),q=clean(question);
    if (!previous) return null;
    const stateMatch=q.match(/^(?:what about (?:companies in )?|only (?:companies in )?|switch to |change (?:the )?state to |in )([a-z ]+)$/i);
    const limitMatch=q.match(/^(?:show|list|limit to|just|only) (\d{1,3})(?: companies| results)?$/i);
    if (stateMatch) {
      const state=exactState(stateMatch[1]);
      if(typeof state==="string")scope={...previous,state};
    } else if(limitMatch) scope={...previous,limit:Number(limitMatch[1])};
    else if (/^(?:exclude|remove) (?:freight forwarders|logistics companies)$/i.test(q) && previous.provider) scope={...previous,exclude:true};
    if (!scope || !check(scope)) return null;
  }
  if (!scope) return null;
  return {question:toQuestion(scope),scope,directory:scope.provider?null:{tool:"directory_company_search",company:null,state:scope.state,limit:scope.limit}};
}
export function looksLikeRefinement(question:string):boolean {
  return /^(?:what about|only|just|instead|switch to|change|limit to|exclude|remove|same|in\s|show\s+\d+\s*(?:companies|results)?$|list\s+\d+\s*(?:companies|results)?$)/i.test(clean(question));
}
