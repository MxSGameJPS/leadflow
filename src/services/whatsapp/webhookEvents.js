import {createHash} from "node:crypto";
import {canonicalChat,chatAliases} from "./webhookSecurity.js";
import {classifyReply} from "../intelligence/replyClassifier.js";
import {resolveWebhookPhone} from "./webhookIdentity.js";
const bounded=(v,n)=>typeof v==="string"?v.slice(0,n):"";
const eventId=(account,connection,key)=>createHash("sha256").update(JSON.stringify([account,connection,key])).digest("hex");
async function matchChat(db,account,chat,verifiedPhone="",crmIds=[]){
 const aliases=[...new Set([...chatAliases(chat),...chatAliases(verifiedPhone)])];
 if(!aliases.length)return null;
 const [approvals,links,recovery]=await Promise.all([
  db.captureApproval.findMany({where:{sessionId:account,chatId:{in:aliases}},take:3}),
  db.whatsAppLeadLink.findMany({where:{sessionId:account,chatId:{in:aliases}},take:3}),
  db.recoveryDecision.findMany({where:{sessionId:account,chatId:{in:aliases}},take:3})
 ]);
 const linkedIds=[...new Set([...approvals,...links].map(r=>r.leadId).filter(Boolean))];
 const ids=[...new Set([...linkedIds,...crmIds])];
 if(ids.length>1){
  const captureIds=new Set(approvals.map(row=>row.leadId)),linkIds=new Set(links.map(row=>row.leadId));
  const reason=captureIds.size>1?"conflicting_capture_approvals":linkIds.size>1?"conflicting_whatsapp_links":new Set(crmIds).size>1?"conflicting_crm_contacts":"conflicting_cross_source_mapping";
  return {conflict:true,reason};
 }
 // Multiple recovery rows can represent the very same verified chat
 // under different JID suffixes. They do not identify different leads.
 // Preserve every row and apply inbound safety to each one.
 if(!ids.length&&!recovery.length)return null;
 const leadId=ids[0]||null;
 const first=approvals[0]||(leadId?await db.captureApproval.findUnique({where:{leadId}}):null);
 // A previously verified link may identify the same lead under an opaque LID.
 const capture=first?.sessionId===account&&(linkedIds.length>0||aliases.includes(first.chatId))?first:null;
 return {leadId,capture,recovery};
}
export async function acceptWebhook(db,account,payload,{resolvePhone=resolveWebhookPhone,lookupCRM=async()=>[],source="webhook",expectedLeadId=null}={}){
 const {event,sessionId:connectionId,data,at,idempotencyKey}=payload;
 if(!["webhook","archive","manual"].includes(source))throw Error("Origem inválida.");
 const id=eventId(account,connectionId,idempotencyKey);
 const originalChat=canonicalChat(data.chatId);
 let identity={phone:"",reason:""},crmIds=[];
 const isMessage=["message.received","message.sent"].includes(event);
 const isAck=["message.ack","message.failed"].includes(event);
 const individual=Boolean(originalChat)&&data.isGroup!==true&&data.isStatusBroadcast!==true;
 const validMessage=isMessage&&data.fromMe===(event==="message.sent")&&Number.isFinite(Number(data.timestamp))&&Number(data.timestamp)>0&&Number(data.timestamp)*1000<=Date.now()+300000&&Boolean(bounded(data.messageId||data.id,300));
 // Avoid external calls on replay, group traffic or malformed messages.
 if(await db.commercialWhatsAppEvent.findUnique({where:{id},select:{id:true}}))return {duplicate:true};
 if(individual&&(validMessage||isAck)&&originalChat.endsWith("@lid")){
  const direct=await matchChat(db,account,originalChat);
  if(!direct||(!direct.conflict&&!direct.leadId))identity=await resolvePhone(originalChat);
 }
 // Query the same CRM repository as the lead workspace, outside the transaction.
 // Lookup failure is retryable (503), not evidence that the contact is unknown.
 if(individual&&validMessage){
  const known=await matchChat(db,account,originalChat,identity.phone);
  const phone=identity.phone||originalChat;
  if(!known?.conflict&&(!known?.leadId||expectedLeadId||source==="archive")&&phone.endsWith("@c.us")){
   crmIds=await lookupCRM(phone);
   if(!Array.isArray(crmIds)||crmIds.some(id=>typeof id!=="string"||!id))throw Error("Resposta inválida do repositório CRM.");
  }
 }
 return db.$transaction(async tx=>{
  if(await tx.commercialWhatsAppEvent.findUnique({where:{id}}))return {duplicate:true};
  const base={id,accountId:account,connectionId,event,occurredAt:at,source};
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
  // Store only anonymous diagnostic metadata for rejected message events.
  // No chat IDs, message IDs, phone numbers or content are kept for unmatched contacts.
  async function ignored(reason){
   if(source==="webhook")await tx.commercialWhatsAppEvent.create({data:{...base,event:"diagnostic."+event,detail:reason}});
   return {ignored:true,reason};
  }
  const messageId=bounded(data.messageId||data.id,300),chat=identity.phone||originalChat;
  if(!messageId)return ignored("missing_message_id");
  if(event==="message.ack"||event==="message.failed"){
   const messages=await tx.commercialWhatsAppEvent.findMany({where:{accountId:account,messageId,event:"message.sent"},take:2});
   if(messages.length!==1)return ignored("ack_without_unique_send");
   if(chat&&chat!==messages[0].chatId)return ignored("ack_chat_mismatch");
   const row=messages[0],detail=event==="message.failed"?"failed":bounded(data.status,30);
   if(!["pending","sent","delivered","read","failed"].includes(detail))return ignored("unknown_ack_status");
   await tx.commercialWhatsAppEvent.create({data:{...base,chatId:row.chatId,leadId:row.leadId,messageId,detail}});
   return {stored:true};
  }
  if(data.isGroup===true||data.isStatusBroadcast===true)return ignored("non_commercial_chat_kind");
  if(!chat)return ignored("unsupported_chat_id");
  if(data.fromMe!==(event==="message.sent"))return ignored("unexpected_direction");
  const messageAt=new Date(Number(data.timestamp)*1000);
  if(!Number.isFinite(messageAt.getTime())||messageAt.getTime()<=0||messageAt.getTime()>Date.now()+300000)return ignored("invalid_message_timestamp");
  const match=await matchChat(tx,account,originalChat,identity.phone,crmIds);
  if(match?.conflict)return ignored(match.reason||"conflicting_lead_mapping");
  if(!match)return ignored(originalChat.endsWith("@lid")?(identity.phone?"lid_phone_not_in_crm":identity.reason||"lid_unresolved"):"chat_not_in_crm");
  if(expectedLeadId&&match.leadId!==expectedLeadId)return ignored("selected_lead_mismatch");
  const direction=event==="message.received"?"in":"out";
  const scope={accountId:account,direction,OR:[{chatId:{in:[...new Set([chat,...chatAliases(originalChat),...chatAliases(identity.phone)])]}},...(match.leadId?[{leadId:match.leadId}]:[])]};
  const body=bounded(data.body,4000),category=direction==="in"?(body.trim()?classifyReply(body):"non_text_reply"):"";
  if(await tx.commercialWhatsAppEvent.findFirst({where:{...scope,messageId}}))return {duplicate:true};
  // A pasted message has no WhatsApp ID. Only reconcile an exact, unique
  // timestamp/direction/body match, never merge two distinct real messages.
  const exact={...scope,occurredAt:messageAt,body};
  if(source==="manual"){
   if(await tx.commercialWhatsAppEvent.findFirst({where:exact}))return {duplicate:true};
  }else if(body.trim()){
   const manual=await tx.commercialWhatsAppEvent.findMany({where:{...exact,source:"manual"},take:2});
   const real=await tx.commercialWhatsAppEvent.findFirst({where:{...exact,source:{not:"manual"}}});
   if(manual.length===1&&!real){
    await tx.commercialWhatsAppEvent.update({where:{id:manual[0].id},data:{messageId,chatId:chat,source:"manual+"+source}});
    return {duplicate:true,reconciled:true};
   }
  }
  await tx.commercialWhatsAppEvent.create({data:{...base,occurredAt:messageAt,chatId:chat,leadId:match.leadId,messageId,direction,body,detail:category}});
  if(direction==="in"){
   const channels=[["capture",match.capture],...match.recovery.map(row=>["recovery",row])];
   // A CRM conversation can exist without an automated first-contact approval.
   if(match.leadId&&!match.capture?.sentAt){
    const previousOutgoing=await tx.commercialWhatsAppEvent.findFirst({where:{accountId:account,leadId:match.leadId,direction:"out",occurredAt:{lte:messageAt}},orderBy:{occurredAt:"desc"},select:{body:true}});
    channels[0]=["capture",{chatId:chat,sentAt:messageAt,messageText:previousOutgoing?.body||""}];
   }
   for(const [channel,first] of channels){
    if(!first||!first.sentAt||messageAt.getTime()<first.sentAt.getTime()-10000)continue;
    const where={sessionId_channel_chatId:{sessionId:account,channel,chatId:first.chatId}};
    const previous=await tx.outreachObservation.findUnique({where});
    if(!previous?.replyAt||messageAt>=previous.replyAt){
     const update={status:"replied",category,evidence:body.slice(0,500),replyAt:messageAt,checkedAt:new Date(),lastError:"",aiCategory:"",aiReasoning:"",aiRecommendation:"",aiAnalyzedReplyAt:null};
     // A recorded opt-out is not erased by a later generic reply.
     if(previous&&["opt_out","not_interested","refusal"].includes(previous.category))update.category=previous.category;
     if(previous&&["opt_out","not_interested","refusal"].includes(previous.aiCategory))update.aiCategory=previous.aiCategory;
     await tx.outreachObservation.upsert({where,create:{sessionId:account,channel,chatId:first.chatId,leadId:match.leadId,messageText:first.messageText||"",...update},update});
    }
    const model=channel==="capture"?tx.captureFollowup:tx.recoverySecondAttempt;
    await model.updateMany({where:{sessionId:account,chatId:first.chatId,status:{in:["waiting","review","approved","blocked"]}},data:{status:"closed",reason:"Resposta registrada na conversa; não enviar acompanhamento automático."}});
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
