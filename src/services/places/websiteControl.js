import { eligibleForWebsiteReview } from "./crmWebsiteReview.js";
import { candidateUrl, enrichPlaceResults, readWithObscura, evaluateWebsiteEvidence, classifyEnrichmentError, WEBSITE_VERIFICATION_VERSION } from "./websiteEnrichment.js";
import { searchExaWebsiteUrls } from "./exaWebsiteSearch.js";

export const CONTROL_LIMIT = 5;

function hostOf(value) {
  try { return new URL(value).hostname.toLowerCase().replace(/^www\./,"").replace(/\.$/,""); }
  catch { return null; }
}

export function selectWebsiteControls(leads,{limit=3,name=""}={}) {
  if(!Number.isInteger(limit)||limit<1||limit>CONTROL_LIMIT) throw new Error("Selecione de 1 a 5 controles.");
  const query=String(name).trim().toLocaleLowerCase("pt-BR");
  const seen=new Set();
  return leads.filter(lead=>candidateUrl(lead.site)&&eligibleForWebsiteReview({...lead,site:null})&&(!query||String(lead.name).toLocaleLowerCase("pt-BR").includes(query)))
    .sort((a,b)=>String(a.id).localeCompare(String(b.id))).filter(lead=>{
      const host=hostOf(lead.site);
      if(seen.has(host))return false;
      seen.add(host);return true;
    }).slice(0,limit);
}

export async function runWebsiteControl(lead,{enrich=enrichPlaceResults,search=searchExaWebsiteUrls,read=readWithObscura}={}) {
  const reference=candidateUrl(lead.site);
  if(!reference)throw new Error("Endereço de referência inválido.");
  const expectedHost=hostOf(reference);
  const blind={id:lead.id,externalId:lead.externalId||lead.id,placeId:lead.id,name:lead.name,city:lead.city,location:lead.location,phone:lead.phone,segment:lead.segment,hasOwnSite:false,site:null};
  const foundHosts=new Set(),visitedHosts=new Set(),readHosts=new Set();
  const out=await enrich({filters:{country:"BR"},results:[blind]},{
    provider:"exa",enabled:true,budgetMs:90000,
    exaSearch:async(input,options)=>{
      const urls=await search(input,options);
      for(const url of urls){const host=hostOf(url);if(host)foundHosts.add(host);}
      return urls;
    },
    read:async(url,options)=>{
      const host=hostOf(url);if(host)visitedHosts.add(host);
      const page=await read(url,options);
      const finalHost=hostOf(page?.url);if(finalHost)readHosts.add(finalHost);
      return page;
    }
  });
  const result=out.results[0];
  const discovered=result?.websiteEnrichment?.status==="verified"?result.site:null;
  let referenceStatus="not_verified",referenceError=null,referenceFinalHost=null,referenceEvidence=null;
  try {
    const page=await read(reference,{signal:AbortSignal.timeout(18000)});
    referenceFinalHost=hostOf(page?.url);
    if(!page||typeof page.url!=="string"||typeof page.title!=="string"||typeof page.text!=="string")throw new SyntaxError("Resposta inválida.");
    referenceEvidence=evaluateWebsiteEvidence(blind,page,"BR");
    referenceStatus=Object.values(referenceEvidence).every(Boolean)?"verified":"not_verified";
  }catch(error){
    referenceError=classifyEnrichmentError(error,"navigation");
    referenceStatus=referenceError==="ROBOTS_RESTRICTED"?"access_restricted":"error";
  }
  const matchesReference=Boolean(discovered&&hostOf(discovered)===expectedHost);
  return {name:lead.name,city:lead.city,reference,referenceStatus,referenceError,referenceFinalHost,referenceEvidence,
    searchReturnedReference:foundHosts.has(expectedHost),attemptedReference:visitedHosts.has(expectedHost),
    readReferenceDuringDiscovery:readHosts.has(expectedHost),discoveryStatus:result?.websiteEnrichment?.status||"not_processed",
    discoveredSite:discovered,matchesReference,verificationVersion:WEBSITE_VERIFICATION_VERSION,
    summary:out.websiteEnrichment};
}
