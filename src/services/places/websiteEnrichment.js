import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { isIP } from "node:net";
import { searchExaWebsiteUrls } from "./exaWebsiteSearch.js";
import { classifyWebsite, normalizePlaceLead, normalizePhoneDigits } from "./googlePlaces.js";

const exec = promisify(execFile);
const blocked = ["google.com","google.com.br","bing.com","brave.com","yahoo.com","duckduckgo.com","instagram.com","facebook.com","linkedin.com","tiktok.com","youtube.com","whatsapp.com","wa.me","tripadvisor.com","tripadvisor.com.br","guiamais.com.br","telelistas.net","econodata.com.br","cnpj.biz","solutudo.com.br","apontador.com.br","restaurantguru.com","yelp.com","reclameaqui.com.br","jusbrasil.com.br","mapquest.com","waze.com","linktr.ee","ifood.com.br","wikipedia.org","wikidata.org","r.jina.ai","guiafacil.com","superplano.com.br","portalmicropigmentacao.com.br","guiasaudebrasil.com.br","agendarconsulta.com","cylex.com.br","guiapj.com.br","casadosdados.com.br","efirma.com.br","cebes.com.br","b2bleads.com.br"];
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

export function selectWebsiteCandidates(urls, alreadyVisited = [], limit = 3) {
  const visited = new Set(alreadyVisited.map(candidateUrl).filter(Boolean));
  const hosts = new Set([...visited].map(url => new URL(url).hostname.replace(/^www\./i, "")));
  const first = [], remaining = [];
  for (const value of urls) {
    const url = candidateUrl(value);
    if (!url || visited.has(url)) continue;
    visited.add(url);
    const host = new URL(url).hostname.replace(/^www\./i, "");
    if (hosts.has(host)) remaining.push(url);
    else { hosts.add(host); first.push(url); }
  }
  return [...first, ...remaining].slice(0, limit);
}

const publicMail = new Set(["gmail.com","googlemail.com","hotmail.com","hotmail.com.br","outlook.com","outlook.com.br","live.com","live.com.br","msn.com","yahoo.com","yahoo.com.br","icloud.com","me.com","aol.com","proton.me","protonmail.com","uol.com.br","bol.com.br","terra.com.br","ig.com.br","globo.com","zipmail.com.br","r7.com","outlook.pt","sapo.pt"]);

export function emailDomainCandidate(email) {
  const match = String(email || "").trim().match(/^[^@\s]+@([a-z0-9.-]+\.[a-z]{2,})$/i);
  if (!match) return null;
  const host=match[1].toLowerCase();
  if (publicMail.has(host)) return null;
  return candidateUrl("https://"+host);
}

export const WEBSITE_VERIFICATION_VERSION = 4;
const genericBrandWords = new Set(["a","o","as","os","de","da","do","das","dos","e","ltda","me","eireli","empresa","centro","clinica","clinic","clinicas","consultorio","odontologia","odontologica","estetica","radiologia","padaria","loja","restaurante","moda","roupas","servicos","comercio","brasil","oficial","site","crossfit","academia","gym","fitness"]);
const professionalTitles = new Map([
  ["psicologa",["psico","psicologia"]],["psicologo",["psico","psicologia"]],
  ["dentista",["odonto"]],["odontologista",["odonto"]],
  ["nutricionista",["nutri"]],["fisioterapeuta",["fisio"]],
  ["advogada",[]],["advogado",[]],["medica",[]],["medico",[]],
]);
function professionalIdentity(name) {
  const words=normalize(name).split(" ").filter(Boolean);
  const title=words[0];
  if(!professionalTitles.has(title))return null;
  const identity=words.slice(1);
  if(identity.length<2 || identity.some(word=>genericBrandWords.has(word)) || identity.join("").length<7)return null;
  return {identity,aliases:[title,...professionalTitles.get(title)]};
}
const supportedSuffixes = ["com.br","net.br","org.br","emp.br","med.br","odo.br","adv.br","com.pt","co.ao","co.mz","com","net","org","pt","ao","mz","br","store","shop","clinic","online","site","io"];

export function hasBusinessDomainIdentity(name, value) {
  const url = candidateUrl(value);
  if (!url) return false;
  const parsed = new URL(url);
  let pathname;
  try { pathname = decodeURIComponent(parsed.pathname); } catch { return false; }
  if (/(?:^|\/)(?:diretorio|directory|outros-estabelecimentos|encontre|consulta-cnpj|ficha|fichas|listings|affiliate|affiliates|afiliados|franquias|franchise|franchises)(?:\/|$)/i.test(pathname)) return false;
  if (/(?:^|\/)(?:gym|gyms|store|stores|loja|lojas|unidade|unidades|branch|branches|location|locations)\/\d+(?:\/|$)/i.test(pathname)) return false;
  const host = parsed.hostname.toLowerCase().replace(/\.$/,"").replace(/^www\./,"");
  const suffix = supportedSuffixes.find(item => host.endsWith("." + item));
  if (!suffix) return false;
  const label = host.slice(0,-suffix.length-1);
  if (!label || label.includes(".")) return false;
  const brand = normalize(label).replace(/ /g,"");
  const words = normalize(name).split(" ").filter(Boolean);
  const compact = words.join("");
  const distinctive = words.filter(word => !genericBrandWords.has(word));
  if (!distinctive.some(word => word.length >= 4) || brand.length < 5) return false;
  if (brand === compact || brand === distinctive.join("")) return true;
  const professional=professionalIdentity(name);
  if(!professional)return false;
  const full=professional.identity.join("");
  return brand===full || professional.aliases.some(alias=>brand===alias+full || brand===full+alias);
}

export function evaluateWebsiteEvidence(lead, page, country = "BR") {
  const site = candidateUrl(page?.url);
  const professional=professionalIdentity(lead.name);
  const titleMatches=Boolean(lead.name && (contains(page?.title,lead.name) || (professional && contains(page?.title,professional.identity.join(" ")))));
  const text = String(page?.text || "").slice(0,50000);
  const expected = normalizePhoneDigits(lead.phone,country);
  const phones = [...(text.match(/(?:\+?\d{1,3}[\s.-]?)?\(?\d{2,3}\)?[\s.-]?\d{4,5}[\s.-]?\d{4}/g) || []), ...(Array.isArray(page?.phones) ? page?.phones : [])];
  const matchesPhone = Boolean(expected && phones.some(phone => normalizePhoneDigits(String(phone).replace(/^tel:/i,""),country) === expected));
  return {eligibleUrl:Boolean(site),domainIdentity:Boolean(site && hasBusinessDomainIdentity(lead.name,site)),titleMatches,cityMatches:contains(text,lead.city),phoneMatches:matchesPhone};
}

export function verifyWebsite(lead, page, country = "BR") {
  const evidence=evaluateWebsiteEvidence(lead,page,country);
  if(!Object.values(evidence).every(Boolean))return null;
  return {site:candidateUrl(page.url), source:"obscura", evidence:"Domínio compatível com a identidade distintiva completa, nome no título, cidade e telefone correspondentes", verificationVersion:WEBSITE_VERIFICATION_VERSION, checkedAt:new Date().toISOString()};
}

export async function findCandidates(lead, {key,fetchImpl=fetch,country="BR",signal}={}) {
  const q = [lead.name,lead.city,lead.location,"site oficial"].filter(Boolean).join(" ").slice(0,300);
  const url = new URL("https://api.search.brave.com/res/v1/web/search");
  url.search = new URLSearchParams({q,count:"5",country,search_lang:"pt"});
  const response = await fetchImpl(url,{headers:{"X-Subscription-Token":key,Accept:"application/json"},signal:signal || AbortSignal.timeout(10000),cache:"no-store"});
  if (!response.ok) throw new Error("Busca web HTTP "+response.status);
  const data = await response.json();
  return [...new Set((data.web?.results || []).map(item=>candidateUrl(item.url)).filter(Boolean))].slice(0,5);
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

export function classifyEnrichmentError(error, stage) {
  const safeErrors = new Set(["COMMAND_TIMEOUT","COMMAND_NOT_FOUND","COMMAND_EXIT","COMMAND_FAILED","COMMAND_UNSAFE_ARGUMENT","EXA_NO_URLS","EXA_PROTOCOL_ERROR","ENOENT","ETIMEDOUT","ABORT_ERR","ERR_CHILD_PROCESS_STDIO_MAXBUFFER"]);
  if (error?.name === "AbortError" || error?.code === "ABORT_ERR") return "ABORT_ERR";
  if (error?.killed || error?.name === "TimeoutError") return "TIMEOUT";
  if (error instanceof SyntaxError) return "INVALID_JSON";
  if (stage === "navigation" || stage === "browser_check") {
    const stderr = typeof error?.stderr === "string" ? error.stderr.slice(0,8192) : "";
    if (/\b(?:robots\.txt|robots policy)\b/i.test(stderr) && /\b(?:denied|disallowed|blocked|forbidden|not allowed|refused)\b/i.test(stderr)) return "ROBOTS_RESTRICTED";
    if (/\b(?:timed out|timeout|deadline exceeded)\b/i.test(stderr)) return "TIMEOUT";
    if (/\b(?:certificate|TLS handshake|SSL error)\b/i.test(stderr)) return "TLS_ERROR";
    if (/\b(?:DNS|failed to resolve|name resolution|no such host)\b/i.test(stderr)) return "DNS_ERROR";
    if (/\b(?:connection refused|connection reset|network unreachable|connection closed)\b/i.test(stderr)) return "NETWORK_ERROR";
    const http = stderr.match(/\bHTTP(?:\/[0-9.]+)?(?:\s+(?:status(?:\s+code)?|error))?\s*[:=]?\s*([45][0-9]{2})\b/i);
    if (http) return "HTTP_" + http[1];
    if (typeof error?.code === "number" && Number.isInteger(error.code) && error.code >= 0 && error.code <= 4294967295) return "BROWSER_EXIT_" + error.code;
    if (["SIGTERM","SIGKILL","SIGABRT","SIGSEGV","SIGINT"].includes(error?.signal)) return "BROWSER_" + error.signal;
  }
  if (safeErrors.has(error?.code)) return error.code;
  return "UNKNOWN";
}

export async function enrichPlaceResults(result, {key=process.env.BRAVE_SEARCH_API_KEY,provider=websiteSearchProvider(undefined,key),exaSearch=searchExaWebsiteUrls,enabled=process.env.LEADFLOW_OBSCURA_ENABLED !== "false",search=findCandidates,read=readWithObscura,check=read===readWithObscura?checkObscura:async()=>{},budgetMs=180000,signal,onProgress=()=>{}}={}) {
  const rows = [...result.results];
  const pending = rows.map((lead,index)=>({lead,index})).filter(({lead})=>!lead.hasOwnSite);
  const searchProvider = websiteSearchProvider(provider,key);
  const webSearchConfigured = searchProvider !== "none";
  const summary = {eligible:pending.length,verified:0,notVerified:0,failed:0,skipped:0,restricted:0,status:"completed",webSearchConfigured,searchProvider,searchRequests:0,candidatePages:0,readablePages:0,statusCounts:{},errorCounts:{}};
  function recordError(error,stage) {
    const code = classifyEnrichmentError(error,stage);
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
  const timeout = AbortSignal.timeout(budgetMs);
  const deadline = signal ? AbortSignal.any([timeout,signal]) : timeout;
  let cursor=0;
  async function worker() {
    while (cursor < pending.length) {
      const {lead,index}=pending[cursor++];
      if (deadline.aborted) {summary.skipped++;rows[index]={...lead,websiteEnrichment:{status:signal?.aborted?"cancelled":"budget_exhausted"}};onProgress(rows[index]);continue;}
      if (!lead.phone || !lead.city || !lead.name) {summary.skipped++;rows[index]={...lead,websiteEnrichment:{status:"insufficient_identity"}};onProgress(rows[index]);continue;}
      try {
        const domain=emailDomainCandidate(lead.email);
        if (!webSearchConfigured && !domain) {summary.skipped++;rows[index]={...lead,websiteEnrichment:{status:"search_not_configured"}};continue;}
        let found=null, errors=0, restrictedPages=0, searchFailed=false, searchErrorCode=null;
        async function inspect(url) {
          if (deadline.aborted) return;
          summary.candidatePages++;
          try {
            const page=await read(url,{signal:deadline});
            if (!page || typeof page.url !== "string" || typeof page.title !== "string" || typeof page.text !== "string") throw new SyntaxError("Resposta do navegador incompatível.");
            summary.readablePages++;
            found=verifyWebsite(lead,page,result.filters?.country || "BR");
          }
          catch (error) {
            if (recordError(error,"navigation") === "ROBOTS_RESTRICTED") restrictedPages++;
            else errors++;
          }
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
          for (const url of selectWebsiteCandidates(urls, domain ? [domain] : [])) {
            await inspect(url);
            if (found || deadline.aborted) break;
          }
        }
        if (found) {rows[index]=applyWebsite(lead,found,result.filters);summary.verified++;}
        else if (deadline.aborted) {summary.skipped++;rows[index]={...lead,websiteEnrichment:{status:signal?.aborted?"cancelled":"budget_exhausted"}};}
        else if (searchFailed) {summary.failed++;rows[index]={...lead,websiteEnrichment:{status:"search_error",errorCode:searchErrorCode}};}
        else if (errors) {summary.failed++;rows[index]={...lead,websiteEnrichment:{status:"verification_error"}};}
        else if (restrictedPages) {summary.restricted++;rows[index]={...lead,websiteEnrichment:{status:"access_restricted"}};}
        else {summary.notVerified++;rows[index]={...lead,websiteEnrichment:{status:webSearchConfigured?"not_verified":"domain_not_verified"}};}
      } catch (error) {summary.failed++;rows[index]={...lead,websiteEnrichment:{status:"search_error",errorCode:recordError(error,"enrichment")}};}
      finally {onProgress(rows[index]);}
    }
  }
  await Promise.all(Array.from({length:Math.min(2,pending.length)},worker));
  if (summary.failed || summary.skipped || summary.restricted) summary.status="partial";
  return finish();
}
