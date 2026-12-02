import {hasOtherSessionData} from "../../../../services/whatsapp/sessionContinuity.js";
import {commercialAccountId} from "../../../../services/whatsapp/accountIdentity.js";
import {NextResponse} from "next/server";
import {prisma} from "../../../../lib/prisma.js";
import {getLead,updateLead} from "../../../../repositories/leadRepository.js";
import {CAPTURE_APPROACHES,captureApproachForLead} from "../../../../services/capture/approaches.js";
import {captureCampaignActive} from "../../../../services/capture/dispatchControl.js";
import {captureIntakePaused} from "../../../../services/capture/intakeControl.js";
import {repairInvalidCaptureNumber} from "../../../../services/capture/bulkApproval.js";
import {normalizeCapturePhone,saveCapturePhone,isNumberError} from "../../../../services/capture/contactCorrection.js";
import {syncCaptureStageSafely} from "../../../../services/capture/crmSync.js";
export const runtime="nodejs";
const invalid=error=>NextResponse.json({error},{status:400});
export async function GET(request){
 if(process.env.NODE_ENV==="production")return invalid("Somente ambiente local.");
 const leadId=new URL(request.url).searchParams.get("leadId");
 if(!leadId)return invalid("Lead obrigatório.");
 const approval=await prisma.captureApproval.findUnique({where:{leadId}});
 return NextResponse.json({approval,campaignActive:captureCampaignActive()});
}
export async function POST(request){
 if(process.env.NODE_ENV==="production")return NextResponse.json({error:"Somente ambiente local."},{status:403});
 try{
  const {leadId,action,messageText,confirmed,whatsapp,approachVariant,confirmedNotSent}=await request.json();
  const lead=await getLead(leadId);
  if(!lead)return invalid("Lead não encontrado.");
  const existing=await prisma.captureApproval.findUnique({where:{leadId}});
  if(action==="save_phone"){
   const result=await saveCapturePhone({leadId,whatsapp,approval:existing,updateLead,confirmedNotSent:confirmedNotSent===true,
    requeue:async({approval,phone,confirmedNotSent})=>{
     if(await hasOtherSessionData(prisma,commercialAccountId()))throw Error("Migre o histórico da sessão antiga antes de reenfileirar.");
     if(captureIntakePaused())throw Error("Novas aprovações estão pausadas. Retome-as para reenfileirar.");
     await repairInvalidCaptureNumber({sessionId:commercialAccountId(),leadId,expectedApproval:approval,expectedPhone:phone,confirmedNotSent});
     return {...approval,status:"approved",chatId:phone+"@c.us",errorReason:"",sentAt:null};
    }});
   if(result.requeued)result.approval=await prisma.captureApproval.findUnique({where:{leadId}})||result.approval;
   return NextResponse.json(result);
  }
  if(await hasOtherSessionData(prisma,commercialAccountId()))return NextResponse.json({error:"Migre o histórico da sessão antiga antes de modificar autorizações."},{status:409});
  if(action==="repair_number"){
   if(captureIntakePaused())return NextResponse.json({error:"Novas aprovações estão pausadas."},{status:423});
   if(confirmed!==true||!isNumberError(existing?.status))return invalid("Confirme a revisão do número e a nova autorização.");
   const corrected=normalizeCapturePhone(whatsapp);
   if(!corrected||corrected!==normalizeCapturePhone(lead.whatsapp))return invalid("Salve o WhatsApp corrigido antes de reenfileirar.");
   await repairInvalidCaptureNumber({sessionId:commercialAccountId(),leadId});
   const approval=await prisma.captureApproval.findUnique({where:{leadId}});
   return NextResponse.json({approval,whatsapp:lead.whatsapp,notice:"Lead aprovado novamente. O envio seguirá a fila, sem disparo imediato."});
  }
  const proposed=String(whatsapp||lead.whatsapp||lead.phone||"").trim();
  const phone=normalizeCapturePhone(proposed);
  if(!phone)return invalid("Não encontrei telefone brasileiro válido para o lead. Informe ou corrija o WhatsApp antes de aprovar.");
  const sessionId=commercialAccountId();
  if(!sessionId)return invalid("Configure a sessão OpenWA.");
  if(existing?.status==="sent"||existing?.status==="sending"||existing?.status==="uncertain")return NextResponse.json({error:"Contato já enviado ou com situação incerta; bloqueado."},{status:409});
  const chatId=phone+"@c.us";
  const links=await prisma.whatsAppLeadLink.findMany({where:{leadId}});
  const chats=[chatId,...links.map(l=>l.chatId)];
  const previous=await prisma.recoveryDispatch.findFirst({where:{sessionId,chatId:{in:chats}}});
  const decision=await prisma.recoveryDecision.findFirst({where:{sessionId,chatId:{in:chats}}});
  if(previous||decision)return NextResponse.json({error:"Este lead já consta no fluxo de Recuperação. Revise a conversa antes de qualquer primeiro contato."},{status:409});
  const other=await prisma.captureApproval.findFirst({where:{sessionId,chatId,leadId:{not:leadId}}});
  if(other)return NextResponse.json({error:"Este WhatsApp já está associado a outro lead na Captação."},{status:409});
  if(action==="approve"){
   if(captureIntakePaused())return NextResponse.json({error:"Novas aprovações estão pausadas."},{status:423});
   if(isNumberError(existing?.status))return invalid("Salve o número corrigido e use Reaprovar número corrigido.");
   // Um lead novo não possui chat no OpenWA. Um histórico inexistente não é pré-requisito para aprovação humana.
   // Bloqueios locais acima permanecem; envio automático segue desativado nesta etapa.
   if(confirmed!==true)return invalid("Confirme a autorização para o primeiro contato.");
   const message=String(messageText||"").trim();
   if(message.length<20||message.length>2000)return invalid("Mensagem deve ter entre 20 e 2.000 caracteres.");
   if(existing&&existing.status!=="draft"&&existing.status!=="rejected")return NextResponse.json({error:"Esta autorização já foi registrada."},{status:409});
   const variant=CAPTURE_APPROACHES.some(v=>v.id===approachVariant)?approachVariant:captureApproachForLead(lead);
   // Preserve source phone; explicit approval authorizes this validated destination for first contact.
   if(phone!==normalizeCapturePhone(lead.whatsapp))await updateLead(leadId,{whatsapp:phone});
   const approval=await prisma.captureApproval.upsert({where:{leadId},create:{leadId,sessionId,chatId,status:"approved",messageText:message,approachVariant:variant,approvedAt:new Date()},update:{status:"approved",messageText:message,approachVariant:variant,approvedAt:new Date(),sessionId,chatId}});
   await syncCaptureStageSafely(leadId,"approved");
   return NextResponse.json({approval,notice:"Primeiro contato aprovado para o telefone cadastrado. O envio seguirá a fila e o expediente da Captação. Confirme previamente que é um contato comercial inédito."});
  }
  if(action==="reject"){
   if(existing&&existing.status!=="draft"&&existing.status!=="rejected")return NextResponse.json({error:"Autorização já registrada; não é possível rejeitar nesta etapa."},{status:409});
   const approval=await prisma.captureApproval.upsert({where:{leadId},create:{leadId,sessionId,chatId,status:"rejected",messageText:String(messageText||"").slice(0,2000)},update:{status:"rejected",messageText:String(messageText||"").slice(0,2000)}});
   return NextResponse.json({approval});
  }
  return invalid("Ação inválida.");
 }catch(e){return NextResponse.json({error:String(e.message||e)},{status:400})}
}
