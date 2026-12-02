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
test("oferece prévia gratuita sem link nas abordagens automáticas",()=>{
 const msg=buildCaptureMessage({name:"Loja de Exemplo",segment:"varejo",id:"lead-teste"},"oportunidade");
 assert.match(msg,/prévia gratuita/i);
 assert.doesNotMatch(msg,/https?:\/\/|saulopavanello\.com\.br/i);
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
test("edição de números em erro e incertos permitida; autorização ativa protegida",async()=>{
 for(const status of ["number_review","invalid_number","message_review","approval_error","uncertain","sent",undefined])assert.equal(canEditCapturePhone(status),true);
 for(const status of ["approved","sending"]){
  assert.equal(canEditCapturePhone(status),false);
  await assert.rejects(saveCapturePhone({leadId:"lead",whatsapp:"51999998888",approval:{status},updateLead:async()=>assert.fail("não deve gravar")}),/Revise/);
 }
 assert.equal(normalizeCapturePhone(""),null);
 assert.equal(normalizeCapturePhone("abc51999998888"),null);
 assert.equal(normalizeCapturePhone("051999998888"),"5551999998888");
 await assert.rejects(saveCapturePhone({leadId:"lead",whatsapp:"123",approval:{status:"number_review"},updateLead:async()=>assert.fail("não deve gravar")}),/DDD/);
});

test("salvar número corrigido reenfileira automaticamente sem segunda autorização",async()=>{
 const approval={status:"invalid_number",chatId:"5551999991111@c.us"};
 const result=await saveCapturePhone({leadId:"lead-a",whatsapp:"51999998888",approval,updateLead:async(id,patch)=>patch,requeue:async({phone,approval:old})=>{assert.equal(old,approval);return {status:"approved",chatId:phone+"@c.us"}}});
 assert.equal(result.requeued,true);assert.equal(result.approval.status,"approved");assert.equal(result.approval.chatId,"5551999998888@c.us");
});
test("tentativa incerta permite edição, mas só retorna após confirmação de não envio",async()=>{
 const approval={status:"uncertain",chatId:"5551999991111@c.us"};
 const base={leadId:"lead-a",whatsapp:"51999998888",approval,updateLead:async(id,patch)=>patch};
 const saved=await saveCapturePhone({...base,requeue:async()=>assert.fail("não reenfileirar sem conferência")});
 assert.equal(saved.whatsapp,"5551999998888");assert.equal(saved.requeued,false);
 const confirmed=await saveCapturePhone({...base,confirmedNotSent:true,requeue:async({confirmedNotSent})=>{assert.equal(confirmedNotSent,true);return {status:"approved"}}});
 assert.equal(confirmed.requeued,true);
});
test("bloqueio comercial mantém número salvo e não simula retorno à fila",async()=>{
 const approval={status:"number_review",chatId:"5551999991111@c.us"};
 const result=await saveCapturePhone({leadId:"lead-a",whatsapp:"51999998888",approval,updateLead:async(id,patch)=>patch,requeue:async()=>{throw Error("Contato anterior")}});
 assert.equal(result.requeued,false);assert.equal(result.whatsapp,"5551999998888");assert.match(result.notice,/Contato anterior/);
});
test("número idêntico e histórico confirmado não retornam automaticamente",async()=>{
 for(const approval of [{status:"invalid_number",chatId:"5551999998888@c.us"},{status:"sent",chatId:"5551999991111@c.us",sentAt:new Date()},{status:"uncertain",chatId:"5551999991111@c.us",sentAt:new Date()}]){
  const result=await saveCapturePhone({leadId:"lead",whatsapp:"51999998888",approval,confirmedNotSent:true,updateLead:async(id,patch)=>patch,requeue:async()=>assert.fail("não reenfileirar")});
  assert.equal(result.requeued,false);
 }
});
