import {canonicalChat,chatAliases} from "./webhookSecurity.js";
import {openwaConnectionId} from "./accountIdentity.js";
export const VERIFICATION_TTL_MS=120000;
export function freshVerification({verifiedAt,runStartedAt,now=Date.now(),interrupted=false}){
 const at=new Date(verifiedAt||0).getTime(),start=Number(runStartedAt);
 return !interrupted&&Number.isFinite(start)&&start>0&&at>=start&&at<=now&&now-at<=VERIFICATION_TTL_MS;
}
export function assessLocalConversation({rows,firstSentAt,firstMessage,verified}){
 const first=new Date(firstSentAt).getTime();
 if(!Number.isFinite(first)||first<=0)return {status:"blocked",reason:"Primeiro envio não confirmado."};
 const relevant=rows.filter(m=>new Date(m.occurredAt).getTime()>=first-10000);
 if(relevant.some(m=>m.direction==="in"))return {status:"closed",reason:"Resposta registrada no histórico comercial."};
 const outgoing=relevant.filter(m=>m.direction==="out");
 const originals=outgoing.filter(m=>Math.abs(new Date(m.occurredAt).getTime()-first)<=120000&&String(m.body||"").trim()===String(firstMessage||"").trim()&&String(firstMessage||"").trim());
 if(outgoing.length>(originals.length===1?1:0))return {status:"closed",reason:"Já existe outro envio registrado; revisão humana necessária."};
 if(!verified)return {status:"blocked",coverageRequired:true,reason:"Cobertura não comprovada. Confira a conversa no WhatsApp e registre a conferência antes de aprovar o acompanhamento."};
 return {status:"verified",lastOutgoingAt:new Date(first)};
}
export async function readLocalAssessment(db,{account,chatId,leadId,firstSentAt,firstMessage,now=new Date()}){
 const chat=canonicalChat(chatId),connectionId=openwaConnectionId();
 const rows=await db.commercialWhatsAppEvent.findMany({where:{accountId:account,direction:{in:["in","out"]},occurredAt:{gte:new Date(new Date(firstSentAt).getTime()-10000)},OR:[{chatId:{in:chatAliases(chat)}},...(leadId?[{leadId}]:[])]},select:{direction:true,body:true,occurredAt:true}});
 const verification=chat?await db.commercialConversationVerification.findUnique({where:{accountId_connectionId_chatId:{accountId:account,connectionId,chatId:chat}}}):null;
 const interrupted=verification?await db.commercialWhatsAppEvent.findFirst({where:{accountId:account,connectionId,receivedAt:{gte:verification.verifiedAt},OR:[{event:{in:["session.disconnected","session.reconnect_loop","session.authenticated"]}},{event:"session.restriction",detail:"active"}]},select:{id:true}}):null;
 return assessLocalConversation({rows,firstSentAt,firstMessage,verified:freshVerification({verifiedAt:verification?.verifiedAt,runStartedAt:process.env.LEADFLOW_RUN_STARTED_AT,now:now.getTime(),interrupted:!!interrupted})});
}
