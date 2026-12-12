import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { isIP } from "node:net";
import { searchExaWebsiteUrls } from "./exaWebsiteSearch.js";
import { classifyWebsite, normalizePlaceLead, normalizePhoneDigits } from "./googlePlaces.js";

const exec = promisify(execFile);
const blocked = ["google.com","google.com.br","bing.com","brave.com","yahoo.com","duckduckgo.com","instagram.com","facebook.com","linkedin.com","tiktok.com","youtube.com","whatsapp.com","wa.me","tripadvisor.com","tripadvisor.com.br","guiamais.com.br","telelistas.net","econodata.com.br","cnpj.biz","solutudo.com.br","apontador.com.br","restaurantguru.com","yelp.com","reclameaqui.com.br","jusbrasil.com.br","mapquest.com","waze.com","linktr.ee","ifood.com.br","wikipedia.org","wikidata.org","r.jina.ai"];
const normalize = value => String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[^a-z0-9]+/g," ").trim();
const contains = (text,value) => Boolean(normalize(value)) && (" "+normalize(text)+" ").includes(" "+normalize(value)+" ");

export function candidateUrl(value) {
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase().replace(/\.$/,"");
    if (!["http:","https:"].includes(url.protocol) || url.username || url.password || url.port || !host.includes(".") || isIP(host.replace(/^\[|\]$/g,"")) || /\.(local|internal|localhost|test|invalid|onion)$/.test(host)) return null;
    if (blocked.some(domain => host === domain || host.endsWith("."+domain)) || !classifyWebsite(url.href).hasOwnSite) return null;
    url.hash = "";
    return url.href;
  } catch { return null; }
}

const publicMail = new Set(["gmail.com","googlemail.com","hotmail.com","hotmail.com.br","outlook.com","outlook.com.br","live.com","live.com.br","msn.com","yahoo.com","yahoo.com.br","icloud.com","me.com","aol.com","proton.me","protonmail.com","uol.com.br","bol.com.br","terra.com.br","ig.com.br","globo.com","zipmail.com.br","r7.com","outlook.pt","sapo.pt"]);

export function emailDomainCandidate(email) {
  const match = String(email || "").trim().match(/^[^@\s]+@([a-z0-9.-]+\.[a-z]{2,})$/i);
  if (!match) return null;
  const host=match[1].toLowerCase();
  if (publicMail.has(host)) return null;
  return candidateUrl("https://"+host);
}

export function verifyWebsite(lead, page, country = "BR") {
  const site = candidateUrl(page?.url);
  if (!site || !lead.name || !contains(page.title,lead.name)) return null;
  const text = String(page.text || "").slice(0,50000);
  if (!contains(text,lead.city)) return null;
  const expected = normalizePhoneDigits(lead.phone,country);
  const phones = [...(text.match(/(?:\+?\d{1,3}[\s.-]?)?\(?\d{2,3}\)?[\s.-]?\d{4,5}[\s.-]?\d{4}/g) || []), ...(Array.isArray(page.phones) ? page.phones : [])];
  const matchesPhone = expected && phones.some(phone => normalizePhoneDigits(String(phone).replace(/^tel:/i,""),country) === expected);
  if (!matchesPhone) return null;
  return {site, source:"obscura", evidence:"Nome no título, cidade e telefone correspondentes", checkedAt:new Date().toISOString()};
}

export async function findCandidates(lead, {key,fetchImpl=fetch,country="BR",signal}={}) {
  const q = [lead.name,lead.city,lead.location,"site oficial"].filter(Boolean).join(" ").slice(0,300);
  const url = new URL("https://api.search.brave.com/res/v1/web/search");
  url.search = new URLSearchParams({q,count:"5",country,search_lang:"pt"});
  const response = await fetchImpl(url,{headers:{"X-Subscription-Token":key,Accept:"application/json"},signal:signal || AbortSignal.timeout(10000),cache:"no-store"});
  if (!response.ok) throw new Error("Busca web HTTP "+response.status);
  const data = await response.json();
  return [...new Set((data.web?.results || []).map(item=>candidateUrl(item.url)).filter(Boolean))].slice(0,3);
}

const extract = '({url:location.href,title:document.title,text:(document.body?.innerText||"").slice(0,50000),phones:Array.from(document.querySelectorAll("a[href^=tel]")).slice(0,30).map(a=>a.getAttribute("href"))})';

function browserEnv() {
  return Object.fromEntries(Object.entries(process.env).filter(([name]) => /^(path|pathext|systemroot|windir|comspec|temp|tmp|home|userprofile|appdata|localappdata)$/i.test(name)));
}

async function checkObscura() {
  await exec(process.env.OBSCURA_BIN || "obscura",["--version"],{env:browserEnv(),shell:false,windowsHide:true,timeout:5000,maxBuffer:8192});
}

export async function readWithObscura(url,{binary=process.env.OBSCURA_BIN || "obscura",signal}={}) {
  if (!candidateUrl(url)) throw new Error("URL candidata inválida");
  const env = browserEnv();
  const {stdout} = await exec(binary,["fetch",url,"--obey-robots","--timeout","12","--quiet","--eval",extract],{env,shell:false,windowsHide:true,timeout:18000,maxBuffer:512*1024,signal});
  return JSON.parse(stdout.trim());
}

export function applyWebsite(lead, finding, filters) {
  const normalized = normalizePlaceLead({...lead,site:finding.site,rating:lead.googleRating,reviews:lead.googleReviews},filters,{source:lead.source,reasonPrefix:"Encontrado no Google Maps; site verificado por pesquisa complementar com Obscura"});
  return {...lead,...normalized,instagram:lead.instagram || normalized.instagram,websiteEnrichment:{status:"verified",...finding}};
}

export function websiteSearchProvider(value = process.env.LEADFLOW_WEBSITE_SEARCH_PROVIDER, key = process.env.BRAVE_SEARCH_API_KEY) {
  const provider = String(value || "auto").trim().toLowerCase();
  if (provider === "exa") return "exa";
  if (provider === "none") return "none";
  if (provider === "brave" || provider === "auto") return String(key || "").trim() ? "brave" : "none";
  return "none";
}

export async function enrichPlaceResults(result, {key=process.env.BRAVE_SEARCH_API_KEY,provider=websiteSearchProvider(undefined,key),exaSearch=searchExaWebsiteUrls,enabled=process.env.LEADFLOW_OBSCURA_ENABLED !== "false",search=findCandidates,read=readWithObscura,check=read===readWithObscura?checkObscura:async()=>{},budgetMs=180000}={}) {
  const rows = [...result.results];
  const pending = rows.map((lead,index)=>({lead,index})).filter(({lead})=>!lead.hasOwnSite);
  const searchProvider = websiteSearchProvider(provider,key);
  const webSearchConfigured = searchProvider !== "none";
  const summary = {eligible:pending.length,verified:0,notVerified:0,failed:0,skipped:0,status:"completed",webSearchConfigured,searchProvider,searchRequests:0,candidatePages:0,statusCounts:{},errorCounts:{}};
  const safeErrors = new Set(["COMMAND_TIMEOUT","COMMAND_NOT_FOUND","COMMAND_EXIT","COMMAND_FAILED","COMMAND_UNSAFE_ARGUMENT","EXA_NO_URLS","EXA_PROTOCOL_ERROR","ENOENT","ETIMEDOUT","ABORT_ERR"]);
  function recordError(error,stage) {
    const code = safeErrors.has(error?.code) ? error.code : error instanceof SyntaxError ? "INVALID_JSON" : error?.killed ? "TIMEOUT" : "UNKNOWN";
    const label = stage + ":" + code;
    summary.errorCounts[label]=(summary.errorCounts[label] || 0)+1;
    return code;
  }
  function finish(finalRows=rows) {
    for (const row of finalRows) {
      const status=row.websiteEnrichment?.status;
      if (status) summary.statusCounts[status]=(summary.statusCounts[status] || 0)+1;
    }
    if (pending.length) console.info("[LeadFlow website enrichment]",JSON.stringify(summary));
    return {...result,results:finalRows,websiteEnrichment:summary};
  }
  let providerFailed = false;
  let exaSearchCount = 0;
  if (!enabled) {
    summary.status = "disabled";
    summary.skipped = pending.length;
    return finish(rows.map(lead=>lead.hasOwnSite?lead:{...lead,websiteEnrichment:{status:summary.status}}));
  }
  if (pending.some(({lead})=>lead.phone && lead.city && lead.name && (webSearchConfigured || emailDomainCandidate(lead.email)))) {
    try { await check(); }
    catch (error) {
      recordError(error,"browser_check");
      summary.status="browser_unavailable";summary.skipped=pending.length;
      return finish(rows.map(lead=>lead.hasOwnSite?lead:{...lead,websiteEnrichment:{status:summary.status}}));
    }
  }
  const expiresAt = Date.now() + budgetMs;
  const deadline = AbortSignal.timeout(budgetMs);
  let cursor=0;
  async function worker() {
    while (cursor < pending.length) {
      const {lead,index}=pending[cursor++];
      if (deadline.aborted) {summary.skipped++;rows[index]={...lead,websiteEnrichment:{status:"budget_exhausted"}};continue;}
      if (!lead.phone || !lead.city || !lead.name) {summary.skipped++;rows[index]={...lead,websiteEnrichment:{status:"insufficient_identity"}};continue;}
      try {
        const domain=emailDomainCandidate(lead.email);
        if (!webSearchConfigured && !domain) {summary.skipped++;rows[index]={...lead,websiteEnrichment:{status:"search_not_configured"}};continue;}
        let found=null, errors=0, searchFailed=false, searchErrorCode=null;
        async function inspect(url) {
          if (deadline.aborted) return;
          summary.candidatePages++;
          try { found=verifyWebsite(lead,await read(url,{signal:deadline}),result.filters?.country || "BR"); }
          catch (error) { errors++; recordError(error,"navigation"); }
        }
        if (domain) await inspect(domain);
        if (!found && webSearchConfigured && !deadline.aborted) {
          let urls=[];
          if (searchProvider === "exa" && (providerFailed || exaSearchCount >= 20)) {
            summary.skipped++;
            rows[index]={...lead,websiteEnrichment:{status:providerFailed?"search_provider_unavailable":"search_budget_exhausted"}};
            continue;
          }
          try {
            summary.searchRequests++;
            if (searchProvider === "exa") {
              exaSearchCount++;
              urls=await exaSearch(lead,{signal:deadline,timeoutMs:Math.max(1000,Math.min(45000,expiresAt-Date.now()))});
            } else {
              urls=await search(lead,{key,country:result.filters?.country || "BR",signal:AbortSignal.any([deadline,AbortSignal.timeout(10000)])});
            }
          } catch (error) {
            errors++;
            searchFailed=true;
            searchErrorCode=recordError(error,"search");
            if (searchProvider === "exa") providerFailed=true;
          }
          for (const url of [...new Set(urls)].map(candidateUrl).filter(url=>url && url!==domain).slice(0,3)) {
            await inspect(url);
            if (found || deadline.aborted) break;
          }
        }
        if (found) {rows[index]=applyWebsite(lead,found,result.filters);summary.verified++;}
        else if (deadline.aborted) {summary.skipped++;rows[index]={...lead,websiteEnrichment:{status:"budget_exhausted"}};}
        else if (searchFailed) {summary.failed++;rows[index]={...lead,websiteEnrichment:{status:"search_error",errorCode:searchErrorCode}};}
        else if (errors) {summary.failed++;rows[index]={...lead,websiteEnrichment:{status:"verification_error"}};}
        else {summary.notVerified++;rows[index]={...lead,websiteEnrichment:{status:webSearchConfigured?"not_verified":"domain_not_verified"}};}
      } catch (error) {summary.failed++;rows[index]={...lead,websiteEnrichment:{status:"search_error",errorCode:recordError(error,"enrichment")}};}
    }
  }
  await Promise.all(Array.from({length:Math.min(2,pending.length)},worker));
  if (summary.failed || summary.skipped) summary.status="partial";
  return finish();
}
