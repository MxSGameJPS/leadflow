import test from "node:test";
import assert from "node:assert/strict";
import {yearEndWindow,YEAR_END_VARIANT,YEAR_END_VARIANTS,canSendYearEndVariant} from "../src/services/capture/yearEndCampaign.js";
import {buildCaptureMessage,captureApproachForLead} from "../src/services/capture/approaches.js";
test("vigência em Brasília inclui 20 de dezembro e exclui os dias adjacentes",()=>{
 for(const [value,expected] of [["2026-12-09T02:59:59Z",false],["2026-12-09T03:00:00Z",true],["2026-12-21T02:59:59Z",true],["2026-12-21T03:00:00Z",false]])assert.equal(yearEndWindow(new Date(value)),expected);
});
test("campanha apresenta condições exatas e prévia contextual",()=>{
 const lead={id:"a",name:"Padaria Exemplo",city:"Portão",segment:"padaria"};
 const variant=captureApproachForLead(lead,{yearEnd:true});
 assert.equal(variant,YEAR_END_VARIANT);
 const message=buildCaptureMessage(lead,variant);
 for(const value of ["Padaria Exemplo","Portão","cardápio","R$ 350,00","sem mensalidade","30 dias de suporte","20/12/2026","prévia gratuita"])assert.ok(message.includes(value),value);
 assert.doesNotMatch(message,/R\$ 500|Black Friday|https?:/i);
});
test("variantes de dezembro não podem ser enviadas fora da vigência",()=>{
 for(const variant of YEAR_END_VARIANTS){
  assert.equal(canSendYearEndVariant(variant,new Date("2026-12-20T12:00:00-03:00")),true);
  assert.equal(canSendYearEndVariant(variant,new Date("2026-12-21T00:00:00-03:00")),false);
 }
 assert.equal(canSendYearEndVariant("auto_oportunidade",new Date("2026-12-21T00:00:00-03:00")),true);
});
