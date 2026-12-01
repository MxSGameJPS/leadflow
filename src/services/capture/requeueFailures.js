import {captureApproachForLead,buildCaptureMessage} from "./approaches.js";
const blockedStages=new Set(["contatado","sem_resposta","com_resposta","proposta","proposta_rejeitada","negociacao","ganho","perdido","descartado","excluido"]);
export async function requeueCaptureFailures(db,{sessionId,expected,confirmed,kind="uncertain",getWorkspace,lookupLead=id=>db.lead.findUnique({where:{id}}),syncStage=null,allowPartial=false,preview=false,now=new Date()}){
 if(!sessionId||confirmed!==true||!Number.isInteger(expected)||expected<1||!["uncertain","invalid_number"].includes(kind)||typeof getWorkspace!=="function")throw Error("Informe a quantidade esperada e confirme a conferência de não envio no WhatsApp.");
 const statuses=kind==="uncertain"?["uncertain","sending"]:["invalid_number"];
 const rows=await db.captureApproval.findMany({where:{sessionId,status:{in:statuses},sentAt:null},orderBy:[{approvedAt:"asc"},{id:"asc"}]});
 if(rows.length!==expected)throw Error("Encontrados "+rows.length+" registros elegíveis; esperados "+expected+". Nenhuma alteração realizada.");
 const reviewed=[],blocked=[];
 function reject(row,reason,lead){blocked.push({leadId:row.leadId,name:lead?.name||"",status:row.status,reason});}
 for(const row of rows){
  const lead=await lookupLead(row.leadId);
  const workspace=lead?await getWorkspace(lead.id):null;
  if(!lead){reject(row,"Cadastro ausente no repositório de leads.",lead);continue;}
  if(blockedStages.has(lead.stage)){reject(row,"Etapa comercial: "+lead.stage,lead);continue;}
  if(workspace?.lastContactAt||Number(workspace?.contactCount||0)>0){reject(row,"CRM registra contato anterior (data: "+(workspace?.lastContactAt||"não informada")+", total: "+Number(workspace?.contactCount||0)+").",lead);continue;}
  if(/(?:não|nao) (?:tenho|temos|quero|queremos) interesse|sem interesse|pare de enviar|remova meu contato/i.test(String(lead.notes||""))){reject(row,"Possível recusa registrada nas observações.",lead);continue;}
  if(!/^55\d{10,11}@c\.us$/.test(row.chatId)||!row.approvedAt){reject(row,"Destinatário ou aprovação inválida.",lead);continue;}
  const links=await db.whatsAppLeadLink.findMany({where:{leadId:row.leadId},select:{chatId:true}});
  const chats=[...new Set([row.chatId,...links.map(link=>link.chatId)])];
  const [capture,recovery,dispatch,replies,followup]=await Promise.all([
   db.captureApproval.count({where:{sessionId,leadId:{not:row.leadId},chatId:{in:chats}}}),
   db.recoveryDecision.count({where:{sessionId,chatId:{in:chats}}}),
   db.recoveryDispatch.count({where:{sessionId,chatId:{in:chats}}}),
   db.outreachObservation.count({where:{sessionId,chatId:{in:chats},status:"replied"}}),
   db.captureFollowup.count({where:{sessionId,leadId:row.leadId}})
  ]);
  if(capture||recovery||dispatch||replies||followup){reject(row,["Outro lead na captação: "+capture,"Recuperação: "+recovery,"Despachos: "+dispatch,"Respostas: "+replies,"Acompanhamentos: "+followup].join("; "),lead);continue;}
  // Never reuse an expired promotional offer. Use the ordinary template.
  const promotional=["black_friday","auto_black_friday"].includes(row.approachVariant);
  const variant=promotional?captureApproachForLead(lead,{blackFriday:false}):null;
  const messageText=variant?buildCaptureMessage(lead,variant):row.messageText;
  if(!messageText?.trim()){reject(row,"Mensagem vazia.",lead);continue;}
  reviewed.push({row,variant,messageText});
 }
 if(preview||(!allowPartial&&blocked.length))return {requeued:0,eligible:reviewed.length,blocked,audit:[],preview};
 const result=await db.$transaction(async tx=>{
  const count=await tx.captureApproval.count({where:{sessionId,status:{in:statuses},sentAt:null}});
  if(count!==expected)throw Error("A fila foi alterada durante a revisão.");
  const audit=[];
  for(const [index,{row,variant,messageText}] of reviewed.entries()){
   const approvedAt=new Date(now.getTime()+index);
   const updated=await tx.captureApproval.updateMany({where:{id:row.id,sessionId,status:row.status,updatedAt:row.updatedAt,sentAt:null},data:{status:"approved",approvedAt,errorReason:"",messageText,...(variant?{approachVariant:"auto_"+variant}:{})}});
   if(updated.count!==1)throw Error("Registro alterado durante a revisão; operação cancelada.");
   if(!syncStage)await tx.lead.updateMany({where:{id:row.leadId,stage:{in:["novo","erro"]}},data:{stage:"novo"}});
   audit.push({id:row.id,leadId:row.leadId,previousStatus:row.status,previousUpdatedAt:row.updatedAt,previousApprovedAt:row.approvedAt,previousErrorReason:row.errorReason,approvedAt});
  }
  return {requeued:audit.length,eligible:reviewed.length,blocked,audit};
 },{timeout:30000});
 if(syncStage)for(const row of result.audit)await syncStage(row.leadId,"approved");
 return result;
}
