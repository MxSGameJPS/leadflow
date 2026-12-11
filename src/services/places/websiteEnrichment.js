import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { isIP } from "node:net";
import { classifyWebsite, normalizePlaceLead, normalizePhoneDigits } from "./googlePlaces.js";

const exec = promisify(execFile);
const blocked = ["google.com","google.com.br","bing.com","brave.com","yahoo.com","duckduckgo.com","instagram.com","facebook.com","linkedin.com","tiktok.com","youtube.com","whatsapp.com","wa.me","tripadvisor.com","tripadvisor.com.br","guiamais.com.br","telelistas.net","econodata.com.br","cnpj.biz","solutudo.com.br","apontador.com.br","restaurantguru.com","yelp.com","reclameaqui.com.br","jusbrasil.com.br","mapquest.com","waze.com","linktr.ee","ifood.com.br"];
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

export async function enrichPlaceResults(result, {key=process.env.BRAVE_SEARCH_API_KEY,enabled=process.env.LEADFLOW_OBSCURA_ENABLED !== "false",search=findCandidates,read=readWithObscura,check=read===readWithObscura?checkObscura:async()=>{},budgetMs=180000}={}) {
  const rows = [...result.results];
  const pending = rows.map((lead,index)=>({lead,index})).filter(({lead})=>!lead.hasOwnSite);
  const summary = {eligible:pending.length,verified:0,notVerified:0,failed:0,skipped:0,status:"completed"};
  if (!enabled || !key) {
    summary.status = enabled ? "search_not_configured" : "disabled";
    summary.skipped = pending.length;
    return {...result,results:rows.map(lead=>lead.hasOwnSite?lead:{...lead,websiteEnrichment:{status:summary.status}}),websiteEnrichment:summary};
  }
  if (pending.length) {
    try { await check(); }
    catch {
      summary.status="browser_unavailable";summary.skipped=pending.length;
      return {...result,results:rows.map(lead=>lead.hasOwnSite?lead:{...lead,websiteEnrichment:{status:summary.status}}),websiteEnrichment:summary};
    }
  }
  const deadline = AbortSignal.timeout(budgetMs);
  let cursor=0;
  async function worker() {
    while (cursor < pending.length) {
      const {lead,index}=pending[cursor++];
      if (deadline.aborted) {summary.skipped++;rows[index]={...lead,websiteEnrichment:{status:"budget_exhausted"}};continue;}
      if (!lead.phone || !lead.city || !lead.name) {summary.skipped++;rows[index]={...lead,websiteEnrichment:{status:"insufficient_identity"}};continue;}
      try {
        const urls=await search(lead,{key,country:result.filters?.country || "BR",signal:AbortSignal.any([deadline,AbortSignal.timeout(10000)])});
        let found=null, errors=0;
        for (const url of urls.slice(0,3)) {
          if (deadline.aborted) break;
          try {
            const page=await read(url,{signal:deadline});
            found=verifyWebsite(lead,page,result.filters?.country || "BR");
            if (found) break;
          } catch { errors++; }
        }
        if (found) {rows[index]=applyWebsite(lead,found,result.filters);summary.verified++;}
        else if (deadline.aborted) {summary.skipped++;rows[index]={...lead,websiteEnrichment:{status:"budget_exhausted"}};}
        else if (errors) {summary.failed++;rows[index]={...lead,websiteEnrichment:{status:"verification_error"}};}
        else {summary.notVerified++;rows[index]={...lead,websiteEnrichment:{status:"not_verified"}};}
      } catch {summary.failed++;rows[index]={...lead,websiteEnrichment:{status:"search_error"}};}
    }
  }
  await Promise.all(Array.from({length:Math.min(2,pending.length)},worker));
  if (summary.failed || summary.skipped) summary.status="partial";
  return {...result,results:rows,websiteEnrichment:summary};
}
