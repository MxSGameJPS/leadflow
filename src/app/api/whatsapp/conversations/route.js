import {NextResponse} from "next/server";
import {prisma} from "../../../../lib/prisma.js";
import {commercialAccountId} from "../../../../services/whatsapp/accountIdentity.js";
export const runtime="nodejs";
export const dynamic="force-dynamic";
export async function GET(request){
 if(process.env.NODE_ENV==="production")return NextResponse.json({error:"Somente local."},{status:403});
 const leadId=new URL(request.url).searchParams.get("leadId");
 if(!leadId||!/^[-\w]{4,160}$/.test(leadId))return NextResponse.json({error:"Lead inválido."},{status:400});
 const rows=await prisma.commercialWhatsAppEvent.findMany({where:{accountId:commercialAccountId(),leadId},orderBy:[{occurredAt:"desc"},{receivedAt:"desc"}],take:100,select:{id:true,event:true,direction:true,body:true,detail:true,occurredAt:true,messageId:true,source:true}});
 const observation=await prisma.outreachObservation.findFirst({where:{sessionId:commercialAccountId(),leadId,channel:"capture",status:"replied"},orderBy:{replyAt:"desc"},select:{id:true,category:true,aiCategory:true,replyAt:true}});
 const records=await prisma.commercialAIExecution.findMany({where:{leadId},orderBy:{createdAt:"desc"},take:5});
 const executions=records.map(row=>({id:row.id,kind:row.kind,createdAt:row.createdAt,audit:JSON.parse(row.auditJson),result:JSON.parse(row.resultJson)}));
 return NextResponse.json({events:rows.reverse(),observation,executions});
}
