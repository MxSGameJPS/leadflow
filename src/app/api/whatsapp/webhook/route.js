import {NextResponse} from "next/server";
import {prisma} from "../../../../lib/prisma.js";
import {commercialAccountId,openwaConnectionId} from "../../../../services/whatsapp/accountIdentity.js";
import {verifyWebhook,parseWebhook} from "../../../../services/whatsapp/webhookSecurity.js";
import {acceptWebhook} from "../../../../services/whatsapp/webhookEvents.js";
import {findCRMPhoneMatches} from "../../../../services/whatsapp/webhookIdentity.js";
import {listLeads} from "../../../../repositories/leadRepository.js";
export const runtime="nodejs";
export const dynamic="force-dynamic";
const MAX=1024*1024;
export async function POST(request){
 const secret=process.env.OPENWA_WEBHOOK_SECRET;
 if(!secret||secret.length<32)return NextResponse.json({error:"Webhook não configurado."},{status:503});
 const reader=request.body?.getReader();if(!reader)return NextResponse.json({error:"Corpo obrigatório."},{status:400});
 const chunks=[];let size=0;
 try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>MAX){await reader.cancel();return NextResponse.json({error:"Evento excede limite."},{status:413})}chunks.push(Buffer.from(value))}}catch{return NextResponse.json({error:"Falha de leitura."},{status:400})}
 const raw=Buffer.concat(chunks);
 if(!verifyWebhook(raw,request.headers.get("x-openwa-signature"),secret))return NextResponse.json({error:"Assinatura inválida."},{status:401});
 let event;
 try{event=parseWebhook(raw,{connectionId:openwaConnectionId(),eventHeader:request.headers.get("x-openwa-event"),keyHeader:request.headers.get("x-openwa-idempotency-key")})}
 catch{return NextResponse.json({error:"Evento não aceito."},{status:400})}
 try{const result=await acceptWebhook(prisma,commercialAccountId(),event,{lookupCRM:async phone=>findCRMPhoneMatches(await listLeads(),phone)});return NextResponse.json({ok:true,stored:!!result.stored,duplicate:!!result.duplicate,ignored:!!result.ignored,...(result.reason?{reason:result.reason}:{})})}
 catch(error){console.error("[webhook] Falha de persistência",error.code||error.name);return NextResponse.json({error:"Evento não persistido; tente novamente."},{status:503})}
}
export async function GET(){
 return NextResponse.json({configured:typeof process.env.OPENWA_WEBHOOK_SECRET==="string"&&process.env.OPENWA_WEBHOOK_SECRET.length>=32});
}
