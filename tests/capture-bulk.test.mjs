import test from "node:test";
import assert from "node:assert/strict";
import {candidatePhone} from "../src/services/capture/bulkApproval.js";
import {buildCaptureMessage} from "../src/services/capture/approaches.js";

test("normaliza número nacional encontrado na busca",()=>{
 assert.equal(candidatePhone({phone:"(51) 99999-8888"}),"5551999998888");
});
test("usa telefone alternativo quando WhatsApp cadastrado está incorreto",()=>{
 assert.equal(candidatePhone({whatsapp:"sem número",phone:"51 99999-8888"}),"5551999998888");
});
test("não inventa destino quando o cadastro está incompleto",()=>{
 assert.equal(candidatePhone({whatsapp:"",phone:""}),null);
});
test("mantém o link real de prévias nas abordagens automáticas",()=>{
 const msg=buildCaptureMessage({name:"Loja de Exemplo",segment:"varejo",id:"lead-teste"},"oportunidade");
 assert.match(msg,/www\.saulopavanello\.com\.br\/previas/);
 assert.doesNotMatch(msg,/já preparamos sua prévia/i);
});

import {normalizeCapturePhone,canEditCapturePhone,saveCapturePhone} from "../src/services/capture/contactCorrection.js";
test("corrige WhatsApp brasileiro sem mudar telefone de origem",async()=>{
 const approval={status:"invalid_number",chatId:"5551999991111@c.us"};
 let patch;
 const result=await saveCapturePhone({leadId:"lead-a",whatsapp:"+55 (51) 99999-8888",approval,updateLead:async(id,value)=>{assert.equal(id,"lead-a");patch=value;return value}});
 assert.deepEqual(patch,{whatsapp:"5551999998888"});
 assert.equal(result.approval,approval);
 assert.equal(result.whatsapp,"5551999998888");
});
test("edição de números em erro permitida; histórico de envio protegido",async()=>{
 for(const status of ["number_review","invalid_number","message_review","approval_error",undefined])assert.equal(canEditCapturePhone(status),true);
 for(const status of ["approved","sending","sent","uncertain"]){
  assert.equal(canEditCapturePhone(status),false);
  await assert.rejects(saveCapturePhone({leadId:"lead",whatsapp:"51999998888",approval:{status},updateLead:async()=>assert.fail("não deve gravar")}),/Revise/);
 }
 assert.equal(normalizeCapturePhone(""),null);
 assert.equal(normalizeCapturePhone("abc51999998888"),null);
 assert.equal(normalizeCapturePhone("051999998888"),"5551999998888");
 await assert.rejects(saveCapturePhone({leadId:"lead",whatsapp:"123",approval:{status:"number_review"},updateLead:async()=>assert.fail("não deve gravar")}),/DDD/);
});
