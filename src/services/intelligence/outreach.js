import {prisma} from "../../lib/prisma.js";

// Indicadores conservadores: só atribuir uma objeção quando ela foi escrita pelo contato.
export {classifyReply} from "./replyClassifier.js";
import {getRecordedReply,hasRecordedRefusal} from "../whatsapp/webhookEvents.js";
import {chatAliases} from "../whatsapp/webhookSecurity.js";
import {assessRecordedCaptureInbox} from "../capture/replyInboxPolicy.js";
const validChat=id=>/^\d+@(c\.us|s\.whatsapp\.net|lid)$/.test(id);
export async function pollOutreachReplies({sessionId,limit=50,channel,onCaptureAssessment}={}){
 if(!sessionId)throw Error("Sessão OpenWA não configurada.");
 if(channel&&!["capture","recovery"].includes(channel))throw Error("Canal inválido.");
 const [capture,recovery]=await Promise.all([
  channel==="recovery"?[]:prisma.captureApproval.findMany({where:{sessionId,status:"sent",sentAt:{not:null}},select:{leadId:true,chatId:true,messageText:true,sentAt:true}}),
  channel==="capture"?[]:prisma.recoveryDispatch.findMany({where:{sessionId,status:"sent"},select:{chatId:true,messageSnapshot:true,decisionId:true}})
 ]);
 const decisions=await prisma.recoveryDecision.findMany({where:{id:{in:recovery.map(x=>x.decisionId)}},select:{id:true,sentAt:true}});
 const recoveryDates=new Map(decisions.map(x=>[x.id,x.sentAt]));
 const targets=[
  ...capture.map(x=>({channel:"capture",leadId:x.leadId,chatId:x.chatId,messageText:x.messageText,sentAt:x.sentAt})),
  ...recovery.filter(x=>recoveryDates.get(x.decisionId)).map(x=>({channel:"recovery",chatId:x.chatId,messageText:x.messageSnapshot,sentAt:recoveryDates.get(x.decisionId)}))
 ].filter(x=>validChat(x.chatId));
 const existing=await prisma.outreachObservation.findMany({where:{sessionId},select:{channel:true,chatId:true,checkedAt:true,status:true,replyAt:true}});
 const observations=new Map(existing.map(x=>[x.channel+":"+x.chatId,x]));
 const last=new Map(existing.map(x=>[x.channel+":"+x.chatId,x.checkedAt?.getTime()||0]));
 targets.sort((a,b)=>(last.get(a.channel+":"+a.chatId)||0)-(last.get(b.channel+":"+b.chatId)||0));
 const report={checked:0,replyFound:0,unverified:0,failed:0,total:targets.length,source:"local"};
 for(const target of targets.slice(0,Math.max(1,Math.min(100,Number(limit)||50)))){
  if(target.channel==="capture"&&onCaptureAssessment){
   const rows=await prisma.commercialWhatsAppEvent.findMany({where:{accountId:sessionId,direction:{in:["in","out"]},OR:[{chatId:{in:chatAliases(target.chatId)}},{leadId:target.leadId}],occurredAt:{gte:new Date(target.sentAt.getTime()-120000)}},orderBy:[{occurredAt:"desc"},{receivedAt:"desc"}],take:101,select:{direction:true,body:true,occurredAt:true,chatId:true}});
   const refusal=await hasRecordedRefusal(prisma,sessionId,target.chatId,target.leadId);
   const assessment=assessRecordedCaptureInbox({target,rows,refusal,ambiguous:capture.filter(x=>chatAliases(x.chatId).some(chat=>chatAliases(target.chatId).includes(chat))).length!==1});
   onCaptureAssessment({leadId:target.leadId,chatId:target.chatId,checkedAt:new Date().toISOString(),...assessment});
  }
  const where={sessionId_channel_chatId:{sessionId,channel:target.channel,chatId:target.chatId}};
  const baseData={sessionId,channel:target.channel,chatId:target.chatId,leadId:target.leadId||null,messageText:target.messageText||""};
  const recorded=await getRecordedReply(prisma,sessionId,target.chatId,target.sentAt,target.leadId);
  const previous=observations.get(target.channel+":"+target.chatId);
  if(recorded){
   if(previous?.replyAt&&previous.replyAt>=recorded.occurredAt){
    await prisma.outreachObservation.updateMany({where:{sessionId,channel:target.channel,chatId:target.chatId,replyAt:{gte:recorded.occurredAt}},data:{checkedAt:new Date()}});
    report.checked++;report.replyFound++;continue;
   }
   // Covers the reply arriving before the send HTTP acknowledgement was committed.
   await prisma.$transaction(async tx=>{
    const current=await tx.outreachObservation.findUnique({where});
    if(current?.replyAt&&current.replyAt>=recorded.occurredAt){
     await tx.outreachObservation.updateMany({where:{id:current.id,replyAt:current.replyAt},data:{checkedAt:new Date()}});return;
    }
    const category=["opt_out","not_interested"].includes(current?.category)?current.category:recorded.detail||"needs_review";
    const update={status:"replied",category,evidence:recorded.body.slice(0,500),replyAt:recorded.occurredAt,checkedAt:new Date(),lastError:"",aiCategory:"",aiReasoning:"",aiRecommendation:"",aiAnalyzedReplyAt:null};
    if(["opt_out","not_interested","refusal"].includes(current?.aiCategory))update.aiCategory=current.aiCategory;
    await tx.outreachObservation.upsert({where,create:{...baseData,leadId:target.leadId||recorded.leadId||null,...update},update});
   });
   report.checked++;report.replyFound++;continue;
  }
  // No recorded reply is not proof of silence. Preserve positive evidence,
  // replace stale no-reply indicators with unverified and never call OpenWA.
  report.checked++;report.unverified++;
  const checkedAt=new Date(),lastError="Cobertura do histórico não comprovada; use sincronização manual.";
  if(previous){
   await prisma.outreachObservation.updateMany({where:{sessionId,channel:target.channel,chatId:target.chatId,...(previous.status==="replied"?{status:"replied"}:{status:{not:"replied"}})},data:previous.status==="replied"?{checkedAt}:{status:"unverified",checkedAt,lastError}});
  }else{
   await prisma.outreachObservation.upsert({where,create:{...baseData,status:"unverified",checkedAt,lastError},update:{checkedAt}});
  }
 }
 return report;
}
