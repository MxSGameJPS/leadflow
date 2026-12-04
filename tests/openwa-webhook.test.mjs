import test from "node:test";
import assert from "node:assert/strict";
import {createHmac} from "node:crypto";
import {verifyWebhook,parseWebhook,canonicalChat} from "../src/services/whatsapp/webhookSecurity.js";
test("valida bytes exatos, sessão e idempotência assinada",()=>{
 const secret="a".repeat(40),payload={event:"message.received",sessionId:"s",timestamp:new Date().toISOString(),idempotencyKey:"k",data:{id:"m"}},raw=Buffer.from(JSON.stringify(payload));
 const sig="sha256="+createHmac("sha256",secret).update(raw).digest("hex");
 assert.equal(verifyWebhook(raw,sig,secret),true);assert.equal(verifyWebhook(Buffer.concat([raw,Buffer.from(" ")]),sig,secret),false);
 assert.equal(parseWebhook(raw,{connectionId:"s",eventHeader:"message.received",keyHeader:"k"}).event,"message.received");
 assert.throws(()=>parseWebhook(raw,{connectionId:"other",eventHeader:"message.received",keyHeader:"k"}));
 assert.throws(()=>parseWebhook(raw,{connectionId:"s",eventHeader:"message.received",keyHeader:"other"}));
});
test("identidades de telefone equivalentes sem presumir equivalência de LID",()=>{
 assert.equal(canonicalChat("5551999990001@s.whatsapp.net"),"5551999990001@c.us");
 assert.equal(canonicalChat("5551999990001@lid"),"5551999990001@lid");
 assert.equal(canonicalChat("123@g.us"),"");
});
