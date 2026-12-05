import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "node:net";
import nextEnv from "@next/env";
import { PrismaClient } from "@prisma/client";
import { commercialAccountId } from "../src/services/whatsapp/accountIdentity.js";
import { inspectSessions,migrateSessions } from "../src/services/whatsapp/sessionContinuity.js";
import { requeueCaptureFailures } from "../src/services/capture/requeueFailures.js";
import { setCaptureRunning } from "../src/services/capture/dispatchControl.js";
import { setRecoveryRunning } from "../src/services/recovery/dispatchControl.js";
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..");
process.chdir(root);
nextEnv.loadEnvConfig(root,true);
const db=new PrismaClient(), target=commercialAccountId();
const args=process.argv.slice(2);
const apply=args.includes("--migrate"), same=args.includes("--same-number"), all=args.includes("--all");
const requeue=args.includes("--requeue-uncertain")||args.includes("--requeue-invalid");
const sources=args.flatMap((arg,index)=>arg==="--from"&&args[index+1]?[args[index+1]]:[]);
const lock=path.join(root,".recovery-worker.lock");
let fd=null;
async function portIsFree(){
 const port=Number(process.env.LEADFLOW_DEV_PORT||3000);
 return new Promise(resolve=>{const server=createServer();server.once("error",()=>resolve(false));server.listen({host:"127.0.0.1",port,exclusive:true},()=>server.close(()=>resolve(true)))});
}
function lockWorker(){
 try{fd=fs.openSync(lock,"wx")}
 catch(error){
  if(error.code!=="EEXIST")throw error;
  const pid=Number(fs.readFileSync(lock,"utf8").trim());
  let active=false;
  if(Number.isInteger(pid)&&pid>0){try{process.kill(pid,0);active=true}catch(e){if(e.code!=="ESRCH")active=true}}
  if(active)throw Error("Worker ativo. Encerre o LeadFlow antes de migrar.");
  fs.unlinkSync(lock);fd=fs.openSync(lock,"wx");
 }
 fs.writeSync(fd,String(process.pid));
}
try{
 const inventory=await inspectSessions(db,target);
 console.log("Conta comercial permanente:",target);
 console.table(inventory.previous.map(row=>({sessao:row.sessionId,registros:row.total,aprovados:row.approved})));
 console.log("Aprovados já na conta:",inventory.current?.approved||0);
 if(requeue){
  if(apply||args.includes("--requeue-uncertain")&&args.includes("--requeue-invalid"))throw Error("Selecione uma única operação.");
  if(inventory.previous.length)throw Error("Migre as sessões antigas antes de recuperar os erros.");
  if(!await portIsFree())throw Error("Servidor LeadFlow ativo. Encerre todos os terminais.");
  lockWorker();
  setCaptureRunning(false);setRecoveryRunning(false);
  const kind=args.includes("--requeue-invalid")?"invalid_number":"uncertain";
  const expected=Number(args[args.indexOf("--expected")+1]);
  if(!args.includes("--expected")||!args.includes("--confirmed-not-sent"))throw Error("Informe --expected QUANTIDADE e --confirmed-not-sent após conferir o WhatsApp.");
  const {getLeadWorkspace}=await import("../src/services/workspaces/leadWorkspaceStore.js");
  const {getLead}=await import("../src/repositories/leadRepository.js");
  const {syncCaptureStageSafely}=await import("../src/services/capture/crmSync.js");
  const result=await requeueCaptureFailures(db,{sessionId:target,expected,confirmed:true,kind,getWorkspace:getLeadWorkspace,lookupLead:getLead,syncStage:syncCaptureStageSafely,allowPartial:args.includes("--allow-partial"),preview:args.includes("--preview")});
  console.log("Elegíveis:",result.eligible,"| Bloqueados:",result.blocked.length);
  if(result.blocked.length)console.table(result.blocked);
  console.table(result.audit);
  console.log("Retornaram à fila:",result.requeued);
  if(result.blocked.length&&!args.includes("--allow-partial")&&!args.includes("--preview")){console.log("Lote preservado. Use --allow-partial para recuperar somente os elegíveis.");process.exitCode=1;}
  console.log("Agentes permanecem pausados. Nenhuma mensagem foi enviada.");
 }else if(!apply){
  const [uncertain,invalid]=await Promise.all([
   db.captureApproval.count({where:{sessionId:target,status:{in:["sending","uncertain"]},sentAt:null}}),
   db.captureApproval.count({where:{sessionId:target,status:"invalid_number",sentAt:null}})
  ]);
  console.log("Primeiros contatos incertos:",uncertain,"| Números marcados inválidos:",invalid);
  console.log("Somente diagnóstico. Para migrar todas as sessões listadas, exclusivamente se forem do mesmo número: npm run whatsapp:account -- --migrate --all --same-number");
  console.log("Para selecionar uma sessão: npm run whatsapp:account -- --migrate --from ID --same-number");
 }else{
  if(!same||(!all&&!sources.length)||(all&&sources.length))throw Error("Confirme o mesmo número e escolha --all ou --from ID.");
  if(!await portIsFree())throw Error("Servidor LeadFlow ativo. Encerre todos os terminais do LeadFlow.");
  lockWorker();
  setCaptureRunning(false);setRecoveryRunning(false);
  const selected=all?inventory.previous.map(row=>row.sessionId):sources;
  if(!selected.length)console.log("Nenhuma sessão antiga para migrar.");
  else console.log("Migração concluída:",JSON.stringify(await migrateSessions(db,{from:selected,to:target,confirmed:true})));
  const final=await inspectSessions(db,target);
  console.log("Aprovados recuperados na conta:",final.current?.approved||0);
  console.log("Sessões antigas restantes:",final.previous.length);
  console.log("Agentes pausados. Revise a fila e resultados incertos antes de religá-los.");
 }
}catch(error){console.error("[conta WhatsApp]",error.message);process.exitCode=1}
finally{await db.$disconnect();if(fd!==null){try{fs.closeSync(fd);fs.unlinkSync(lock)}catch{}}}
