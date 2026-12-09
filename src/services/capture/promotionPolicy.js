import {YEAR_END_VARIANT} from "./yearEndCampaign.js";
import {captureSegmentBenefit} from "./approaches.js";

export const INITIAL_PROMOTIONS=[{id:YEAR_END_VARIANT,name:"Promoção de final de ano",startsAt:"2026-12-09",endsAt:"2026-12-20",mechanics:"Landing page por R$ 350,00, sem mensalidade e com 30 dias de suporte.",enabled:true,revision:1}];
export function isPromotionVariant(value){
 const id=String(value||"").replace(/^auto_/,"");
 return id===YEAR_END_VARIANT||/^promo_[a-f0-9-]{36}$/.test(id);
}
export function promotionStatus(promotion,now=new Date()){
 if(!promotion.enabled)return "paused";
 const today=new Intl.DateTimeFormat("en-CA",{timeZone:"America/Sao_Paulo",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(now);
 const part=type=>today.find(p=>p.type===type)?.value;
 const date=part("year")+"-"+part("month")+"-"+part("day");
 return date<promotion.startsAt?"scheduled":date>promotion.endsAt?"expired":"active";
}
export function activePromotion(promotions,now=new Date()){
 return promotions.find(p=>promotionStatus(p,now)==="active")||null;
}
function validDate(value){
 if(typeof value!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;
 const time=Date.parse(value+"T00:00:00Z");
 return Number.isFinite(time)&&new Date(time).toISOString().slice(0,10)===value;
}
export function validatePromotion(input){
 const name=typeof input?.name==="string"?input.name.trim():"";
 const mechanics=typeof input?.mechanics==="string"?input.mechanics.trim():"";
 const {startsAt,endsAt}=input||{};
 if(!name||name.length>100)throw Error("Informe um nome de até 100 caracteres.");
 if(!mechanics||mechanics.length>650)throw Error("Informe a mecânica comercial em até 650 caracteres.");
 if(!validDate(startsAt)||!validDate(endsAt)||startsAt>endsAt)throw Error("Informe datas válidas; o término não pode anteceder o início.");
 return {name,mechanics,startsAt,endsAt};
}
export function assertNoOverlap(candidate,promotions){
 if(candidate.enabled&&promotions.some(p=>p.id!==candidate.id&&p.enabled&&candidate.startsAt<=p.endsAt&&candidate.endsAt>=p.startsAt))throw Error("Já existe uma promoção habilitada neste período. Ajuste as datas ou pause a outra promoção.");
}
export function buildPromotionMessage(lead,promotion){
 const name=String(lead.name||"sua empresa").trim().slice(0,90)||"sua empresa";
 const city=String(lead.city||"").trim().slice(0,60);
 const company=city?name+" em "+city:name;
 const benefit=captureSegmentBenefit(lead).replace(/^conheçam os serviços e solicitem/,"apresentar os serviços e facilitar");
 const seed=String(lead.id||name).split("").reduce((acc,ch)=>(acc*31+ch.charCodeAt(0))>>>0,7);
 const openings=["Olá! Sou Saulo Pavanello, desenvolvedor de sites. Pensei em uma página para "+company+" que pode "+benefit+".","Oi, tudo bem? Sou Saulo, desenvolvedor. Uma página para "+company+" pode "+benefit+".","Olá! Sou Saulo, desenvolvedor de sites, e gostaria de apresentar uma ideia para "+company+": uma página para "+benefit+"."];
 const expiry=promotion.endsAt.split("-").reverse().join("/");
 const mechanics=promotion.mechanics.trim();
 return openings[seed%openings.length]+" "+promotion.name+": "+mechanics+(/[.!?]$/.test(mechanics)?"":".")+" Válida até "+expiry+". Posso preparar uma prévia gratuita, sem compromisso?";
}
export function promotionFingerprint(promotion){
 return promotion?promotion.id+":"+promotion.revision:"";
}
