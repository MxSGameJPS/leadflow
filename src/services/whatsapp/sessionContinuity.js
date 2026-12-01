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
export async function migrateSessions(db,{from,to,confirmed}){
 const sources=[...new Set(Array.isArray(from)?from:[from])];
 if(!to||!sources.length||sources.some(id=>typeof id!=="string"||!id||id===to)||confirmed!==true)throw Error("Informe sessões distintas e confirme que pertencem ao mesmo número.");
 return db.$transaction(async tx=>{
  const inventory=await inspectSessions(tx,to);
  if(sources.some(id=>!inventory.previous.some(row=>row.sessionId===id)))throw Error("Sessão de origem não encontrada. Consulte o inventário novamente.");
  const counts={},uncertain={};
  // Preflight all sources before changing anything. Preserve every record
  // rather than guessing which conflicting commercial history is correct.
  for(const [model,table,keys] of SESSION_MODELS){
   const rows=await tx[model].findMany({where:{sessionId:{in:[to,...sources]}},select:{sessionId:true,...Object.fromEntries(keys.map(key=>[key,true]))}});
   const seen=new Map();
   for(const row of rows){
    const key=JSON.stringify(keys.map(k=>row[k]));
    if(seen.has(key)&&seen.get(key)!==row.sessionId)throw Error("Conflito entre sessões em "+table+". Nenhum registro foi alterado; revisão manual necessária.");
    seen.set(key,row.sessionId);
   }
  }
  // The CLI requires the worker to be stopped. An interrupted "sending"
  // is uncertain, never eligible for automatic retry.
  for(const model of IN_FLIGHT){
   const table=SESSION_MODELS.find(row=>row[0]===model)[1];
   let total=0;
   for(const id of [to,...sources]){
    total+=await tx.$executeRawUnsafe('UPDATE "'+table+'" SET "status" = ? WHERE "sessionId" = ? AND "status" = ?', "uncertain",id,"sending");
   }
   if(total)uncertain[model]=total;
  }
  for(const [model,table] of SESSION_MODELS){
   let total=0;
   for(const id of sources)total+=await tx.$executeRawUnsafe('UPDATE "'+table+'" SET "sessionId" = ? WHERE "sessionId" = ?',to,id);
   if(total)counts[model]=total;
  }
  return {counts,uncertain};
 },{maxWait:10000,timeout:120000});
}
export async function migrateSession(db,options){return migrateSessions(db,options)}
