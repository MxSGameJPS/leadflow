import test from "node:test";
import assert from "node:assert/strict";
import {callSpecialist,parseSpecialistJSON} from "../src/services/ai/commercialClient.js";
import {generateCommercialApproach,generateRelationshipDraft} from "../src/services/ai/commercialPipeline.js";
test("combo exclusivo usa contrato homologado sem parâmetros não testados",async()=>{
 const result=await callSpecialist("business_analyst",{system:"test",payload:{}},{config:{keys:{business_analyst:"SECRET"}},request:async(url,opts)=>{
  assert.equal(url,"http://localhost:20128/v1/chat/completions");assert.equal(opts.headers.Authorization,"Bearer SECRET");
  const body=JSON.parse(opts.body);assert.equal(body.model,"leadflow-business-analyst");assert.deepEqual(Object.keys(body).sort(),["max_tokens","messages","model","stream"]);
  return Response.json({model:"real-model",choices:[{message:{content:'\x60\x60\x60json\n{"ok":true}\n\x60\x60\x60'}}]});
 }});
 assert.equal(result.audit.model,"real-model");assert.equal(result.data.ok,true);assert.throws(()=>parseSpecialistJSON("not json"));
});
const message="Olá! Sou Saulo Pavanello, desenvolvedor de sites. Posso preparar uma prévia gratuita de um site para sua empresa, sem compromisso?";
test("quatro etapas e aprovação obrigatória",async()=>{
 const calls=[];const answers=[{facts:["Sorveteria"],unknowns:["Plano"],opportunities:["Marca"]},{opportunity:"marca",argument:"presença",question:"prévia",risks:[]},{message},{decision:"approve",reasons:[]}];
 const result=await generateCommercialApproach({lead:{name:"Sorveteria",segment:"alimentação"}},{call:async(role)=>{calls.push(role);return {data:answers.shift(),audit:{role}}}});
 assert.equal(result.message,message);assert.deepEqual(calls,["business_analyst","commercial_strategist","commercial_copywriter","commercial_reviewer"]);
});
test("falha de IA não produz template e recusa bloqueia relacionamento",async()=>{
 await assert.rejects(generateCommercialApproach({lead:{}},{call:async()=>{throw Error("offline")}}),/offline/);
 const result=await generateRelationshipDraft({category:"opt_out"},{call:async()=>assert.fail("não deve chamar modelo")});assert.equal(result.action,"block");
});

const analyst={facts:["Massagem e piercing"],unknowns:["Site"],opportunities:["Organização dos serviços"]};
const strategy={opportunity:"apresentação dos serviços",argument:"facilitar informações",question:"prévia",risks:[]};
test("redator recebe texto anterior e motivo concreto; só aprovação libera a mensagem",async()=>{
 const answers=[analyst,strategy,{message},{decision:"revise",reasons:["Personalize o benefício."]},{message},{decision:"approve",reasons:[]}];
 let revision;
 const result=await generateCommercialApproach({lead:{name:"Empresa"}},{call:async(role,input)=>{if(role==="commercial_copywriter"&&input.payload.revision)revision=input.payload.revision;return {data:answers.shift(),audit:{role}}}});
 assert.equal(revision.previousMessage,message);assert.deepEqual(revision.feedback.reasons,["Personalize o benefício."]);assert.equal(result.attempts.length,2);
});
test("rejeição substantiva não é contornada e mantém motivo e trilha",async()=>{
 const answers=[analyst,strategy,{message},{decision:"reject",reasons:["Contato impróprio."]}];let count=0;
 await assert.rejects(generateCommercialApproach({lead:{name:"Empresa"}},{call:async(role)=>{count++;return {data:answers.shift(),audit:{role}}}}),error=>error.name==="CommercialReviewError"&&error.result.review.reasons[0]==="Contato impróprio."&&error.result.attempts.length===1);
 assert.equal(count,4);
});
test("falha local retorna diagnóstico após três tentativas sem fallback",async()=>{
 let count=0;await assert.rejects(generateCommercialApproach({lead:{name:"Empresa"}},{call:async(role)=>{count++;return {data:role==="business_analyst"?analyst:role==="commercial_strategist"?strategy:{message:"Olá, conheça https://example.com"},audit:{role}}}}),error=>error.name==="CommercialReviewError"&&error.result.review.source==="local"&&error.result.attempts.length===3&&error.result.review.reasons.some(r=>r.includes("links")));
 assert.equal(count,5);
});
