import {createHash} from "node:crypto";
import {acceptWebhook} from "./webhookEvents.js";
import {canonicalChat} from "./webhookSecurity.js";
import {findCRMPhoneMatches,resolveWebhookPhone} from "./webhookIdentity.js";
import {normalizeCapturePhone} from "../capture/contactCorrection.js";
import {archiveMessage,readArchiveWindow} from "./conversationArchive.js";
const active=new Set();
const hash=value=>createHash("sha256").update(JSON.stringify(value)).digest("hex");
const validLead=id=>typeof id==="string"&&/^[-\w]{4,160}$/.test(id);
export function leadChat(lead){
 const phone=normalizeCapturePhone(typeof lead?.whatsapp==="string"&&lead.whatsapp.trim()?lead.whatsapp:lead?.phone);
 if(!phone)throw Error("Lead sem WhatsApp brasileiro válido.");
 return phone+"@c.us";
}
export function manualMessageData({direction,body,occurredAt},now=Date.now()){
 if(!["in","out"].includes(direction)||typeof body!=="string"||!body.trim()||body.length>4000)throw Error("Informe direção e mensagem de até 4.000 caracteres.");
 const ms=new Date(occurredAt).getTime();
 if(!Number.isFinite(ms)||ms<=0||ms>now+5000)throw Error("Informe a data e hora reais da mensagem.");
 return {timestamp:Math.floor(ms/1000),fromMe:direction==="out",body:body.trim()};
}
export async function registerManual({db,account,connectionId,leads,leadId,input}){
 if(!validLead(leadId))throw Error("Lead inválido.");
 const lead=leads.find(l=>l.id===leadId);
 if(!lead)throw Error("Lead não localizado.");
 const chatId=leadChat(lead),data=manualMessageData(input);
 if(findCRMPhoneMatches(leads,chatId).length!==1)throw Error("Telefone compartilhado por vários leads. Resolva o vínculo antes de registrar.");
 const id="manual:"+hash([leadId,chatId,data.timestamp,data.fromMe,data.body]);
 return acceptWebhook(db,account,{event:data.fromMe?"message.sent":"message.received",sessionId:connectionId,at:new Date(data.timestamp*1000),idempotencyKey:id,data:{...data,id,chatId}},{source:"manual",expectedLeadId:leadId,lookupCRM:async chat=>findCRMPhoneMatches(leads,chat)});
}
export async function syncConversations({db,account,connectionId,leads,leadId="",from="",to="",settings,request=fetch}){
 if(leadId&&!validLead(leadId))throw Error("Lead inválido.");
 const scope=leadId?"lead:"+leadId:"all",lock=account+":"+connectionId;
 if(active.has(lock))throw Error("Já existe uma sincronização em execução.");
 active.add(lock);
 try{
  const selected=leadId?leads.find(l=>l.id===leadId):null;
  if(leadId&&!selected)throw Error("Lead não localizado.");
  const chatId=selected?leadChat(selected):"";
  if(chatId&&findCRMPhoneMatches(leads,chatId).length!==1)throw Error("Telefone compartilhado; revise o cadastro antes de sincronizar.");
  const where={accountId_connectionId_scope:{accountId:account,connectionId,scope}};
  const previous=await db.commercialConversationSync.findUnique({where});
  const now=Date.now(),until=to?new Date(to).getTime():now,requested=from?new Date(from).getTime():null;
  if(!Number.isFinite(until)||until<=0||until>now)throw Error("Data final inválida.");
  if(from&&(!Number.isFinite(requested)||requested<=0||requested>=until))throw Error("Data inicial inválida.");
  const since=requested??(previous?.cursorAt?Math.max(0,previous.cursorAt.getTime()-5*60*1000):until-7*86400000);
  if(since>=until)throw Error("Informe um intervalo com início anterior ao fim.");
  const report={since:new Date(since),until:new Date(until),stored:0,duplicates:0,ignored:0,ignoredReasons:{},complete:false,archiveOnly:true};
  const ignore=reason=>{report.ignored++;report.ignoredReasons[reason]=(report.ignoredReasons[reason]||0)+1;};
  const start={lastAttemptAt:new Date(),resultJson:JSON.stringify({...report,running:true})};
  await db.commercialConversationSync.upsert({where,create:{accountId:account,connectionId,scope,...start},update:start});
  const phoneIndex=new Map();
  for(const lead of leads){try{const phone=leadChat(lead);if(!phoneIndex.has(phone))phoneIndex.set(phone,[]);phoneIndex.get(phone).push(lead.id)}catch{}}
  const lookupCRM=async chat=>[...new Set(phoneIndex.get(canonicalChat(chat))||[])];
  const [approvals,links,recovery]=await Promise.all([db.captureApproval.findMany({where:{sessionId:account},select:{chatId:true}}),db.whatsAppLeadLink.findMany({where:{sessionId:account},select:{chatId:true}}),db.recoveryDecision.findMany({where:{sessionId:account},select:{chatId:true}})]);
  const known=new Set([...approvals,...links,...recovery].map(r=>canonicalChat(r.chatId)).filter(Boolean));
  const resolved=new Map();
  async function resolvePhone(lid){if(!resolved.has(lid))resolved.set(lid,await resolveWebhookPhone(lid,{settings,request}));return resolved.get(lid);}
  try{
   const result=await readArchiveWindow({...settings,sessionId:connectionId,since,until,chatId,request,onPage:async rows=>{
    for(const row of rows){
     const data=archiveMessage(row,{sessionId:connectionId,since,until});
     if(!data){ignore("unsupported_or_unconfirmed");continue;}
     const original=data.chatId;
     let phone=original;
     if(original.endsWith("@lid")&&!known.has(original))phone=(await resolvePhone(original)).phone;
     if(!phone||!known.has(original)&&!known.has(phone)&&!(await lookupCRM(phone)).length){ignore(!phone?"lid_unresolved":"not_commercial");continue;}
     const event=data.fromMe?"message.sent":"message.received";
     const r=await acceptWebhook(db,account,{event,sessionId:connectionId,at:new Date(data.timestamp*1000),idempotencyKey:"archive:"+hash([data.id,data.fromMe]),data},{source:"archive",expectedLeadId:leadId||null,lookupCRM,resolvePhone});
     if(r.stored)report.stored++;else if(r.duplicate)report.duplicates++;else ignore(r.reason||"not_associated");
    }
   }});
   Object.assign(report,result);
   if(!result.complete)report.error="Limite de 2.000 mensagens por execução; escolha um intervalo menor. Cursor preservado.";
   // A complete archive walk means only that stored rows were scanned.
   // It is never a certificate of uninterrupted WhatsApp coverage.
   const update={resultJson:JSON.stringify(report),...(result.complete?{lastCompletedAt:new Date(),cursorAt:new Date(previous?.cursorAt&&since>previous.cursorAt.getTime()?previous.cursorAt.getTime():Math.max(until,previous?.cursorAt?.getTime()||0))}:{})};
   await db.commercialConversationSync.update({where,data:update});
   return report;
  }catch(error){
   report.error=String(error.message||"Falha na sincronização.").slice(0,180);
   await db.commercialConversationSync.update({where,data:{resultJson:JSON.stringify(report)}});
   return report;
  }
 }finally{active.delete(lock);}
}
