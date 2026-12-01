// LeadFlow operates one commercial WhatsApp account at a time. Session IDs are
// transport identifiers; explicit migration preserves the commercial records.
export const SESSION_MODELS=Object.freeze([
 ["whatsAppLeadLink","WhatsAppLeadLink",["chatId"]],
 ["recoveryDecision","RecoveryDecision",["chatId"]],
 ["recoveryDispatch","RecoveryDispatch",["chatId"]],
 ["recoveryFollowupSnapshot","RecoveryFollowupSnapshot",["chatId"]],
 ["recoveryAiReview","RecoveryAiReview",["chatId"]],
 ["recoveryPreview","RecoveryPreview",["chatId"]],
 ["recoveryCommercial","RecoveryCommercial",["chatId"]],
 ["recoveryOutcome","RecoveryOutcome",["chatId"]],
 ["captureApproval","CaptureApproval",["chatId"]],
 ["outreachObservation","OutreachObservation",["channel","chatId"]],
 ["commercialOutcome","CommercialOutcome",["channel","chatId"]],
 ["recoverySecondAttempt","RecoverySecondAttempt",["chatId"]],
 ["captureFollowup","CaptureFollowup",["chatId"]]
]);
const IN_FLIGHT=["captureApproval","captureFollowup","recoveryDispatch","recoverySecondAttempt"];
export async function inspectSessions(db,active){
 const totals=new Map();
 for(const [model] of SESSION_MODELS){
  const rows=await db[model].groupBy({by:["sessionId"],_count:{_all:true}});
  for(const row of rows){
   const current=totals.get(row.sessionId)||{sessionId:row.sessionId,total:0,approved:0,models:{}};
   current.total+=row._count._all;current.models[model]=row._count._all;totals.set(row.sessionId,current);
  }
 }
 for(const row of totals.values())row.approved=await db.captureApproval.count({where:{sessionId:row.sessionId,status:"approved"}});
 return {active,previous:[...totals.values()].filter(row=>row.sessionId!==active),current:totals.get(active)||null};
}
export async function hasOtherSessionData(db,active){
 if(!active)return false;
 for(const [model] of SESSION_MODELS){
  if(await db[model].findFirst({where:{sessionId:{not:active}},select:{id:true}}))return true;
 }
 return false;
}
export async function migrateSession(db,{from,to,confirmed}){
 if(!from||!to||from===to||confirmed!==true)throw Error("Informe sessões distintas e confirme que pertencem ao mesmo número.");
 return db.$transaction(async tx=>{
  const source=await inspectSessions(tx,to);
  if(!source.previous.some(row=>row.sessionId===from))throw Error("Nenhum registro encontrado na sessão de origem.");
  for(const model of IN_FLIGHT){
   if(await tx[model].count({where:{sessionId:{in:[from,to]},status:"sending"}}))throw Error("Há envio em andamento ou interrompido. Confira o WhatsApp antes de migrar.");
  }
  const counts={};
  for(const [model,table,keys] of SESSION_MODELS){
   const rows=await tx[model].findMany({where:{sessionId:from},select:Object.fromEntries(keys.map(key=>[key,true]))});
   for(const row of rows){
    if(await tx[model].findFirst({where:{sessionId:to,...row},select:{id:true}}))throw Error("Conflito entre sessões em "+table+". Nenhum registro foi alterado; revisão manual necessária.");
   }
   if(rows.length){
    // Only fixed table names from SESSION_MODELS are interpolated. IDs are
    // bound parameters. SQL avoids Prisma @updatedAt changing historical dates.
    counts[model]=await tx.$executeRawUnsafe('UPDATE "'+table+'" SET "sessionId" = ? WHERE "sessionId" = ?',to,from);
   }
  }
  return counts;
 },{maxWait:10000,timeout:120000});
}
