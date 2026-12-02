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
 return !["approved","sending","sent","uncertain"].includes(status);
}
export function isNumberError(status){return NUMBER_ERROR_STATUSES.includes(status)}
export async function saveCapturePhone({leadId,whatsapp,approval,updateLead}){
 if(!canEditCapturePhone(approval?.status))throw Error("O destinatário está autorizado, em envio ou possui histórico de envio. Revise a autorização antes de editar.");
 const phone=normalizeCapturePhone(whatsapp);
 if(!phone)throw Error("Informe um número brasileiro com DDD, com ou sem +55.");
 const saved=await updateLead(leadId,{whatsapp:phone});
 return {whatsapp:saved.whatsapp,approval,notice:isNumberError(approval?.status)?"WhatsApp salvo. Revise e autorize o retorno à fila na aba Captação ou Erro.":"WhatsApp atualizado na ficha. Nenhuma mensagem foi enviada."};
}
