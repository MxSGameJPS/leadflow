import {commercialAccountId} from "../../../../services/whatsapp/accountIdentity.js";
import {NextResponse} from "next/server";
import {prisma} from "../../../../lib/prisma.js";
import {generateRelationshipDraft} from "../../../../services/ai/commercialPipeline.js";
import {recordCommercialExecution} from "../../../../services/ai/commercialAudit.js";
import {getLead} from "../../../../repositories/leadRepository.js";
import {getLeadWorkspace} from "../../../../services/workspaces/leadWorkspaceStore.js";
export const runtime="nodejs";
export async function POST(request){
 if(process.env.NODE_ENV==="production")return NextResponse.json({error:"Recurso apenas local."},{status:403});
 try{
  const {observationId}=await request.json(),sessionId=commercialAccountId();
  if(!sessionId||typeof observationId!=="string"||observationId.length>128)return NextResponse.json({error:"Identificador inválido."},{status:400});
  const observation=await prisma.outreachObservation.findFirst({where:{id:observationId,sessionId,channel:"capture",status:"replied"}});
  if(!observation?.evidence?.trim()||!observation.replyAt||observation.lastError)return NextResponse.json({error:"Resposta real e recente precisa ser verificada antes da sugestão."},{status:409});
  const blocked=new Set(["opt_out","not_interested","refusal"]);
  if(blocked.has(observation.category)||blocked.has(observation.aiCategory))return NextResponse.json({error:"Contato recusou ou pediu interrupção; não sugerir nova abordagem."},{status:409});
  if(observation.aiCategory&&observation.aiAnalyzedReplyAt&&observation.aiAnalyzedReplyAt.getTime()!==observation.replyAt.getTime())return NextResponse.json({error:"Análise antiga; reavalie a resposta."},{status:409});
  const lead=observation.leadId?await getLead(observation.leadId):null;
  const conversation=observation.leadId?await prisma.commercialWhatsAppEvent.findMany({where:{accountId:sessionId,leadId:observation.leadId,direction:{in:["in","out"]}},orderBy:{occurredAt:"desc"},take:12,select:{direction:true,body:true,occurredAt:true}}):[];
  const result=await generateRelationshipDraft({lead,workspace:lead?await getLeadWorkspace(lead.id):{},conversation:conversation.reverse().map(m=>({...m,body:m.body.slice(0,1000)})),initialMessage:observation.messageText,customerReply:observation.evidence,category:observation.aiCategory||observation.category});
  await recordCommercialExecution(observation.leadId,"relationship",result);
  return NextResponse.json({...result,advisoryOnly:true,replyAt:observation.replyAt});
 }catch(e){return NextResponse.json({error:String(e.message||e).slice(0,230)},{status:502})}
}
