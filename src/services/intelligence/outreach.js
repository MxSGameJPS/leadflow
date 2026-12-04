import {readHistory} from "../whatsapp/historyClient.js";
import {prisma} from "../../lib/prisma.js";

// Indicadores conservadores: só atribuir uma objeção quando ela foi escrita pelo contato.
import {classifyReply} from "./replyClassifier.js";
export {classifyReply} from "./replyClassifier.js";
import {getRecordedReply} from "../whatsapp/webhookEvents.js";
const validChat=id=>/^\d+@(c\.us|s\.whatsapp\.net|lid)$/.test(id);
export async function pollOutreachReplies({sessionId,limit=8}={}){
 if(!sessionId)throw Error("Sessão OpenWA não configurada.");
 const base=process.env.OPENWA_URL?.trim().replace(/\/+$/,""),key=process.env.OPENWA_API_KEY?.trim();
 if(!base||!key)throw Error("Credenciais OpenWA não configuradas.");
 const [capture,recovery]=await Promise.all([
  prisma.captureApproval.findMany({where:{sessionId,status:"sent",sentAt:{not:null}},select:{leadId:true,chatId:true,messageText:true,sentAt:true}}),
  prisma.recoveryDispatch.findMany({where:{sessionId,status:"sent"},select:{chatId:true,messageSnapshot:true,decisionId:true}})
 ]);
 const decisions=await prisma.recoveryDecision.findMany({where:{id:{in:recovery.map(x=>x.decisionId)}},select:{id:true,sentAt:true}});
 const recoveryDates=new Map(decisions.map(x=>[x.id,x.sentAt]));
 const targets=[
  ...capture.map(x=>({channel:"capture",leadId:x.leadId,chatId:x.chatId,messageText:x.messageText,sentAt:x.sentAt})),
  ...recovery.filter(x=>recoveryDates.get(x.decisionId)).map(x=>({channel:"recovery",chatId:x.chatId,messageText:x.messageSnapshot,sentAt:recoveryDates.get(x.decisionId)}))
 ].filter(x=>validChat(x.chatId));
 const existing=await prisma.outreachObservation.findMany({where:{sessionId},select:{channel:true,chatId:true,checkedAt:true}});
 const last=new Map(existing.map(x=>[x.channel+":"+x.chatId,x.checkedAt?.getTime()||0]));
 targets.sort((a,b)=>(last.get(a.channel+":"+a.chatId)||0)-(last.get(b.channel+":"+b.chatId)||0));
 const report={checked:0,replyFound:0,failed:0,total:targets.length};
 for(const target of targets.slice(0,Math.max(1,Math.min(limit,20)))){
  const where={sessionId_channel_chatId:{sessionId,channel:target.channel,chatId:target.chatId}};
  const previous=await prisma.outreachObservation.findUnique({where});
  const baseData={sessionId,channel:target.channel,chatId:target.chatId,leadId:target.leadId||null,messageText:target.messageText||""};
  const recorded=await getRecordedReply(prisma,sessionId,target.chatId,target.sentAt,target.leadId);
  if(recorded){
   // Covers the reply arriving before the send HTTP acknowledgement was committed.
   await prisma.$transaction(async tx=>{
    const current=await tx.outreachObservation.findUnique({where});
    if(current?.replyAt&&current.replyAt>=recorded.occurredAt){
     await tx.outreachObservation.updateMany({where:{id:current.id,replyAt:current.replyAt},data:{checkedAt:new Date()}});return;
    }
    const category=["opt_out","not_interested"].includes(current?.category)?current.category:recorded.detail||"needs_review";
    const update={status:"replied",category,evidence:recorded.body.slice(0,500),replyAt:recorded.occurredAt,checkedAt:new Date(),lastError:"",aiCategory:"",aiReasoning:"",aiRecommendation:"",aiAnalyzedReplyAt:null};
    await tx.outreachObservation.upsert({where,create:{...baseData,leadId:target.leadId||recorded.leadId||null,...update},update});
   });
   report.checked++;report.replyFound++;continue;
  }
  let data;
  try{
   const messages=await readHistory(target.chatId);
   if(!messages.length||!messages.some(m=>m.fromMe===true&&Math.abs(m.at.getTime()-target.sentAt.getTime())<=120000)){
    // Positive evidence is useful even if the first message is outside the available window.
    if(!messages.some(m=>m.fromMe===false&&m.at.getTime()>=target.sentAt.getTime()-10000))throw Error("Histórico não contém o primeiro envio; ausência de resposta não verificada.");
   }
   const incoming=messages.filter(m=>m.chatId===target.chatId&&!m.isGroup&&m.fromMe===false&&Number.isFinite(Number(m.timestamp))&&Number(m.timestamp)*1000>=target.sentAt.getTime()-10000).sort((a,b)=>Number(a.timestamp)-Number(b.timestamp));
   const latest=incoming.at(-1);
   const text=incoming.filter(m=>String(m.body||"").trim()).at(-1);
   const keepPrior=(!incoming.length&&previous?.status==="replied");
   data={...baseData,status:keepPrior?"replied":incoming.length?"replied":"no_reply_observed",category:keepPrior?previous.category:text?classifyReply(text.body):incoming.length?"non_text_reply":"unclassified",evidence:keepPrior?previous.evidence:text?String(text.body).slice(0,500):"",replyAt:keepPrior?previous.replyAt:latest?new Date(Number(latest.timestamp)*1000):null,checkedAt:new Date(),lastError:""};
   report.checked++;if(incoming.length)report.replyFound++;
  }catch(e){
   let archiveReply=null;
   try{const rows=await readHistory(target.chatId,{source:"archive"});archiveReply=rows.filter(m=>m.direction==="incoming"&&Number.isFinite(Number(m.timestamp))&&Number(m.timestamp)*1000>=target.sentAt.getTime()-10000).sort((a,b)=>Number(a.timestamp)-Number(b.timestamp)).at(-1)}catch{}
   if(archiveReply&&(!previous?.replyAt||Number(archiveReply.timestamp)*1000>=previous.replyAt.getTime())){
    const body=String(archiveReply.body||"").slice(0,500),category=["opt_out","not_interested"].includes(previous?.category)?previous.category:body?classifyReply(body):"non_text_reply";
    data={...baseData,status:"replied",category,evidence:body,replyAt:new Date(Number(archiveReply.timestamp)*1000),checkedAt:new Date(),lastError:""};report.checked++;report.replyFound++;
   }else{
   report.failed++;
   // Falha de consulta NÃO apaga uma resposta já registrada nem vira "sem resposta".
   data={...baseData,status:previous?.status==="replied"?"replied":"unverified",category:previous?.category||"unclassified",evidence:previous?.evidence||"",replyAt:previous?.replyAt||null,checkedAt:new Date(),lastError:String(e.message||e).slice(0,250)};
   }
  }
  // Do not overwrite an inbound event that arrived during the network request.
  await prisma.$transaction(async tx=>{const latest=await tx.outreachObservation.findUnique({where});if(latest?.status==="replied"&&(!data.replyAt||latest.replyAt>data.replyAt||["opt_out","not_interested"].includes(latest.category)&&!["opt_out","not_interested"].includes(data.category)))return;await tx.outreachObservation.upsert({where,create:data,update:data});});
 }
 return report;
}
