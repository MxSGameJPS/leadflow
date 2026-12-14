import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {INITIAL_PROMOTIONS,activePromotion,assertNoOverlap,validatePromotion,buildPromotionMessage,promotionFingerprint,isPromotionVariant} from "../src/services/capture/promotionPolicy.js";
import {readPromotions,savePromotion,getActivePromotion} from "../src/services/capture/promotionStore.js";

const seed=INITIAL_PROMOTIONS[0];
test("vigência usa Brasília e respeita pausa",()=>{
 assert.equal(activePromotion([seed],new Date("2026-12-09T02:59:59Z")),null);
 assert.equal(activePromotion([seed],new Date("2026-12-09T03:00:00Z")).id,seed.id);
 assert.equal(activePromotion([seed],new Date("2026-12-21T02:59:59Z")).id,seed.id);
 assert.equal(activePromotion([seed],new Date("2026-12-21T03:00:00Z")),null);
 assert.equal(activePromotion([{...seed,enabled:false}],new Date("2026-12-10T12:00:00Z")),null);
});
test("validação impede datas inexistentes, invertidas e conflito de vigência",()=>{
 assert.throws(()=>validatePromotion({...seed,startsAt:"2026-02-30"}));
 assert.throws(()=>validatePromotion({...seed,startsAt:"2026-12-21"}));
 assert.throws(()=>assertNoOverlap({...seed,id:"another"},[seed]),/Já existe/);
 assert.doesNotThrow(()=>assertNoOverlap({...seed,id:"another",enabled:false},[seed]));
});
test("mecânica e data são preservadas na abordagem contextual",()=>{
 const promo={...seed,name:"Oferta teste",mechanics:"Site por R$ 700,00, com suporte de 60 dias."};
 const msg=buildPromotionMessage({id:"x",name:"Padaria A",city:"Portão",segment:"padaria"},promo);
 for(const value of ["Padaria A","Portão","cardápio",promo.name,promo.mechanics,"20/12/2026","prévia gratuita"])assert.ok(msg.includes(value),value);
 assert.doesNotMatch(msg,/350|https?:/);
 assert.notEqual(promotionFingerprint(promo),promotionFingerprint({...promo,revision:2}));
 assert.ok(isPromotionVariant("auto_"+seed.id));
});
test("cadastro persiste, preserva campanha inicial e rejeita revisão desatualizada",()=>{
 const previous=process.cwd(),dir=fs.mkdtempSync(path.join(os.tmpdir(),"leadflow-promotions-"));
 try{
  process.chdir(dir);
  assert.equal(readPromotions().length,1);
  const saved=savePromotion({name:"Janeiro",startsAt:"2027-01-01",endsAt:"2027-01-10",mechanics:"Página por R$ 600.",enabled:true});
  assert.equal(readPromotions().length,2);
  assert.equal(getActivePromotion(new Date("2027-01-05T12:00:00Z")).id,saved.id);
  savePromotion({...saved,enabled:false});
  assert.equal(getActivePromotion(new Date("2027-01-05T12:00:00Z")),null);
  assert.throws(()=>savePromotion(saved),/alterada/);
  assert.equal(readPromotions().find(p=>p.id===seed.id).mechanics,seed.mechanics);
 }finally{process.chdir(previous);fs.rmSync(dir,{recursive:true,force:true})}
});
