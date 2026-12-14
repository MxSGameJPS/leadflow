import {getActivePromotion} from "./promotionStore.js";
import {buildPromotionMessage} from "./promotionPolicy.js";
import {prisma} from "../../lib/prisma.js";
import {getLead} from "../../repositories/leadRepository.js";
import {captureApproachForLead,buildCaptureMessage} from "./approaches.js";
import {scoreCaptureLead} from "./prioritization.js";
import {captureCampaignActive} from "./dispatchControl.js";
import {getLeadWorkspace} from "../workspaces/leadWorkspaceStore.js";
import {syncCaptureStageSafely} from "./crmSync.js";
class CaptureRejection extends Error {}

export function candidatePhone(lead){
 for(const raw of [lead?.whatsapp,lead?.phone]){
  let digits=String(raw||"").replace(/\D/g,"");
  if(digits.startsWith("0")&&digits.length===12)digits=digits.slice(1);
  if([10,11].includes(digits.length))digits="55"+digits;
  if(/^55\d{10,11}$/.test(digits))return digits;
 }
 return null;
}
const blockedStages=new Set(["ganho","perdido","contatado","sem_resposta","com_resposta","proposta","proposta_rejeitada","negociacao"]);
export async function authorizeCaptureBatch({sessionId,leadIds}){
 if(!sessionId)throw Error("Sessão OpenWA não configurada.");
 if(!Array.isArray(leadIds)||!leadIds.length||leadIds.length>50||new Set(leadIds).size!==leadIds.length||leadIds.some(x=>typeof x!=="string"||x.length>128))throw Error("Selecione de 1 a 50 leads distintos.");
 const results=[];
 const blackFriday=captureCampaignActive();
 const promotion=getActivePromotion();
 for(const leadId of leadIds){
  let lead=null, existing=null;
  try{
   lead=await getLead(leadId);
   if(!lead)throw Error("Lead não encontrado.");
   existing=await prisma.captureApproval.findUnique({where:{leadId}});
   if(existing&&(existing.sessionId!==sessionId||!["approval_error","message_review"].includes(existing.status)))throw Error("Lead já possui registro na Captação ("+existing.status+").");
   if(blockedStages.has(lead.stage))throw new CaptureRejection("Etapa comercial já iniciada ou encerrada.");
   const workspace=await getLeadWorkspace(leadId);
   if(workspace.lastContactAt||Number(workspace.contactCount||0)>0)throw new CaptureRejection("Contato anterior registrado no CRM; revisar antes de classificar como primeiro contato.");
   if(/(?:não|nao) (?:tenho|temos|quero|queremos) interesse|sem interesse|pare de enviar|remova meu contato/i.test(String(lead.notes||"")))throw new CaptureRejection("Possível recusa registrada nas observações do lead.");
   const phone=candidatePhone(lead);
   if(!phone){
    const variant=promotion?.id||captureApproachForLead(lead,{blackFriday});
    const data={sessionId,chatId:"pending:"+leadId,status:"number_review",messageText:(promotion?buildPromotionMessage(lead,promotion):buildCaptureMessage(lead,variant)),approachVariant:"auto_"+variant,approvedAt:new Date(),errorReason:"Sem telefone válido. Corrija a ficha e reenfileire na aba Erro."};
    if(existing){const changed=await prisma.captureApproval.updateMany({where:{id:existing.id,status:existing.status},data});if(changed.count!==1)throw Error("Situação alterada; atualize a tela.");}else await prisma.captureApproval.create({data:{leadId,...data}});
    await syncCaptureStageSafely(leadId,"number_review");
    results.push({leadId,name:lead.name,status:"review",reason:"Sem telefone válido: corrija a ficha e reenfileire na aba Erro."});
    continue;
   }
   const chatId=phone+"@c.us";
   const duplicates=await prisma.captureApproval.count({where:{sessionId,chatId,leadId:{not:leadId}}});
   const recovery=await prisma.recoveryDecision.count({where:{sessionId,chatId}});
   const recoveryDispatch=await prisma.recoveryDispatch.count({where:{sessionId,chatId}});
   const links=await prisma.whatsAppLeadLink.findMany({where:{leadId},select:{chatId:true}});
   const otherRecovery=links.length?await prisma.recoveryDecision.count({where:{sessionId,chatId:{in:links.map(x=>x.chatId)}}}):0;
   if(duplicates||recovery||recoveryDispatch||otherRecovery)throw new CaptureRejection("Contato já registrado na Captação ou Recuperação.");
   const qualified=scoreCaptureLead(lead);
   if(!qualified.eligible)throw new CaptureRejection("Revisão necessária: "+qualified.warnings.join(" "));
   const variant=promotion?.id||captureApproachForLead(lead,{blackFriday});
   const message=(promotion?buildPromotionMessage(lead,promotion):buildCaptureMessage(lead,variant));
   if(message.length<20||message.length>2000)throw new CaptureRejection("Mensagem de abordagem inválida.");
   const data={sessionId,chatId,status:"approved",messageText:message,approachVariant:"auto_"+variant,approvedAt:new Date(),errorReason:""};
   if(existing){const changed=await prisma.captureApproval.updateMany({where:{id:existing.id,status:existing.status},data});if(changed.count!==1)throw Error("Situação alterada; atualize a tela.");}else await prisma.captureApproval.create({data:{leadId,...data}});
   await syncCaptureStageSafely(leadId,"approved");
   results.push({leadId,name:lead.name,status:"approved",reason:"Contato autorizado e mensagem contextual preparada."});
  }catch(error){
   const reason=String(error.message||error).slice(0,230);
   if(lead&&error instanceof CaptureRejection){
    try{
     const data={sessionId,chatId:"pending:"+leadId,status:"approval_error",errorReason:reason};
     if(existing){const changed=await prisma.captureApproval.updateMany({where:{id:existing.id,status:existing.status},data});if(changed.count!==1)throw Error("Situação alterada; atualize a tela.");}else await prisma.captureApproval.create({data:{leadId,...data}});
     await syncCaptureStageSafely(leadId,"approval_error");
    }catch(persistError){console.error("[captação] Erro não persistido:",leadId,persistError.message)}
   }
   results.push({leadId,status:"review",reason});
  }
 }
 return {approved:results.filter(x=>x.status==="approved").length,review:results.filter(x=>x.status==="review").length,results};
}

export async function repairInvalidCaptureNumber({sessionId,leadId}){
 if(!sessionId||typeof leadId!=="string")throw Error("Lead inválido.");
 const existing=await prisma.captureApproval.findUnique({where:{leadId}});
 if(!existing||existing.sessionId!==sessionId||!["invalid_number","number_review"].includes(existing.status))throw Error("Somente contatos com número pendente podem ser reenfileirados.");
 const lead=await getLead(leadId);
 if(!lead)throw Error("Lead não encontrado.");
 const workspace=await getLeadWorkspace(leadId);
 if(blockedStages.has(lead.stage)||workspace.lastContactAt||Number(workspace.contactCount||0)>0||/(?:não|nao) (?:tenho|temos|quero|queremos) interesse|sem interesse|pare de enviar|remova meu contato/i.test(String(lead.notes||"")))throw Error("Contato anterior, recusa ou etapa comercial ativa; revise antes de reenfileirar.");
 const phone=candidatePhone(lead);
 if(!phone)throw Error("Atualize um telefone brasileiro válido na ficha do CRM.");
 const chatId=phone+"@c.us";
 if(chatId===existing.chatId)throw Error("Altere o número no CRM antes de reenfileirar.");
 const links=await prisma.whatsAppLeadLink.findMany({where:{leadId},select:{chatId:true}});
 const chats=[chatId,...links.map(link=>link.chatId)];
 const [other,recovery,dispatch]=await Promise.all([
  prisma.captureApproval.count({where:{sessionId,chatId,leadId:{not:leadId}}}),
  prisma.recoveryDecision.count({where:{sessionId,chatId:{in:chats}}}),
  prisma.recoveryDispatch.count({where:{sessionId,chatId:{in:chats}}})
 ]);
 if(other||recovery||dispatch)throw Error("Novo número já consta na Captação ou Recuperação.");
 const qualified=scoreCaptureLead(lead);
 if(!qualified.eligible)throw Error("Revisão necessária: "+qualified.warnings.join(" "));
 const promotion=getActivePromotion();
 const variant=promotion?.id||captureApproachForLead(lead,{blackFriday:captureCampaignActive()});
 const changed=await prisma.captureApproval.updateMany({where:{id:existing.id,status:existing.status,chatId:existing.chatId},data:{chatId,status:"approved",approvedAt:new Date(),errorReason:"",approachVariant:"auto_"+variant,messageText:(promotion?buildPromotionMessage(lead,promotion):buildCaptureMessage(lead,variant))}});
 if(changed.count!==1)throw Error("Situação alterada; atualize a tela.");
 await syncCaptureStageSafely(leadId,"approved");
 return {leadId,status:"approved",chatId};
}
