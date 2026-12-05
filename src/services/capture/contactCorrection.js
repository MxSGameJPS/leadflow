// Editing a CRM contact is distinct from authorizing a new dispatch.
export const NUMBER_ERROR_STATUSES=["invalid_number","number_review"];
export function normalizeCapturePhone(value){
 if(typeof value!=="string"||!/^[\d\s()+.-]+$/.test(value.trim()))return null;
 let digits=value.replace(/\D/g,"");
 if(digits.startsWith("0")&&[11,12].includes(digits.length))digits=digits.slice(1);
 if([10,11].includes(digits.length))digits="55"+digits;
 return /^55\d{10,11}$/.test(digits)?digits:null;
}
export function canEditCapturePhone(status){
 // A prior uncertain or confirmed attempt does not lock CRM contact details.
 // Do not change the recipient of an active authorization or in-flight send.
 return !["approved","sending"].includes(status);
}
export function canRequeueAfterPhoneEdit(status){
 return isNumberError(status)||status==="uncertain";
}
export function needsPreviousSendConfirmation(approval,value){
 return approval?.status==="uncertain"&&normalizeCapturePhone(value)!==null&&normalizeCapturePhone(value)+"@c.us"!==approval.chatId;
}
export function isNumberError(status){return NUMBER_ERROR_STATUSES.includes(status)}
export async function saveCapturePhone({leadId,whatsapp,approval,updateLead,requeue,confirmedNotSent=false}){
 if(!canEditCapturePhone(approval?.status))throw Error("O destinatário está autorizado ou em envio. Revise a autorização antes de editar.");
 const phone=normalizeCapturePhone(whatsapp);
 if(!phone)throw Error("Informe um número brasileiro com DDD, com ou sem +55.");
 const saved=await updateLead(leadId,{whatsapp:phone});
 const result={whatsapp:saved.whatsapp,approval,requeued:false,notice:"WhatsApp atualizado na ficha. Nenhuma mensagem foi enviada."};
 if(!canRequeueAfterPhoneEdit(approval?.status)||approval?.sentAt)return result;
 if(phone+"@c.us"===approval.chatId)return {...result,notice:"WhatsApp salvo. O número continua igual ao destinatário da tentativa anterior; não foi reenfileirado."};
 if(approval.status==="uncertain"&&!confirmedNotSent)return {...result,notice:"WhatsApp salvo. Confira se a tentativa anterior não foi enviada antes de retornar à fila."};
 if(typeof requeue!=="function")return result;
 try{
  const next=await requeue({approval,phone,confirmedNotSent});
  return {...result,approval:next,requeued:true,notice:"WhatsApp atualizado. Lead retornou automaticamente aos Aprovados; o envio seguirá a fila."};
 }catch(error){
  return {...result,notice:"WhatsApp salvo, mas o lead não voltou à fila: "+String(error.message||error).slice(0,300)};
 }
}
