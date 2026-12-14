import fs from "node:fs";
import path from "node:path";
import {randomUUID} from "node:crypto";
import {INITIAL_PROMOTIONS,activePromotion,assertNoOverlap,validatePromotion,promotionStatus,isPromotionVariant} from "./promotionPolicy.js";

const filename=()=>path.join(process.cwd(),".leadflow-promotions.json");
export function readPromotions(){
 let raw;
 try{raw=fs.readFileSync(filename(),"utf8")}catch(error){if(error.code==="ENOENT")return structuredClone(INITIAL_PROMOTIONS);throw error}
 const data=JSON.parse(raw);
 if(data.version!==1||!Array.isArray(data.promotions))throw Error("Cadastro de promoções inválido.");
 const ids=new Set();
 for(const p of data.promotions){
  validatePromotion(p);
  if(!isPromotionVariant(p.id)||p.id.startsWith("auto_")||ids.has(p.id)||typeof p.enabled!=="boolean"||!Number.isSafeInteger(p.revision)||p.revision<1)throw Error("Registro de promoção inválido.");
  ids.add(p.id);
  assertNoOverlap(p,data.promotions);
 }
 return data.promotions;
}
export function getActivePromotion(now=new Date()){return activePromotion(readPromotions(),now)}
export function listPromotions(now=new Date()){return readPromotions().map(p=>({...p,status:promotionStatus(p,now)}))}
export function savePromotion(input){
 const file=filename(),lock=file+".lock";
 let fd;
 try{fd=fs.openSync(lock,"wx")}catch(error){if(error.code==="EEXIST")throw Error("Outra alteração está em andamento. Tente novamente.");throw error}
 const temp=file+"."+randomUUID()+".tmp";
 try{
  const rows=readPromotions();
  const existing=input.id?rows.find(p=>p.id===input.id):null;
  if(input.id&&!existing)throw Error("Promoção não encontrada.");
  if(existing&&input.revision!==existing.revision)throw Error("A promoção foi alterada. Atualize o painel e tente novamente.");
  if(typeof input.enabled!=="boolean")throw Error("Situação da promoção inválida.");
  const fields=validatePromotion(input);
  const next={...fields,id:existing?.id||"promo_"+randomUUID(),enabled:input.enabled,revision:(existing?.revision||0)+1};
  assertNoOverlap(next,rows);
  const promotions=existing?rows.map(p=>p.id===next.id?next:p):[...rows,next];
  fs.writeFileSync(temp,JSON.stringify({version:1,promotions},null,2)+"\n",{encoding:"utf8",flag:"wx"});
  fs.renameSync(temp,file);
  return {...next,status:promotionStatus(next)};
 }finally{
  try{fs.unlinkSync(temp)}catch(error){if(error.code!=="ENOENT")console.error("[promoções]",error.message)}
  fs.closeSync(fd);
  fs.unlinkSync(lock);
 }
}
