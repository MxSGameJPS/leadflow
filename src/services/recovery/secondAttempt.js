import {hasRecordedReply,hasRecordedRefusal} from "../whatsapp/webhookEvents.js";
import {readHistory} from "../whatsapp/historyClient.js";
import {readLocalAssessment} from "../whatsapp/localCoverage.js";
import {prisma} from "../../lib/prisma.js";

export const SECOND_ATTEMPT_WAIT_DAYS=5;
export const dayKey=(date=new Date())=>[date.getFullYear(),String(date.getMonth()+1).padStart(2,"0"),String(date.getDate()).padStart(2,"0")].join("-");
export function addBusinessDays(value,days=SECOND_ATTEMPT_WAIT_DAYS){
 const date=new Date(value);let counted=0;
 while(counted<days){date.setDate(date.getDate()+1);if(date.getDay()!==0&&date.getDay()!==6)counted++;}
 return date;
}
export const validChat=id=>/^\d+@(lid|c\.us|s\.whatsapp\.net)$/.test(String(id||""));
function refusal(text){return /(?:n[aã]o\s+(?:tenho|temos|quero|queremos)\s+interesse|sem\s+interesse|pare\s+de\s+(?:me\s+)?enviar|n[aã]o\s+me\s+mande|remova\s+meu\s+contato)/i.test(text)}
export async function getLiveHistory(sessionId,chatId){
 if(!sessionId)throw Error("Conta comercial inválida.");
 return readHistory(chatId);
}
export async function evaluateLocalSecondAttempt({sessionId,chatId,leadId,firstSentAt,firstMessage,now=new Date()}){
 const result=await readLocalAssessment(prisma,{account:sessionId,chatId,leadId,firstSentAt,firstMessage,now});
 if(result.status!=="verified")return result;
 const eligibleAt=addBusinessDays(result.lastOutgoingAt);
 return {status:now>=eligibleAt?"review":"waiting",reason:now>=eligibleAt?"Conferência manual recente; segunda tentativa pode ser revisada.":"Aguardando cinco dias úteis.",lastOutgoingAt:result.lastOutgoingAt,eligibleAt};
}
export function evaluateSecondAttempt({history,firstSentAt,now=new Date()}){
 const first=new Date(firstSentAt);
 if(!Number.isFinite(first.getTime()))return {status:"blocked",reason:"Data do primeiro envio indisponível."};
 if(!history.length)return {status:"blocked",reason:"Histórico WhatsApp indisponível ou vazio."};
 if(history.length>=100&&history[0].at.getTime()>first.getTime()+120000)return {status:"blocked",reason:"Histórico truncado; não é possível conferir as tentativas anteriores."};
 const after=history.filter(m=>m.at.getTime()>first.getTime()+120000);
 const replies=history.filter(m=>m.fromMe===false&&m.at.getTime()>=first.getTime());
 const outgoing=after.filter(m=>m.fromMe===true);
 if(replies.some(m=>refusal(String(m.body||""))))return {status:"closed",reason:"Recusa identificada no histórico."};
 if(replies.length)return {status:"blocked",reason:"Lead já respondeu após o primeiro envio; acompanhamento comercial necessário."};
 if(outgoing.length)return {status:"closed",reason:"Já existe novo envio manual ou adicional após a primeira tentativa."};
 const lastOutgoing=history.filter(m=>m.fromMe===true).at(-1)?.at;
 if(!lastOutgoing||Math.abs(lastOutgoing.getTime()-first.getTime())>120000)return {status:"blocked",reason:"Primeiro envio não pôde ser confirmado no histórico WhatsApp."};
 const eligibleAt=addBusinessDays(lastOutgoing);
 return {status:now>=eligibleAt?"review":"waiting",reason:now>=eligibleAt?"Sem resposta: segunda tentativa pode ser revisada.":"Aguardando cinco dias úteis desde o último envio.",lastOutgoingAt:lastOutgoing,eligibleAt};
}
export async function inspectSecondAttempt({sessionId,chatId}){
 if(!sessionId||!validChat(chatId))throw Error("Conversa inválida.");
 const first=await prisma.recoveryDecision.findUnique({where:{sessionId_chatId:{sessionId,chatId}}});
 const dispatch=await prisma.recoveryDispatch.findUnique({where:{sessionId_chatId:{sessionId,chatId}}});
 if(!first?.sentAt||dispatch?.status!=="sent")throw Error("Primeiro envio da recuperação não confirmado.");
 const existing=await prisma.recoverySecondAttempt.findUnique({where:{sessionId_chatId:{sessionId,chatId}}});
 if(existing&&["sending","sent","uncertain","closed"].includes(existing.status))return existing;
 if(await hasRecordedRefusal(prisma,sessionId,chatId)||await hasRecordedReply(prisma,sessionId,chatId,first.sentAt)){
  const payload={firstSentAt:first.sentAt,lastOutgoingAt:first.sentAt,eligibleAt:addBusinessDays(first.sentAt),status:"closed",reason:"Resposta registrada via webhook."};return prisma.recoverySecondAttempt.upsert({where:{sessionId_chatId:{sessionId,chatId}},create:{sessionId,chatId,...payload},update:{status:"closed",reason:payload.reason}});
 }
 const [outcome,commercial,history]=await Promise.all([
  prisma.recoveryOutcome.findUnique({where:{sessionId_chatId:{sessionId,chatId}}}),
  prisma.recoveryCommercial.findUnique({where:{sessionId_chatId:{sessionId,chatId}}}),
  evaluateLocalSecondAttempt({sessionId,chatId,firstSentAt:first.sentAt,firstMessage:first.messageText})
 ]);
 const result=first.status==="close_approved"||first.status==="ineligible"||outcome||commercial?.phase?
  {status:"closed",reason:"Contato encerrado ou em negociação; não reenviar."}:
  history;
 const status=existing?.status==="approved"&&(result.status==="review"||result.coverageRequired)?"approved":result.status;
 const payload={firstSentAt:first.sentAt,lastOutgoingAt:result.lastOutgoingAt||first.sentAt,checkedAt:new Date(),eligibleAt:result.eligibleAt||addBusinessDays(first.sentAt),status,reason:result.reason,messageText:existing?.messageText||"",approvedAt:status==="approved"?existing?.approvedAt:null};
 return prisma.recoverySecondAttempt.upsert({where:{sessionId_chatId:{sessionId,chatId}},create:{sessionId,chatId,...payload},update:payload});
}
export async function approveSecondAttempt({sessionId,chatId,messageText}){
 const text=String(messageText||"").trim();
 if(text.length<10||text.length>900)throw Error("Mensagem deve conter entre 10 e 900 caracteres.");
 // Recheck local evidence and the short-lived human verification before approval.
 const inspected=await inspectSecondAttempt({sessionId,chatId});
 if(!["review","approved"].includes(inspected.status)||inspected.eligibleAt>new Date()||(await evaluateLocalSecondAttempt({sessionId,chatId,firstSentAt:inspected.firstSentAt,firstMessage:(await prisma.recoveryDecision.findUnique({where:{sessionId_chatId:{sessionId,chatId}}}))?.messageText})).status!=="review")throw Error("Segunda tentativa não elegível; confira a conversa e registre uma verificação recente.");
 const changed=await prisma.recoverySecondAttempt.updateMany({where:{id:inspected.id,status:{in:["review","approved"]},checkedAt:inspected.checkedAt},data:{status:"approved",messageText:text,approvedAt:new Date()}});
 if(!changed.count)throw Error("Estado mudou; revise antes de aprovar.");
 return prisma.recoverySecondAttempt.findUnique({where:{id:inspected.id}});
}
