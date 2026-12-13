import {getRecordedReply,hasRecordedReply,hasRecordedRefusal} from "../src/services/whatsapp/webhookEvents.js";
import {ensurePreviewOffer} from "../src/services/capture/approaches.js";
import {isExplicitInvalidRecipient,isRecipientResolutionFailure,classifyCaptureRejection,checkDispatchConnection,requireDispatchConnection,markDispatchAttempt,suspendAfterUncertain} from "../src/services/whatsapp/dispatchSafety.js";
import {commercialAccountId,openwaConnectionId} from "../src/services/whatsapp/accountIdentity.js";
import {hasOtherSessionData} from "../src/services/whatsapp/sessionContinuity.js";
import fs from "node:fs";
import {pollOutreachReplies} from "../src/services/intelligence/outreach.js";
import {saveCaptureReplyInbox} from "../src/services/capture/replyInboxStore.js";
import {publishScheduledSocialPosts} from "../src/services/social/publisher.js";
import {cleanupPublishedSocialMedia} from "../src/services/social/r2Cleanup.js";
import {checkScheduledSocialWeeklyAnalysis} from "../src/services/social/weeklyAutomation.js";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {PrismaClient} from "@prisma/client";
import {getRecoveryRest} from "../src/services/recovery/workSchedule.js";
import {getActivePromotion,readPromotions} from "../src/services/capture/promotionStore.js";
import {buildPromotionMessage,isPromotionVariant,promotionFingerprint} from "../src/services/capture/promotionPolicy.js";
import {captureRunning,captureCampaignActive} from "../src/services/capture/dispatchControl.js";
import {CAPTURE_DAILY_LIMIT,captureCanDispatch,getCaptureDailyUsage} from "../src/services/capture/dailyQuota.js";
import {syncCaptureStageSafely,syncExistingCaptureStages} from "../src/services/capture/crmSync.js";
import {prepareAutonomousCaptureMessage} from "../src/services/capture/autonomousMessage.js";
import {scanCaptureFollowups,dispatchCaptureFollowup} from "../src/services/capture/followup.js";
import {recoveryRunning} from "../src/services/recovery/dispatchControl.js";
import {dispatchSecondAttempt} from "../src/services/recovery/secondDispatch.js";
import {scanRecoverySecondAttempts} from "../src/services/recovery/secondScanner.js";
import {getLead,moveStage} from "../src/repositories/leadRepository.js";
import {getLeadWorkspace} from "../src/services/workspaces/leadWorkspaceStore.js";

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..");
for(const name of [".env.local",".env"]){
 const filename=path.join(root,name);if(!fs.existsSync(filename))continue;
 for(const line of fs.readFileSync(filename,"utf8").split(/\r?\n/)){
  const match=line.match(/^\s*([A-Za-z_][\w]*)\s*=\s*(.*)\s*$/);
  if(!match||process.env[match[1]]!==undefined)continue;
  let value=match[2].trim();
  if((value.startsWith('"')&&value.endsWith('"'))||(value.startsWith("'")&&value.endsWith("'")))value=value.slice(1,-1);
  process.env[match[1]]=value;
 }
}
const prisma=new PrismaClient();
const sessionId=commercialAccountId();
const lock=path.join(root,".recovery-worker.lock");
let lockFd;
try{
 lockFd=fs.openSync(lock,"wx");
}catch(e){
 if(e.code!=="EEXIST")throw e;
 const oldPid=Number(fs.readFileSync(lock,"utf8").trim());
 let active=false;
 if(Number.isInteger(oldPid)&&oldPid>0){try{process.kill(oldPid,0);active=true}catch(error){if(error.code!=="ESRCH")active=true}}
 if(active)throw Error("Monitor de expediente já está executando (PID "+oldPid+").");
 fs.unlinkSync(lock);
 lockFd=fs.openSync(lock,"wx");
}
fs.writeSync(lockFd,String(process.pid));
let running=true,abortSleep=null;
function stop(){running=false;abortSleep?.();}
process.on("SIGINT",stop);process.on("SIGTERM",stop);
const nap=ms=>new Promise(resolve=>{
 const timer=setTimeout(resolve,ms);
 abortSleep=()=>{clearTimeout(timer);resolve();};
});
// Um único worker opera os dois canais e aplica a mesma janela de trabalho.
function dayKey(now=new Date()){return now.getFullYear()+"-"+String(now.getMonth()+1).padStart(2,"0")+"-"+String(now.getDate()).padStart(2,"0")}
async function globalState(){
 const now=new Date();
 const recoveryCount=(await prisma.recoveryDispatch.count({where:{sessionId,dayKey:dayKey(now),status:{in:["sending","sent","uncertain","externally_sent"]}}}))+(await prisma.recoverySecondAttempt.count({where:{sessionId,dayKey:dayKey(now),status:{in:["sending","sent","uncertain"]}}}));
 const captureCount=(await getCaptureDailyUsage(prisma,sessionId,now)).used;
 const recoveryLatest=await prisma.recoveryDecision.findFirst({where:{sessionId,sentAt:{not:null}},orderBy:{sentAt:"desc"},select:{sentAt:true,chatId:true}});
 const lastSecond=await prisma.recoverySecondAttempt.findFirst({where:{sessionId,status:"sent"},orderBy:{sentAt:"desc"},select:{sentAt:true,chatId:true}});
 const initialCaptureLatest=await prisma.captureApproval.findFirst({where:{sessionId,sentAt:{not:null}},orderBy:{sentAt:"desc"},select:{sentAt:true,chatId:true}});
 const followupLatest=await prisma.captureFollowup.findFirst({where:{sessionId,status:"sent"},orderBy:{sentAt:"desc"},select:{sentAt:true,chatId:true}});
 const captureLatest=followupLatest?.sentAt>initialCaptureLatest?.sentAt?followupLatest:initialCaptureLatest;
 const latestRecovery=lastSecond?.sentAt>recoveryLatest?.sentAt?lastSecond:recoveryLatest;
 const latest=(!captureLatest?.sentAt||latestRecovery?.sentAt>captureLatest.sentAt)?latestRecovery:captureLatest;
 const latestFromRecovery=latest===latestRecovery;
 let lastReplyAt=null;
 if(latestFromRecovery&&latest?.chatId){
  const snapshot=await prisma.recoveryFollowupSnapshot.findUnique({where:{sessionId_chatId:{sessionId,chatId:latest.chatId}},select:{latestReplyAt:true}});
  lastReplyAt=snapshot?.latestReplyAt||null;
 }
 return {recoveryCount,captureCount,latest,lastReplyAt,latestFromRecovery};
}
async function captureOne(){
 if(new Date().getDay()===0)return;
 if(!captureRunning()||!await requireDispatchConnection())return;
 const base=process.env.OPENWA_URL?.trim().replace(/\/+$/,""),key=process.env.OPENWA_API_KEY?.trim();
 if(!sessionId||!base||!key){console.warn("[captação] Configuração OpenWA incompleta; sem envio.");return;}
 const conflict=await prisma.recoveryDispatch.count({where:{sessionId,status:"sending"}});
 const captureConflict=await prisma.captureApproval.count({where:{sessionId,status:"sending"}})+await prisma.captureFollowup.count({where:{sessionId,status:"sending"}})+await prisma.recoverySecondAttempt.count({where:{sessionId,status:"sending"}});
 // Tentativas incertas ficam isoladas por lead e nunca voltam a "approved" automaticamente.
 // Somente um envio efetivamente em andamento bloqueia novo despacho.
 if(conflict||captureConflict){console.error("[captação] Há envio em andamento; aguardando conclusão antes do próximo lead.");return}
 const state=await globalState();
 if(!captureCanDispatch(state.captureCount)){console.log("[captação] Limite diário próprio de "+CAPTURE_DAILY_LIMIT+" envios atingido (primeiros contatos e follow-ups).");return;}
 const schedule=getRecoveryRest({lastSentAt:state.latest?.sentAt,lastReplyAt:state.lastReplyAt});
 if(!schedule.working||schedule.resting)return;
 const promotional=captureCampaignActive();
 const configuredPromotions=readPromotions();
 const active=getActivePromotion();
 const excludedVariants=["black_friday","auto_black_friday",...configuredPromotions.filter(p=>p.id!==active?.id).flatMap(p=>[p.id,"auto_"+p.id])];
 const [promos,normal]=promotional?await Promise.all([
  prisma.captureApproval.findMany({where:{sessionId,status:"approved",approachVariant:{in:["black_friday","auto_black_friday"]}},orderBy:{approvedAt:"asc"},take:30}),
  prisma.captureApproval.findMany({where:{sessionId,status:"approved",approachVariant:{notIn:excludedVariants}},orderBy:{approvedAt:"asc"},take:30})
 ]):[[],await prisma.captureApproval.findMany({where:{sessionId,status:"approved",approachVariant:{notIn:excludedVariants}},orderBy:{approvedAt:"asc"},take:30})];
 const rows=[...promos,...normal];
 if(!promotional){const expired=await prisma.captureApproval.count({where:{sessionId,status:"approved",approachVariant:{in:["black_friday","auto_black_friday"]}}});if(expired)console.warn("[captação] "+expired+" aprovação(ões) de campanha inativa; revise as mensagens antes de liberar.");}
 for(const item of rows){
  // Nunca despachar uma oferta Black Friday com o modo desativado ou fora da janela.
  if(["black_friday","auto_black_friday"].includes(item.approachVariant)&&!captureCampaignActive())continue;
  if(isPromotionVariant(item.approachVariant)&&String(item.approachVariant).replace(/^auto_/,"")!==getActivePromotion()?.id)continue;
  if(!/^55\d{10,11}@c\.us$/.test(item.chatId)||!item.messageText?.trim()){
   const status=!/^55\d{10,11}@c\.us$/.test(item.chatId)?"number_review":"message_review";
   const errorReason=status==="number_review"?"Destinatário inválido na fila.":"Mensagem de abordagem vazia.";
   const changed=await prisma.captureApproval.updateMany({where:{id:item.id,status:"approved",chatId:item.chatId,messageText:item.messageText},data:{status,errorReason}});
   if(changed.count)await syncCaptureStageSafely(item.leadId,status);
   console.warn("[captação] "+errorReason,item.leadId);continue;
  }
  const linkedChats=await prisma.whatsAppLeadLink.findMany({where:{leadId:item.leadId},select:{chatId:true}});
  const knownChatIds=[item.chatId,...linkedChats.map(link=>link.chatId)];
  const recovery=await prisma.recoveryDecision.count({where:{sessionId,chatId:{in:knownChatIds}}});
  const previouslySent=await prisma.recoveryDispatch.count({where:{sessionId,chatId:{in:knownChatIds}}});
  if(recovery||previouslySent){
   const changed=await prisma.captureApproval.updateMany({where:{id:item.id,status:"approved"},data:{status:"message_review",errorReason:"Contato já consta na Recuperação; revisar para evitar duplicidade."}});
   if(changed.count)await syncCaptureStageSafely(item.leadId,"message_review");
   console.error("[captação] Contato consta na Recuperação, pulando:",item.leadId);continue
  }
  if(await hasRecordedRefusal(prisma,sessionId,item.chatId,item.leadId)||await prisma.commercialWhatsAppEvent.findFirst({where:{accountId:sessionId,leadId:item.leadId,direction:{in:["in","out"]}},select:{id:true}})||await hasRecordedReply(prisma,sessionId,item.chatId,item.approvedAt,item.leadId)){
   const changed=await prisma.captureApproval.updateMany({where:{id:item.id,status:"approved"},data:{status:"message_review",errorReason:"Conversa ou recusa registrada; revisão necessária."}});
   if(changed.count)await syncCaptureStageSafely(item.leadId,"message_review");
   continue;
  }
  if(!captureRunning())return;
  try{
   const workspace=await getLeadWorkspace(item.leadId);
   if(workspace.lastContactAt&&new Date(workspace.lastContactAt)>new Date(item.approvedAt)){
    const changed=await prisma.captureApproval.updateMany({where:{id:item.id,status:"approved"},data:{status:"message_review",errorReason:"Contato manual mais recente que a aprovação."}});
    if(changed.count)await syncCaptureStageSafely(item.leadId,"message_review");
    console.error("[captação] Contato manual mais recente que a aprovação; despacho suspenso:",item.leadId);
    continue;
   }
  }catch(error){console.error("[captação] Não foi possível validar histórico local; sem envio:",error.message);continue}
  const claimed=await prisma.captureApproval.updateMany({where:{id:item.id,status:"approved",messageText:item.messageText,chatId:item.chatId},data:{status:"sending"}});
  if(claimed.count!==1)continue;
  if(!captureRunning()||(["black_friday","auto_black_friday"].includes(item.approachVariant)&&!captureCampaignActive())){await prisma.captureApproval.updateMany({where:{id:item.id,status:"sending"},data:{status:"approved"}});return;}
  console.log("[captação] Preparando primeiro contato autorizado:",item.leadId);
  let outgoingText=item.messageText;
  let dispatchPromotion=null;
  try{
   dispatchPromotion=getActivePromotion();
   if(isPromotionVariant(item.approachVariant)&&String(item.approachVariant).replace(/^auto_/,"")!==dispatchPromotion?.id){
    await prisma.captureApproval.updateMany({where:{id:item.id,status:"sending"},data:{status:"approved"}});
    return;
   }
   if(dispatchPromotion){
    const lead=await getLead(item.leadId);
    if(!lead)throw Error("Lead não encontrado para a campanha.");
    outgoingText=buildPromotionMessage(lead,dispatchPromotion);
   }else if(isPromotionVariant(item.approachVariant)){
    await prisma.captureApproval.updateMany({where:{id:item.id,status:"sending"},data:{status:"approved"}});
    return;
   }else if(item.approachVariant?.startsWith("auto_")){
    outgoingText=await prepareAutonomousCaptureMessage(item);
    await prisma.captureApproval.updateMany({where:{id:item.id,status:"sending"},data:{messageText:outgoingText}});
   }
  }catch(error){
   await prisma.captureApproval.updateMany({where:{id:item.id,status:"sending"},data:{status:"message_review",errorReason:"Falha ao preparar mensagem; revise antes do envio."}});
   await syncCaptureStageSafely(item.leadId,"message_review");
   console.error("[captação] Falha antes do envio; revisar mensagem:",error.message);
   return;
  }
  try{
   if(!captureRunning()||promotionFingerprint(dispatchPromotion)!==promotionFingerprint(getActivePromotion())){
    await prisma.captureApproval.updateMany({where:{id:item.id,status:"sending"},data:{status:"approved",messageText:item.messageText,approachVariant:item.approachVariant}});
    return;
   }
   if(dispatchPromotion){
    const saved=await prisma.captureApproval.updateMany({where:{id:item.id,status:"sending"},data:{messageText:outgoingText,approachVariant:dispatchPromotion.id}});
    if(saved.count!==1)return;
    if(!captureRunning()||promotionFingerprint(dispatchPromotion)!==promotionFingerprint(getActivePromotion())){
     await prisma.captureApproval.updateMany({where:{id:item.id,status:"sending"},data:{status:"approved",messageText:item.messageText,approachVariant:item.approachVariant}});
     return;
    }
   }
  }catch(error){
   await prisma.captureApproval.updateMany({where:{id:item.id,status:"sending"},data:{status:"approved",messageText:item.messageText,approachVariant:item.approachVariant}});
   console.error("[captação] Promoção indisponível; envio suspenso:",error.message);
   return;
  }
  if(!captureRunning()||!await requireDispatchConnection()||!captureRunning()||!getRecoveryRest().working||new Date().getDay()===0||promotionFingerprint(dispatchPromotion)!==promotionFingerprint(getActivePromotion())){
   await prisma.captureApproval.updateMany({where:{id:item.id,status:"sending"},data:{status:"approved",messageText:item.messageText,approachVariant:item.approachVariant}});
   return;
  }
  if(await hasRecordedRefusal(prisma,sessionId,item.chatId,item.leadId)||await prisma.commercialWhatsAppEvent.findFirst({where:{accountId:sessionId,leadId:item.leadId,direction:{in:["in","out"]}},select:{id:true}})||await hasRecordedReply(prisma,sessionId,item.chatId,item.approvedAt,item.leadId)){
   await prisma.captureApproval.updateMany({where:{id:item.id,status:"sending"},data:{status:"message_review",errorReason:"Conversa ou recusa registrada antes do envio."}});
   await syncCaptureStageSafely(item.leadId,"message_review");return;
  }
  if(!dispatchPromotion)outgoingText=ensurePreviewOffer(outgoingText);
  const prepared=await prisma.captureApproval.updateMany({where:{id:item.id,status:"sending"},data:{messageText:outgoingText}});
  if(prepared.count!==1)return;
  console.log("[captação] Enviando contato autorizado:",item.leadId);
  markDispatchAttempt();
  try{
   const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),25000);
   let response;
   try{response=await fetch(base+"/api/sessions/"+encodeURIComponent(openwaConnectionId())+"/messages/send-text",{
    method:"POST",headers:{"X-API-Key":key,"Idempotency-Key":"capture-"+item.id+"-"+new Date(item.approvedAt).getTime(),"Content-Type":"application/json"},
    body:JSON.stringify({chatId:item.chatId,text:outgoingText,linkPreview:false}),signal:controller.signal,cache:"no-store"
   });}finally{clearTimeout(timer)}
   if(!response.ok){
    let detail="";
    try{const payload=await response.json();detail=String(payload?.error?.message||payload?.message||payload?.error||"").slice(0,250)}catch{}
    const failure=new Error("OpenWA HTTP "+response.status+(detail?": "+detail:""));
    if(isExplicitInvalidRecipient(response.status,detail)||isRecipientResolutionFailure(response.status,detail)){
     const classification=classifyCaptureRejection(response.status,detail,(await checkDispatchConnection()).ready);
     if(classification==="invalid_number")failure.code="INVALID_DESTINATION";
     if(classification==="number_review")failure.code="RECIPIENT_UNRESOLVED";
    }
    throw failure;
   }
   // Uma resposta HTTP 2xx com erro explícito também não confirma entrega.
   const rawResponse=await response.text().catch(()=>"");
   if(rawResponse){
    let payload=null;
    try{payload=JSON.parse(rawResponse)}catch{}
    if(payload&&(payload.success===false||payload.ok===false||payload.error)){
     const reason=String(payload.error?.message||payload.error||payload.message||"Falha no despacho").slice(0,250);
     const err=new Error(reason);
     // Unstructured 2xx errors are ambiguous; do not classify as invalid recipient.
     throw err;
    }
   }
   await prisma.captureApproval.update({where:{id:item.id},data:{status:"sent",sentAt:new Date(),errorReason:""}});
   // The dispatch is already confirmed. A CRM sync failure must never mark it uncertain or retry the message.
   await syncCaptureStageSafely(item.leadId,"sent");
   console.log("[captação] Confirmado:",item.leadId);
  }catch(e){
   const invalid=e.code==="INVALID_DESTINATION",unresolved=e.code==="RECIPIENT_UNRESOLVED";
   const status=invalid?"invalid_number":unresolved?"number_review":"uncertain";
   const errorReason=invalid?"OpenWA confirmou destinatário inválido.":unresolved?"OpenWA não conseguiu localizar o destinatário. O número pode não estar registrado ou a sessão pode não ter uma conversa existente. Confira o número antes de reaprovar.":"Resultado do envio incerto; confira o WhatsApp antes de nova tentativa.";
   const changed=await prisma.captureApproval.updateMany({where:{id:item.id,status:"sending"},data:{status,errorReason}}).catch(()=>null);
   if(changed?.count)await syncCaptureStageSafely(item.leadId,status);
   if(status==="uncertain"||!changed?.count)suspendAfterUncertain(e.message);
   console.error(invalid?"[captação] Número inválido confirmado — corrigir CRM:":unresolved?"[captação] Destinatário não localizado — revisão individual, sem suspender a conexão:":"[captação] Resultado incerto — não repetir automaticamente:",e.message);
  }
  return;
 }
}
// Disabled unless explicitly opted in. This process never generates or approves messages.
async function dispatchOne(){
 if(!recoveryRunning()||new Date().getDay()===0)return;
 if(!await requireDispatchConnection())return;
 const base=process.env.OPENWA_URL?.trim().replace(/\/+$/,"");
 const key=process.env.OPENWA_API_KEY?.trim();
 if(!base||!key){console.error("[envio] OpenWA não configurado.");return}
 // Never proceed while an outcome is uncertain: an earlier HTTP timeout may have sent.
 const pendingSecond=await prisma.recoverySecondAttempt.count({where:{sessionId,status:"uncertain"}});
 const uncertain=pendingSecond+await prisma.recoveryDispatch.count({where:{sessionId,status:{in:["uncertain","sending"]}}})+await prisma.captureApproval.count({where:{sessionId,status:{in:["uncertain","sending"]}}});
 if(uncertain){console.error("[envio] Bloqueado: há envio incerto ou em andamento.");return}
 const today=new Date();
 const day=`${today.getFullYear()}-${String(today.getMonth()+1).padStart(2,"0")}-${String(today.getDate()).padStart(2,"0")}`;
 const count=await prisma.recoveryDispatch.count({where:{sessionId,dayKey:day,status:{in:["sending","sent","uncertain","externally_sent"]}}});
 const secondToday=await prisma.recoverySecondAttempt.count({where:{sessionId,dayKey:day,status:{in:["sending","sent","uncertain"]}}});
 if(count+secondToday>=10){console.error("[envio] Limite diário da Recuperação de 10 envios atingido.");return}
 const reservations=await prisma.recoveryDispatch.findMany({where:{sessionId,status:"reserved"},orderBy:{createdAt:"asc"}});
 let candidate=null;
 for(const item of reservations){
  const decision=await prisma.recoveryDecision.findUnique({where:{id:item.decisionId}});
  if(await hasRecordedRefusal(prisma,sessionId,item.chatId)||await hasRecordedReply(prisma,sessionId,item.chatId,item.createdAt)){console.warn("[recuperação] Reserva com resposta ou recusa posterior; revisão necessária:",item.id);continue;}
  if(decision?.status==="message_approved"&&decision.consentConfirmed&&!decision.sentAt&&decision.messageText===item.messageSnapshot){
   candidate=item;break;
  }
  console.error("[envio] Reserva inválida ignorada, sem enviar:",item.id);
 }
 if(!candidate){console.log("[envio] Nenhuma reserva elegível entre",reservations.length,"reservas.");return;}
 const captureForChat=await prisma.captureApproval.findFirst({where:{sessionId,chatId:candidate.chatId,status:{in:["approved","sending","sent","uncertain"]}}});
 if(captureForChat){console.error("[envio] Contato também está na Captação; revisão manual necessária:",candidate.chatId);return;}
 if(candidate.dayKey!==day)console.log("[envio] Reserva antiga aprovada será contabilizada no dia do envio:",candidate.id);
 const latest=await prisma.recoveryDecision.findFirst({where:{sessionId,sentAt:{not:null}},orderBy:{sentAt:"desc"},select:{sentAt:true,chatId:true}});
 const snapshot=latest?await prisma.recoveryFollowupSnapshot.findUnique({where:{sessionId_chatId:{sessionId,chatId:latest.chatId}},select:{latestReplyAt:true}}):null;
 let lastReplyAt=snapshot?.latestReplyAt;
 if(latest?.sentAt&&(!lastReplyAt||new Date(lastReplyAt)<=latest.sentAt)){
  try{lastReplyAt=await findLatestLocalReply(latest.chatId,latest.sentAt)}catch(e){console.error("[envio] Não foi possível confirmar resposta:",e.message);return}
 }
 const shared=await globalState();
 const schedule=getRecoveryRest({lastSentAt:shared.latest?.sentAt,lastReplyAt:shared.latestFromRecovery?lastReplyAt:null});
 if(!schedule.working||schedule.resting)return;
 if(!getRecoveryRest({lastSentAt:shared.latest?.sentAt,lastReplyAt:shared.latestFromRecovery?lastReplyAt:null}).working)return;
 // SQLite updateMany is our atomic claim; never retry sending/uncertain records.
 if(!recoveryRunning()||!await requireDispatchConnection()||!recoveryRunning()||!getRecoveryRest().working)return;
 if(await hasRecordedRefusal(prisma,sessionId,candidate.chatId)||await hasRecordedReply(prisma,sessionId,candidate.chatId,candidate.createdAt))return;
 const claimed=await prisma.recoveryDispatch.updateMany({where:{id:candidate.id,status:"reserved"},data:{status:"sending",dayKey:day}});
 if(claimed.count!==1)return;
 console.log("[envio] Mensagem aprovada reservada, destino:",candidate.chatId);
 markDispatchAttempt();
 try{
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),25000);
  let response;
  try{
   response=await fetch(`${base}/api/sessions/${encodeURIComponent(openwaConnectionId())}/messages/send-text`,{
    method:"POST",headers:{"X-API-Key":key,"Idempotency-Key":candidate.id,"Content-Type":"application/json"},
    body:JSON.stringify({chatId:candidate.chatId,text:candidate.messageSnapshot,linkPreview:false}),signal:controller.signal,cache:"no-store"
   });
  }finally{clearTimeout(timer)}
  if(!response.ok)throw Error("OpenWA HTTP "+response.status);
  await prisma.$transaction(async tx=>{
   await tx.recoveryDispatch.update({where:{id:candidate.id},data:{status:"sent"}});
   await tx.recoveryDecision.update({where:{id:candidate.decisionId},data:{status:"sent",sentAt:new Date()}});
   await tx.recoveryDecisionAudit.create({data:{decisionId:candidate.decisionId,action:"sent",previousStatus:"message_approved",reason:"Envio agendado autorizado por configuração local explícita e mensagem previamente aprovada."}});
  });
  console.log("[envio] Confirmado:",candidate.chatId);
 }catch(e){
  await prisma.recoveryDispatch.update({where:{id:candidate.id},data:{status:"uncertain"}}).catch(()=>{});
  suspendAfterUncertain(e.message);
  console.error("[envio] RESULTADO INCERTO. Envio automático bloqueado até revisão:",e.message);
 }
}

async function findLatestLocalReply(chatId,sentAt){
 const recorded=await getRecordedReply(prisma,sessionId,chatId,sentAt);
 return recorded?.occurredAt||null;
}
let lastOutreachScan=0;
let lastCaptureInboxScan=0;
let lastSocialCycle=0;
let lastWeeklyCheck=0;
let lastCaptureFollowupScan=0;
let lastCaptureCrmSync=0;
let lastSecondScan=0;
async function check(){
 if(Date.now()-lastSocialCycle>=60000){
  lastSocialCycle=Date.now();
  try{await publishScheduledSocialPosts();await cleanupPublishedSocialMedia()}catch(e){console.error("[social] Agenda ou limpeza R2 indisponível:",e.message)}
 }
 if(Date.now()-lastWeeklyCheck>=15*60*1000){
  lastWeeklyCheck=Date.now();
  try{await checkScheduledSocialWeeklyAnalysis()}catch(e){console.error("[social] Relatório semanal não gerado; nova tentativa mais tarde:",e.message)}
 }
 if(!process.env.OPENWA_SESSION_ID?.trim()){console.log("[expediente] OPENWA_SESSION_ID ausente.");return;}
 if(await hasOtherSessionData(prisma,sessionId)){console.warn("[expediente] Histórico de sessões antigas encontrado. Envios bloqueados até migração da conta: npm run whatsapp:account");return;}
 if(sessionId&&Date.now()-lastCaptureInboxScan>=60000){
  lastCaptureInboxScan=Date.now();
  const updates=[];
  try{
   const result=await pollOutreachReplies({sessionId,channel:"capture",limit:50,onCaptureAssessment:item=>updates.push(item)});
   console.log("[captação respostas] Monitoramento:",JSON.stringify(result));
  }catch(error){console.error("[captação respostas] Monitoramento indisponível:",error.message)}
  if(updates.length)try{await saveCaptureReplyInbox(sessionId,updates)}catch(error){console.error("[captação respostas] Registro local indisponível:",error.message)}
 }
 if(sessionId&&Date.now()-lastOutreachScan>5*60*1000){
  lastOutreachScan=Date.now();
  try{const result=await pollOutreachReplies({sessionId,channel:"recovery",limit:50});console.log("[inteligência] Monitoramento de respostas:",JSON.stringify(result));}
  catch(e){console.error("[inteligência] Monitoramento indisponível:",e.message)}
 }
 if(!sessionId){console.log("[expediente] OPENWA_SESSION_ID ausente.");return;}
  if(Date.now()-lastCaptureCrmSync>=10*60*1000){lastCaptureCrmSync=Date.now();try{await syncExistingCaptureStages(prisma,sessionId)}catch(error){console.error("[captação] Sincronização CRM indisponível:",error.message)}}
 if(Date.now()-lastCaptureFollowupScan>10*60*1000){lastCaptureFollowupScan=Date.now();try{await scanCaptureFollowups(sessionId)}catch(error){console.error("[captação acompanhamento] Falha ao analisar:",error.message)}}
 if(Date.now()-lastSecondScan>=10*60*1000){lastSecondScan=Date.now();try{await scanRecoverySecondAttempts(sessionId)}catch(e){console.error("[recuperação 2ª] Análise indisponível:",e.message)}}
 const latest=await prisma.recoveryDecision.findFirst({where:{sessionId,sentAt:{not:null}},orderBy:{sentAt:"desc"},select:{chatId:true,sentAt:true}});
 const snapshot=latest?await prisma.recoveryFollowupSnapshot.findUnique({where:{sessionId_chatId:{sessionId,chatId:latest.chatId}},select:{latestReplyAt:true}}):null;
 let lastReplyAt=snapshot?.latestReplyAt;
 if(latest?.sentAt&&(!lastReplyAt||new Date(lastReplyAt)<=latest.sentAt)){
  try{
   const live=await findLatestLocalReply(latest.chatId,latest.sentAt);
   if(live){lastReplyAt=live;
    await prisma.recoveryFollowupSnapshot.updateMany({where:{sessionId,chatId:latest.chatId},data:{latestReplyAt:live}}); 
   }
  }catch(e){console.error("[expediente] Consulta da resposta não confirmada:",e.message)}
 }
 const shared=await globalState();
 const state=getRecoveryRest({lastSentAt:shared.latest?.sentAt,lastReplyAt:shared.latestFromRecovery?lastReplyAt:null});
 const pending=await prisma.recoveryDispatch.count({where:{sessionId,status:"reserved"}});
 if(state.working&&!state.resting&&(captureRunning()||recoveryRunning())&&await requireDispatchConnection()){
  if(recoveryRunning()&&pending>0&&shared.recoveryCount<10)await dispatchOne();
  if(captureCanDispatch(shared.captureCount))await captureOne();
  if(captureCanDispatch(shared.captureCount))await dispatchCaptureFollowup(sessionId);
  if(recoveryRunning()&&pending===0&&shared.recoveryCount<10)await dispatchSecondAttempt({sessionId,lastSentAt:shared.latest?.sentAt,lastReplyAt:shared.lastReplyAt});
 }
 const phase=!state.working?"dormindo":state.resting?"descansando":"em expediente";
 if(state.working&&pending>0&&!recoveryRunning())console.log("[expediente] Envios pendentes, mas despacho automático desativado.");
 console.log("[expediente]",new Date().toLocaleString(),phase,"reservas:",pending,"captação aprovada:",await prisma.captureApproval.count({where:{sessionId,status:"approved"}}),"recuperação hoje:",shared.recoveryCount+"/10","captação hoje:",shared.captureCount+"/"+CAPTURE_DAILY_LIMIT,state.restUntil?"retorno: "+new Date(state.restUntil).toLocaleTimeString():"");
}
try{
 console.log("[expediente] Relógio local Windows; 08h–18h; pausa de 30 min. Recuperação: "+(recoveryRunning()?"ATIVADA":"DESATIVADA")+"; Captação: "+(captureRunning()?"ATIVADA":"DESATIVADA"));
 while(running){try{await check()}catch(e){console.error("[expediente]",e.message)}if(running)await nap(60000)}
}finally{
 await prisma.$disconnect();
 try{fs.closeSync(lockFd);fs.unlinkSync(lock)}catch{}
}
