import {createHash} from "node:crypto";
import {canonicalChat,chatAliases} from "./webhookSecurity.js";
import {classifyReply} from "../intelligence/replyClassifier.js";
const bounded=(v,n)=>typeof v==="string"?v.slice(0,n):"";
const eventId=(account,connection,key)=>createHash("sha256").update(JSON.stringify([account,connection,key])).digest("hex");
async function matchChat(db,account,chat){
 const aliases=chatAliases(chat);
 if(!aliases.length)return null;
 const [approvals,links,recovery]=await Promise.all([
  db.captureApproval.findMany({where:{sessionId:account,chatId:{in:aliases}},take:3}),
  db.whatsAppLeadLink.findMany({where:{sessionId:account,chatId:{in:aliases}},take:3}),
  db.recoveryDecision.findMany({where:{sessionId:account,chatId:{in:aliases}},take:3})
 ]);
 const ids=[...new Set([...approvals,...links].map(r=>r.leadId).filter(Boolean))];
 if(ids.length>1||approvals.length>1||recovery.length>1)return null;
 if(!ids.length&&!recovery.length)return null;
 const leadId=ids[0]||null;
 const first=approvals[0]||(leadId?await db.captureApproval.findUnique({where:{leadId}}):null);
 // A previously verified link may identify the same lead under an opaque LID.
 const capture=first?.sessionId===account?first:null;
 return {leadId,capture,recovery:recovery[0]||null};
}
export async function acceptWebhook(db,account,payload){
 const {event,sessionId:connectionId,data,at,idempotencyKey}=payload;
 const id=eventId(account,connectionId,idempotencyKey);
 return db.$transaction(async tx=>{
  if(await tx.commercialWhatsAppEvent.findUnique({where:{id}}))return {duplicate:true};
  const base={id,accountId:account,connectionId,event,occurredAt:at};
  if(event==="test"){await tx.commercialWhatsAppEvent.create({data:base});return {stored:true};}
  if(event.startsWith("session.")){
   let detail="";
   if(event==="session.restriction"){
    if(typeof data.active!=="boolean")return {ignored:true};
    detail=data.active?"active":"cleared";
   }else detail=bounded(data.status||data.state||"",60);
   await tx.commercialWhatsAppEvent.create({data:{...base,detail}});
   return {stored:true};
  }
  const messageId=bounded(data.messageId||data.id,300),chat=canonicalChat(data.chatId);
  if(!messageId)return {ignored:true};
  if(event==="message.ack"||event==="message.failed"){
   const messages=await tx.commercialWhatsAppEvent.findMany({where:{accountId:account,messageId,event:"message.sent"},take:2});
   if(messages.length!==1||chat&&chat!==messages[0].chatId)return {ignored:true};
   const row=messages[0],detail=event==="message.failed"?"failed":bounded(data.status,30);
   if(!["pending","sent","delivered","read","failed"].includes(detail))return {ignored:true};
   await tx.commercialWhatsAppEvent.create({data:{...base,chatId:row.chatId,leadId:row.leadId,messageId,detail}});
   return {stored:true};
  }
  if(!chat||data.isGroup===true||data.isStatusBroadcast===true||data.fromMe!==(event==="message.sent"))return {ignored:true};
  const messageAt=new Date(Number(data.timestamp)*1000);
  if(!Number.isFinite(messageAt.getTime())||messageAt.getTime()<=0||messageAt.getTime()>Date.now()+300000)return {ignored:true};
  const match=await matchChat(tx,account,chat);
  if(!match)return {ignored:true};
  const direction=event==="message.received"?"in":"out";
  // Message id dedupe across reconnections; no raw personal or group payload storage.
  if(await tx.commercialWhatsAppEvent.findFirst({where:{accountId:account,chatId:chat,messageId,direction}}))return {duplicate:true};
  const body=bounded(data.body,4000),category=direction==="in"?classifyReply(body):"";
  await tx.commercialWhatsAppEvent.create({data:{...base,occurredAt:messageAt,chatId:chat,leadId:match.leadId,messageId,direction,body,detail:category}});
  if(direction==="in"){
   for(const [channel,first] of [["capture",match.capture],["recovery",match.recovery]]){
    if(!first||!first.sentAt||messageAt.getTime()<first.sentAt.getTime()-10000)continue;
    const where={sessionId_channel_chatId:{sessionId:account,channel,chatId:first.chatId}};
    const previous=await tx.outreachObservation.findUnique({where});
    if(!previous?.replyAt||messageAt>=previous.replyAt){
     const update={status:"replied",category,evidence:body.slice(0,500),replyAt:messageAt,checkedAt:new Date(),lastError:"",aiCategory:"",aiReasoning:"",aiRecommendation:"",aiAnalyzedReplyAt:null};
     // A recorded opt-out is not erased by a later generic reply.
     if(previous&&["opt_out","not_interested"].includes(previous.category))update.category=previous.category;
     await tx.outreachObservation.upsert({where,create:{sessionId:account,channel,chatId:first.chatId,leadId:match.leadId,messageText:first.messageText||"",...update},update});
    }
    const model=channel==="capture"?tx.captureFollowup:tx.recoverySecondAttempt;
    await model.updateMany({where:{sessionId:account,chatId:first.chatId,status:{in:["waiting","review","approved","blocked"]}},data:{status:"closed",reason:"Resposta recebida via webhook; não enviar acompanhamento automático."}});
   }
  }
  return {stored:true,leadId:match.leadId,direction};
 },{timeout:10000});
}
export async function getRecordedReply(db,account,chatId,since,leadId=null){
 if(!since)return null;
 const aliases=chatAliases(chatId).map(canonicalChat);
 return db.commercialWhatsAppEvent.findFirst({where:{accountId:account,direction:"in",OR:[{chatId:{in:aliases}},...(leadId?[{leadId}]:[])],occurredAt:{gte:new Date(new Date(since).getTime()-10000)}},orderBy:[{occurredAt:"desc"},{receivedAt:"desc"}],select:{id:true,body:true,detail:true,occurredAt:true,leadId:true}});
}
export async function hasRecordedReply(db,account,chatId,since,leadId=null){
 return !!await getRecordedReply(db,account,chatId,since,leadId);
}
export async function hasRecordedRefusal(db,account,chatId,leadId=null){
 const recorded=await db.commercialWhatsAppEvent.findFirst({where:{accountId:account,direction:"in",detail:{in:["opt_out","not_interested"]},OR:[{chatId:canonicalChat(chatId)},...(leadId?[{leadId}]:[])]},select:{id:true}});
 if(recorded)return true;
 return !!await db.outreachObservation.findFirst({where:{sessionId:account,OR:[{chatId:{in:chatAliases(chatId)}},...(leadId?[{leadId}]:[])],AND:[{OR:[{category:{in:["opt_out","not_interested","refusal"]}},{aiCategory:{in:["opt_out","not_interested","refusal"]}}]}]},select:{id:true}});
}
export async function restrictionActive(db,account,connectionId){
 const row=await db.commercialWhatsAppEvent.findFirst({where:{accountId:account,connectionId,event:"session.restriction"},orderBy:[{occurredAt:"desc"},{receivedAt:"desc"}]});
 return row?.detail==="active";
}
