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
