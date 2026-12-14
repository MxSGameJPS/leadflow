import { spawn } from "node:child_process";
import { createServer } from "node:net";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import nextEnv from "@next/env";
import { readBridgeConfig } from "./lib/webhook-bridge-config.mjs";
import { sqliteRuntimeUrl,prepareSqliteRuntime } from "./lib/sqlite-runtime.mjs";

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..");
const nextBin=path.join(root,"node_modules","next","dist","bin","next");
process.chdir(root);
nextEnv.loadEnvConfig(root,true);
process.env.LEADFLOW_RUN_STARTED_AT=String(Date.now());
const port=Number(process.env.LEADFLOW_DEV_PORT||3000);
if(!Number.isInteger(port)||port<1||port>65535)throw Error("LEADFLOW_DEV_PORT deve ser uma porta TCP válida.");
if(!fs.existsSync(nextBin))throw Error("Next.js não encontrado. Execute npm install antes de iniciar o LeadFlow.");
const bridgeConfig=readBridgeConfig(process.env,{optional:true});

// Never let Next silently fall back to :3001, which can display stale app versions.
async function portAvailable(port,host){
 return await new Promise(resolve=>{
  const probe=createServer();
  probe.once("error",()=>resolve(false));
  probe.listen({port,host,exclusive:true},()=>probe.close(()=>resolve(true)));
 });
}
if(!await portAvailable(port,"127.0.0.1")){
 console.error("[LeadFlow] Porta "+port+" ocupada. Feche o terminal antigo. Não será utilizada outra porta.");
 process.exit(1);
}
if(bridgeConfig&&!await portAvailable(bridgeConfig.port,bridgeConfig.bind)){
 console.error("[LeadFlow] Ponte de webhooks indisponível na porta "+bridgeConfig.port+". Feche a ponte manual antiga e confira o endereço configurado. Nenhum agente será iniciado.");
 process.exit(1);
}
// Open the database before accepting webhooks or starting dispatch.
let startupDb;
try{
 process.env.DATABASE_URL=sqliteRuntimeUrl(process.env.DATABASE_URL);
 const {PrismaClient}=await import("@prisma/client");
 startupDb=new PrismaClient();
 const state=await prepareSqliteRuntime(startupDb);
 console.log("[SQLite] Modo "+state.journalMode.toUpperCase()+"; espera por bloqueio: "+state.busyTimeoutMs+" ms.");
}catch(error){
 console.error("[SQLite] Inicialização não concluída ("+(error.code||error.name)+"). Feche outros processos do LeadFlow/Prisma Studio e verifique o banco. Nenhum agente iniciado.");
 process.exitCode=1;
}finally{await startupDb?.$disconnect();}
if(process.exitCode===1)process.exit(1);
let server=null,bridge=null,worker=null,stopping=false,bridgeTimer=null;
function stop(code=0){
 if(stopping)return;
 stopping=true;process.exitCode=code;
 clearTimeout(bridgeTimer);
 for(const child of [worker,bridge,server])if(child&&child.exitCode===null&&child.signalCode===null&&!child.killed)child.kill("SIGTERM");
}
process.on("SIGINT",()=>stop());
process.on("SIGTERM",()=>stop());
function startWorker(){
 if(stopping||worker)return;
 worker=spawn(process.execPath,[path.join(root,"scripts","recovery-worker.mjs")],{cwd:root,stdio:"inherit",env:process.env});
 worker.on("error",e=>console.error("[expediente] Não foi possível iniciar:",e.message));
 worker.on("exit",code=>{if(!stopping&&code!==0)console.error("[expediente] Monitor parou; servidor web segue ativo, mas sem vigia de expediente.");});
}
function startServer(){
 if(stopping||server)return;
 server=spawn(process.execPath,[nextBin,"dev","--hostname","127.0.0.1","--port",String(port)],{cwd:root,stdio:"inherit",env:process.env});
 server.on("error",err=>{console.error("[LeadFlow] Falha ao iniciar Next:",err.message);stop(1);});
 server.on("exit",(code,signal)=>{
  if(!stopping){console.error("[LeadFlow] Next.js parou; encerrando os serviços auxiliares.");stop(code|| (signal?1:0));}
 });
 console.log("[LeadFlow] Servidor fixado em http://127.0.0.1:"+port+"; portas alternativas desabilitadas.");
 startWorker();
}
if(bridgeConfig){
 // Start the signed bridge before enabling the worker. A configured bridge
 // that cannot bind is a startup failure, never a silent degraded mode.
 bridge=spawn(process.execPath,[path.join(root,"scripts","whatsapp-webhook-bridge.mjs")],{cwd:root,stdio:["inherit","inherit","inherit","ipc"],env:process.env});
 bridgeTimer=setTimeout(()=>{console.error("[LeadFlow] Ponte não confirmou inicialização; encerrando.");stop(1);},10000);
 bridge.on("message",message=>{
  if(stopping||message?.type!=="webhook-bridge-ready")return;
  clearTimeout(bridgeTimer);
  console.log("[LeadFlow] Ponte de webhooks integrada à inicialização.");
  startServer();
 });
 bridge.on("error",err=>{if(!stopping){console.error("[LeadFlow] Falha ao iniciar ponte:",err.message);stop(1);}});
 bridge.on("exit",()=>{if(!stopping){console.error("[LeadFlow] Ponte de webhooks parou; encerrando servidor e agentes para evitar operação sem recepção de eventos.");stop(1);}});
}else{
 console.log("[LeadFlow] Ponte opcional não configurada; iniciando sem ponte local.");
 startServer();
}
