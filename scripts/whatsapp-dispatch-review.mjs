import nextEnv from "@next/env";
import fs from "node:fs";
nextEnv.loadEnvConfig(process.cwd(),true);
const {getDispatchHealth,acknowledgeDispatchReview}=await import("../src/services/whatsapp/dispatchSafety.js");
const {captureRunning}=await import("../src/services/capture/dispatchControl.js");
const {recoveryRunning}=await import("../src/services/recovery/dispatchControl.js");
const {prisma}=await import("../src/lib/prisma.js");
try{
 const args=process.argv.slice(2);
 if(args.length===0){
  const state=getDispatchHealth();
  console.log(JSON.stringify({manualReview:state.manualReview,technicalHold:state.technicalHold,coolingDown:state.coolingDown,nextAt:state.nextAt?new Date(state.nextAt).toISOString():null},null,2));
 }else{
  if(args.length!==1||args[0]!=="--confirm-tested")throw Error("Use sem argumentos para consultar ou --confirm-tested após um envio de teste autorizado confirmado.");
  if(captureRunning()||recoveryRunning())throw Error("Pause ambos os agentes antes de liberar a revisão.");
  if(fs.existsSync(".recovery-worker.lock"))throw Error("Encerre o LeadFlow e confirme que o worker não está em execução antes de liberar a revisão.");
  const {getOpenWAStatus}=await import("../src/services/whatsapp/openwaClient.js");
  const state=await getOpenWAStatus();
  if(state.status!=="ready"||!state.connected)throw Error("Sessão não está pronta.");
  console.log(acknowledgeDispatchReview({confirmed:true})?"Revisão liberada. Cota, intervalo, bloqueios de conta e tentativas incertas preservados.":"Nenhuma revisão LID pendente.");
 }
}catch(error){console.error("[Revisão de despacho]",error.message);process.exitCode=1}
finally{await prisma.$disconnect();}
