// Optional narrow bridge for Docker/private networks. Never exposes CRM routes.
import http from "node:http";
import path from "node:path";
import {fileURLToPath} from "node:url";
import nextEnv from "@next/env";
import {verifyWebhook} from "../src/services/whatsapp/webhookSecurity.js";
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..");process.chdir(root);nextEnv.loadEnvConfig(root,true);
const bind=process.env.LEADFLOW_WEBHOOK_BIND,port=Number(process.env.LEADFLOW_WEBHOOK_PORT||3010),target=Number(process.env.LEADFLOW_DEV_PORT||3000),secret=process.env.OPENWA_WEBHOOK_SECRET;
if(!bind||!secret||secret.length<32||!Number.isInteger(port)||port<1||port>65535||port===target)throw Error("Configure LEADFLOW_WEBHOOK_BIND, LEADFLOW_WEBHOOK_PORT e OPENWA_WEBHOOK_SECRET. Use apenas interface privada e firewall.");
const MAX=1024*1024;
const server=http.createServer(async(req,res)=>{
 if(req.method!=="POST"||req.url!=="/api/whatsapp/webhook"){res.writeHead(404);res.end();return}
 const chunks=[];let size=0;
 try{
  for await(const chunk of req){size+=chunk.length;if(size>MAX){res.writeHead(413);res.end();return}chunks.push(chunk)}
  const raw=Buffer.concat(chunks);
  if(!verifyWebhook(raw,req.headers["x-openwa-signature"],secret)){res.writeHead(401);res.end();return}
  const forwarded={ "content-type":"application/json" };
  for(const key of ["x-openwa-signature","x-openwa-event","x-openwa-idempotency-key","x-openwa-delivery-id"])if(typeof req.headers[key]==="string")forwarded[key]=req.headers[key];
  const result=await fetch("http://127.0.0.1:"+target+"/api/whatsapp/webhook",{method:"POST",body:raw,headers:forwarded,signal:AbortSignal.timeout(12000),redirect:"error"});
  res.writeHead(result.status,{"Content-Type":"application/json"});res.end(await result.text());
 }catch{if(!res.headersSent)res.writeHead(503);res.end()}
});
server.requestTimeout=15000;server.headersTimeout=10000;server.listen(port,bind,()=>console.log("[webhook bridge] Apenas POST /api/whatsapp/webhook em "+bind+":"+port));
