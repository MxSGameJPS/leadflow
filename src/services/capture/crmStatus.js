export const CAPTURE_ERROR_REASONS = Object.freeze({
 number_review:"Telefone ausente ou inválido. Corrija a ficha.",
 invalid_number:"Destinatário inválido confirmado pelo OpenWA.",
 approval_error:"A captação não autorizou o lead. Revise o cadastro.",
 message_review:"Mensagem ou histórico precisa de revisão.",
 uncertain:"Envio incerto. Confira o WhatsApp antes de qualquer nova tentativa.",
 rejected:"Autorização rejeitada ou tentativa encerrada após revisão."
});
export function isCaptureError(status){return Object.hasOwn(CAPTURE_ERROR_REASONS,status)}
export function captureErrorReason(record){return record?.errorReason||CAPTURE_ERROR_REASONS[record?.status]||""}
export function captureStage(stage,status){
 if(stage!=="novo"&&stage!=="erro")return stage;
 if(status==="sent")return "contatado";
 if(isCaptureError(status))return "erro";
 if(status==="approved"||status==="sending")return "novo";
 return stage;
}
export function isSentToday(value,now=new Date()){
 if(!value)return false;
 const date=new Date(value);
 return Number.isFinite(date.getTime())&&date.getFullYear()===now.getFullYear()&&date.getMonth()===now.getMonth()&&date.getDate()===now.getDate();
}
export function latestTodaySend(first,followup,now=new Date()){
 const dates=[first,followup].filter(value=>isSentToday(value,now));
 return dates.length?dates.map(value=>new Date(value)).sort((a,b)=>b-a)[0]:null;
}
export function applyCaptureRecord(lead,record){
 if(!record)return lead;
 const stage=captureStage(lead.stage,record.status);
 const dates=[lead.lastContactAt,record.status==="sent"?record.sentAt:null,record.todaySentAt].filter(value=>value&&Number.isFinite(new Date(value).getTime()));
 const lastContactAt=dates.length?dates.sort((a,b)=>new Date(b)-new Date(a))[0]:"";
 const probability=stage==="erro"?0:stage==="contatado"?15:5;
 return {...lead,stage,lastContactAt,contactCount:Math.max(Number(lead.contactCount||0),record.status==="sent"?1:0),...(stage!==lead.stage?{stageProbability:probability,weightedValue:Math.round(Number(lead.proposalValue||0)*probability/100)}:{})};
}
