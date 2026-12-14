import {createHmac,timingSafeEqual} from "node:crypto";
export const WEBHOOK_EVENTS=new Set(["test","message.received","message.sent","message.ack","message.failed","session.status","session.authenticated","session.disconnected","session.reconnect_loop","session.restriction"]);
export function verifyWebhook(raw,signature,secret){
 if(typeof secret!=="string"||secret.length<32||typeof signature!=="string"||!/^sha256=[a-f0-9]{64}$/i.test(signature))return false;
 const expected=createHmac("sha256",secret).update(raw).digest();
 return timingSafeEqual(expected,Buffer.from(signature.slice(7),"hex"));
}
export function parseWebhook(raw,{connectionId,eventHeader,keyHeader}){
 const value=JSON.parse(raw.toString("utf8"));
 if(!value||typeof value!=="object"||value.sessionId!==connectionId||!WEBHOOK_EVENTS.has(value.event)||value.event!==eventHeader||typeof value.idempotencyKey!=="string"||!value.idempotencyKey||value.idempotencyKey.length>512||value.idempotencyKey!==keyHeader||!value.data||typeof value.data!=="object")throw Error("Evento inválido ou fora da sessão configurada.");
 const at=new Date(value.timestamp);
 if(!Number.isFinite(at.getTime())||at.getTime()>Date.now()+300000)throw Error("Data do evento inválida.");
 return {...value,at};
}
export function canonicalChat(value){
 const match=String(value||"").match(/^(\d{7,20})@(c\.us|s\.whatsapp\.net|lid)$/);
 if(!match)return "";
 return match[1]+"@"+(match[2]==="lid"?"lid":"c.us");
}
export function chatAliases(value){
 const id=canonicalChat(value);
 if(!id)return [];
 return id.endsWith("@lid")?[id]:[id,id.replace("@c.us","@s.whatsapp.net")];
}
