import {captureApproachForLead,buildCaptureMessage} from "./approaches.js";
const blockedStages=new Set(["contatado","sem_resposta","com_resposta","proposta","proposta_rejeitada","negociacao","ganho","perdido","descartado","excluido"]);
export async function requeueCaptureFailures(db,{sessionId,expected,confirmed,kind="uncertain",getWorkspace,now=new Date()}){
 if(!sessionId||confirmed!==true||!Number.isInteger(expected)||expected<1||!["uncertain","invalid_number"].includes(kind)||typeof getWorkspace!=="function")throw Error("Informe a quantidade esperada e confirme a conferência de não envio no WhatsApp.");
 const statuses=kind==="uncertain"?["uncertain","sending"]:["invalid_number"];
 const rows=await db.captureApproval.findMany({where:{sessionId,status:{in:statuses},sentAt:null},orderBy:[{approvedAt:"asc"},{id:"asc"}]});
 if(rows.length!==expected)throw Error("Encontrados "+rows.length+" registros elegíveis; esperados "+expected+". Nenhuma alteração realizada.");
 const reviewed=[];
 for(const row of rows){
  const lead=await db.lead.findUnique({where:{id:row.leadId}});
  const workspace=lead?await getWorkspace(lead.id):null;
  if(!lead||blockedStages.has(lead.stage)||workspace?.lastContactAt||Number(workspace?.contactCount||0)>0||/(?:não|nao) (?:tenho|temos|quero|queremos) interesse|sem interesse|pare de enviar|remova meu contato/i.test(String(lead.notes||"")))throw Error("Lead "+row.leadId+" possui histórico comercial ou cadastro ausente; revise antes de liberar. Nenhuma alteração realizada.");
  if(!/^55\d{10,11}@c\.us$/.test(row.chatId)||!row.approvedAt)throw Error("Lead "+row.leadId+" sem destinatário ou aprovação válida.");
  const links=await db.whatsAppLeadLink.findMany({where:{leadId:row.leadId},select:{chatId:true}});
  const chats=[...new Set([row.chatId,...links.map(link=>link.chatId)])];
  const [capture,recovery,dispatch,replies,followup]=await Promise.all([
   db.captureApproval.count({where:{sessionId,leadId:{not:row.leadId},chatId:{in:chats}}}),
   db.recoveryDecision.count({where:{sessionId,chatId:{in:chats}}}),
   db.recoveryDispatch.count({where:{sessionId,chatId:{in:chats}}}),
   db.outreachObservation.count({where:{sessionId,chatId:{in:chats},status:"replied"}}),
   db.captureFollowup.count({where:{sessionId,leadId:row.leadId}})
  ]);
  if(capture||recovery||dispatch||replies||followup)throw Error("Lead "+row.leadId+" possui conflito de histórico; revise antes de liberar. Nenhuma alteração realizada.");
  // Never reuse an expired promotional offer. Use the ordinary template.
  const promotional=["black_friday","auto_black_friday"].includes(row.approachVariant);
  const variant=promotional?captureApproachForLead(lead,{blackFriday:false}):null;
  const messageText=variant?buildCaptureMessage(lead,variant):row.messageText;
  if(!messageText?.trim())throw Error("Lead "+row.leadId+" sem mensagem válida.");
  reviewed.push({row,variant,messageText});
 }
 return db.$transaction(async tx=>{
  const count=await tx.captureApproval.count({where:{sessionId,status:{in:statuses},sentAt:null}});
  if(count!==expected)throw Error("A fila foi alterada durante a revisão.");
  const audit=[];
  for(const [index,{row,variant,messageText}] of reviewed.entries()){
   const approvedAt=new Date(now.getTime()+index);
   const updated=await tx.captureApproval.updateMany({where:{id:row.id,sessionId,status:row.status,updatedAt:row.updatedAt,sentAt:null},data:{status:"approved",approvedAt,errorReason:"",messageText,...(variant?{approachVariant:"auto_"+variant}:{})}});
   if(updated.count!==1)throw Error("Registro alterado durante a revisão; operação cancelada.");
   await tx.lead.updateMany({where:{id:row.leadId,stage:{in:["novo","erro"]}},data:{stage:"novo"}});
   audit.push({id:row.id,leadId:row.leadId,previousStatus:row.status,previousUpdatedAt:row.updatedAt,previousApprovedAt:row.approvedAt,previousErrorReason:row.errorReason,approvedAt});
  }
  return {requeued:audit.length,audit};
 });
}
