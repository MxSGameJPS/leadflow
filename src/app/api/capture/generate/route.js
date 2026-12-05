import {NextResponse} from "next/server";
import {getLead} from "../../../../repositories/leadRepository.js";
import {prisma} from "../../../../lib/prisma.js";
import {generateCommercialApproach} from "../../../../services/ai/commercialPipeline.js";
import {recordCommercialExecution} from "../../../../services/ai/commercialAudit.js";
import {getLeadWorkspace} from "../../../../services/workspaces/leadWorkspaceStore.js";
import {CAPTURE_APPROACHES,buildCaptureMessage,captureApproachForLead,captureSegmentBenefit,hasPreviewOffer} from "../../../../services/capture/approaches.js";
import {scoreCaptureLead} from "../../../../services/capture/prioritization.js";
export const runtime="nodejs";
export async function POST(request){
 if(process.env.NODE_ENV==="production")return NextResponse.json({error:"Somente ambiente local."},{status:403});
 try{
  const {leadId,approachVariant}=await request.json();
  if(typeof leadId!=="string"||!leadId)return NextResponse.json({error:"Lead obrigatório."},{status:400});
  const [lead,approval]=await Promise.all([getLead(leadId),prisma.captureApproval.findUnique({where:{leadId}})]);
  if(!lead)return NextResponse.json({error:"Lead não encontrado."},{status:404});
  if(approval&&["approved","sending","sent","uncertain"].includes(approval.status))return NextResponse.json({error:"Mensagem já aprovada ou enviada. Não é possível substituí-la."},{status:409});
  const variant=CAPTURE_APPROACHES.some(a=>a.id===approachVariant)?approachVariant:captureApproachForLead(lead);
  const fallback=buildCaptureMessage(lead,variant);
  const qualification=scoreCaptureLead(lead);
  if(variant==="black_friday")return NextResponse.json({message:fallback,approachVariant:variant,qualification:{score:qualification.score,confidence:qualification.confidence,reasons:qualification.reasons,warnings:qualification.warnings},source:"modelo_local"});
  let result;
  try{result=await generateCommercialApproach({lead,workspace:await getLeadWorkspace(leadId),variant})}catch(error){
   if(error.name!=="CommercialReviewError")throw error;
   await recordCommercialExecution(leadId,"first_contact",error.result);
   return NextResponse.json({error:"Abordagem não aprovada. Nenhuma mensagem foi liberada para aprovação.",review:error.result.review,attempts:error.result.attempts,audit:error.result.audit},{status:422});
  }
  await recordCommercialExecution(leadId,"first_contact",result);
  return NextResponse.json({message:result.message,approachVariant:variant,qualification:{score:qualification.score,confidence:qualification.confidence,reasons:qualification.reasons,warnings:qualification.warnings},source:"ia",audit:result.audit});
 }catch(error){return NextResponse.json({error:"Não foi possível gerar a mensagem com IA: "+String(error.message||error).slice(0,180)},{status:502})}
}
