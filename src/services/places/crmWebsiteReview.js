import { candidateUrl, enrichPlaceResults, hasBusinessDomainIdentity, WEBSITE_VERIFICATION_VERSION } from "./websiteEnrichment.js";
import { classifyWebsite, normalizePhoneDigits } from "./googlePlaces.js";

const brazilianStates = new Set(["AC","AL","AP","AM","BA","CE","DF","ES","GO","MA","MT","MS","MG","PA","PB","PR","PE","PI","RJ","RN","RS","RO","RR","SC","SP","SE","TO","RIO GRANDE DO SUL"]);
export const REVIEW_LIMIT = 20;
export const REVIEW_VERSION = 4;
export const REVIEW_MAX_AGE_MS = 24 * 60 * 60 * 1000;

function timestamp(value) {
  const time = new Date(value ?? NaN);
  return Number.isFinite(time.getTime()) ? time.toISOString() : null;
}

export function eligibleForWebsiteReview(lead) {
  const state = String(lead.location || "").trim().toUpperCase();
  return Boolean(lead.id && lead.name && lead.city && brazilianStates.has(state) &&
    normalizePhoneDigits(lead.phone, "BR") && timestamp(lead.updatedAt) &&
    !["ganho", "perdido", "proposta_rejeitada"].includes(lead.stage) &&
    !classifyWebsite(lead.site).hasOwnSite);
}

export function selectWebsiteReviewBatch(leads, { limit = 10, offset = 0 } = {}) {
  if (!Number.isInteger(limit) || limit < 1 || limit > REVIEW_LIMIT || !Number.isInteger(offset) || offset < 0) throw new Error("Lote inválido.");
  const eligible = leads.filter(eligibleForWebsiteReview).sort((a,b)=>String(a.id).localeCompare(String(b.id)));
  return { total: eligible.length, batch: eligible.slice(offset,offset+limit) };
}

export async function reviewCrmWebsites(leads, { limit = 10, offset = 0, enrich = enrichPlaceResults, onProgress } = {}) {
  const { total, batch } = selectWebsiteReviewBatch(leads,{limit,offset});
  const result = await enrich({
    filters:{country:"BR"},
    results:batch.map(lead=>({...lead,externalId:lead.externalId || lead.id,placeId:lead.id,hasOwnSite:false})),
  }, { onProgress });
  const byId = new Map(result.results.map(item=>[item.id,item]));
  return {
    version:REVIEW_VERSION, createdAt:new Date().toISOString(), totalEligible:total, offset, limit,
    summary:result.websiteEnrichment,
    items:batch.map(lead=>{
      const found=byId.get(lead.id);
      const site=found?.websiteEnrichment?.status === "verified" && found.websiteEnrichment.verificationVersion === WEBSITE_VERIFICATION_VERSION && hasBusinessDomainIdentity(lead.name,found.site) ? candidateUrl(found.site) : null;
      return {
        id:lead.id,name:lead.name,city:lead.city,
        previousSite:lead.site ?? null,previousWeakSite:lead.weakSite,
        previousUpdatedAt:timestamp(lead.updatedAt),
        status:site ? "verified" : found?.websiteEnrichment?.status === "verified" ? "not_verified" : found?.websiteEnrichment?.status || "not_processed",
        verificationVersion:site ? WEBSITE_VERIFICATION_VERSION : null,
        proposedSite:site,
        evidence:site ? found.websiteEnrichment.evidence : null,
        checkedAt:site ? found.websiteEnrichment.checkedAt : null,
        proposedScore:site ? found.score : null,
        proposedGrade:site ? found.grade : null,
        proposedOffer:site ? found.offer : null,
      };
    }),
  };
}

export function validateWebsiteReviewReport(report, now = Date.now()) {
  const created=Date.parse(report?.createdAt);
  if (report?.version!==REVIEW_VERSION) throw new Error("Relatório de versão anterior ou incompatível. Execute uma nova auditoria.");
  if ( !Number.isFinite(created) || created>now || now-created>REVIEW_MAX_AGE_MS || !Array.isArray(report.items) || report.items.length>REVIEW_LIMIT) throw new Error("Relatório inválido ou expirado.");
  const seen=new Set();
  for (const item of report.items) {
    if (!item || typeof item.id!=="string" || !item.id || seen.has(item.id) || !timestamp(item.previousUpdatedAt)) throw new Error("Registro inválido no relatório.");
    seen.add(item.id);
    if (item.status==="verified") {
      const checked=Date.parse(item.checkedAt);
      if (item.verificationVersion!==WEBSITE_VERIFICATION_VERSION || !hasBusinessDomainIdentity(item.name,item.proposedSite) || classifyWebsite(item.previousSite).hasOwnSite || !Number.isFinite(checked) || checked>now || now-checked>REVIEW_MAX_AGE_MS) throw new Error("Confirmação inválida ou expirada.");
    }
  }
  return report;
}

export async function applyWebsiteReview(report, { compareAndSet, now = Date.now() }) {
  validateWebsiteReviewReport(report,now);
  const results=[];
  for (const item of report.items) {
    if (item.status!=="verified") {results.push({id:item.id,status:"ignored"});continue;}
    try {
      const changed=await compareAndSet(item,{site:candidateUrl(item.proposedSite),weakSite:false});
      results.push({id:item.id,status:changed?"updated":"conflict"});
    } catch {
      results.push({id:item.id,status:"write_error"});
    }
  }
  return results;
}
