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
 const groups=await db.commercialWhatsAppEvent.groupBy({by:["event"],where:{accountId},_count:{_all:true}});
 const latestTest=await db.commercialWhatsAppEvent.findFirst({where:{accountId,connectionId,event:"test"},orderBy:{receivedAt:"desc"},select:{receivedAt:true}});
 const latestMessage=await db.commercialWhatsAppEvent.findFirst({where:{accountId,connectionId,event:{in:["message.received","message.sent"]}},orderBy:{receivedAt:"desc"},select:{receivedAt:true,event:true}});
 console.log(JSON.stringify({receiver,lastSignedTest:latestTest?.receivedAt||null,lastMessage:latestMessage,totals:groups.map(g=>({event:g.event,count:g._count._all}))},null,2));
 if(!receiver.configured||receiver.httpStatus!==200||!latestTest)process.exitCode=1;
}finally{await db.$disconnect()}
