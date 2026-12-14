import nextEnv from "@next/env";
import path from "node:path";
import {fileURLToPath} from "node:url";
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..");
process.chdir(root);
nextEnv.loadEnvConfig(root,true);
const {getOpenWAStatus}=await import("../src/services/whatsapp/openwaClient.js");
const base=process.env.OPENWA_URL?.trim().replace(/\/+$/,"");
let health={reachable:false};
if(base){
 try{
  const res=await fetch(base+"/api/health",{signal:AbortSignal.timeout(10000),redirect:"manual",cache:"no-store"});
  health={reachable:true,httpStatus:res.status,ok:res.ok};
 }catch(e){health={reachable:false,code:e.cause?.code||e.code||e.name}}
}
const result=await getOpenWAStatus();
console.log(JSON.stringify({health,session:{configured:result.configured,connected:result.connected,status:result.status||null,httpStatus:result.httpStatus||null,code:result.code||null,message:result.message||null}},null,2));
if(!result.connected)process.exitCode=1;

if(process.argv.includes("--history")&&result.connected){
 const {PrismaClient}=await import("@prisma/client");
 const {commercialAccountId}=await import("../src/services/whatsapp/accountIdentity.js");
 const {readHistory}=await import("../src/services/whatsapp/historyClient.js");
 const db=new PrismaClient();
 try{
  const where={sessionId:commercialAccountId(),status:"sent",sentAt:{not:null}};
  const select={leadId:true,chatId:true,sentAt:true};
  const [recent,old]=await Promise.all([
   db.captureApproval.findMany({where,select,orderBy:{sentAt:"desc"},take:2}),
   db.captureApproval.findMany({where,select,orderBy:{sentAt:"asc"},take:2})
  ]);
  const samples=[...new Map([...recent,...old].map(row=>[row.chatId,row])).values()];
  console.log("Histórico: amostra de "+samples.length+" conversas comerciais com envio confirmado; nenhuma mensagem será exibida ou enviada.");
  for(const [i,row] of samples.entries()){
   const output={sample:i+1,ageDays:Math.floor((Date.now()-row.sentAt.getTime())/86400000)};
   for(const source of ["live","archive"]){
    try{const rows=await readHistory(row.chatId,{source,limit:100});output[source]={ok:true,count:rows.length};if(source==="live")output[source].firstSendFound=rows.some(m=>m.fromMe===true&&Math.abs(m.at.getTime()-row.sentAt.getTime())<=120000);}
    catch(error){output[source]={ok:false,httpStatus:error.httpStatus??null,code:error.code||"HISTORY_ERROR",message:error.message};}
   }
   console.log(JSON.stringify(output,null,2));
  }
 }finally{await db.$disconnect()}
}
