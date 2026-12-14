import path from "node:path";
import {fileURLToPath} from "node:url";
import nextEnv from "@next/env";
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..");
process.chdir(root);nextEnv.loadEnvConfig(root,true);
const {PrismaClient}=await import("@prisma/client");
const {commercialAccountId,openwaConnectionId}=await import("../src/services/whatsapp/accountIdentity.js");
const db=new PrismaClient();
try{
 const port=Number(process.env.LEADFLOW_DEV_PORT||3000),connectionId=openwaConnectionId();
 let receiver;try{const res=await fetch("http://127.0.0.1:"+port+"/api/whatsapp/webhook",{signal:AbortSignal.timeout(8000)});receiver={httpStatus:res.status,...await res.json()}}catch{receiver={reachable:false}}
 const accountId=commercialAccountId();
 const sources=await db.commercialWhatsAppEvent.groupBy({by:["source"],where:{accountId,direction:{in:["in","out"]}},_count:{_all:true}});
 const groups=await db.commercialWhatsAppEvent.groupBy({by:["event"],where:{accountId,event:{not:{startsWith:"diagnostic."}}},_count:{_all:true}});
 const ignored=await db.commercialWhatsAppEvent.groupBy({by:["event","detail"],where:{accountId,connectionId,event:{startsWith:"diagnostic."}},_count:{_all:true}});
 let subscriptions;
 try{
  const base=process.env.OPENWA_URL?.trim().replace(/\/+$/,""),key=process.env.OPENWA_API_KEY?.trim();
  const r=await fetch(base+"/api/sessions/"+encodeURIComponent(connectionId)+"/webhooks",{headers:{"X-API-Key":key,Accept:"application/json"},signal:AbortSignal.timeout(8000),redirect:"error"});
  const data=r.ok?await r.json():null;
  const rows=Array.isArray(data)?data:Array.isArray(data?.data)?data.data:null;
  subscriptions={httpStatus:r.status,webhooks:rows?.map(w=>({active:w.active,events:w.events,hasFilters:Boolean(w.filters?.conditions?.length),pointsToLeadFlow:typeof w.url==="string"&&w.url.endsWith("/api/whatsapp/webhook")}))||[]};
 }catch{subscriptions={error:"Não foi possível consultar as inscrições."}}
 let mappingConflicts;
 if(process.argv.includes("--conflicts")){
  try{
   const {listLeads}=await import("../src/repositories/leadRepository.js");
   const {findMappingConflicts}=await import("../src/services/whatsapp/webhookIdentity.js");
   const where={sessionId:accountId},select={chatId:true,leadId:true};
   const [approvals,links,recovery,leads]=await Promise.all([db.captureApproval.findMany({where,select}),db.whatsAppLeadLink.findMany({where,select}),db.recoveryDecision.findMany({where,select:{chatId:true}}),listLeads()]);
   const groups=findMappingConflicts({approvals,links,recovery,leads}),names=new Map(leads.map(lead=>[lead.id,lead.name]));
   mappingConflicts={total:groups.length,ambiguous:groups.filter(g=>g.distinctLeads>1).length,equivalentRecovery:groups.filter(g=>g.recoveryRows>1&&g.distinctLeads<=1).length,localReview:groups.map(g=>({...g,leads:[...new Set([...g.captureLeadIds,...g.linkedLeadIds,...g.crmLeadIds])].map(id=>({id,name:names.get(id)||"(cadastro não localizado)"}))}))};
  }catch(error){mappingConflicts={error:"Não foi possível consultar todos os vínculos e o CRM; nenhuma alteração realizada."};}
 }
 const latestTest=await db.commercialWhatsAppEvent.findFirst({where:{accountId,connectionId,event:"test"},orderBy:{receivedAt:"desc"},select:{receivedAt:true}});
 const latestMessage=await db.commercialWhatsAppEvent.findFirst({where:{accountId,connectionId,source:"webhook",event:{in:["message.received","message.sent"]}},orderBy:{receivedAt:"desc"},select:{receivedAt:true,event:true}});
 console.log(JSON.stringify({receiver,lastSignedTest:latestTest?.receivedAt||null,lastMessage:latestMessage,totals:groups.map(g=>({event:g.event,count:g._count._all})),sources:sources.map(g=>({source:g.source,count:g._count._all})),subscriptions,...(mappingConflicts?{mappingConflicts}:{}),ignoredMessages:ignored.map(g=>({event:g.event.replace("diagnostic.",""),reason:g.detail,count:g._count._all}))},null,2));
 if(!receiver.configured||receiver.httpStatus!==200||!latestTest)process.exitCode=1;
}finally{await db.$disconnect()}
