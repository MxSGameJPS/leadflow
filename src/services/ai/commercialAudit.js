import {prisma} from "../../lib/prisma.js";
export async function recordCommercialExecution(leadId,kind,result){
 if(!leadId)return;
 const audit=(result.audit||[]).map(({role,combo,model,elapsedMs})=>({role,combo,model,elapsedMs}));
 const output=kind==="first_contact"?{analysis:result.analysis,strategy:result.strategy,review:result.review,message:result.message,attempts:result.attempts||[]}:{replyType:result.replyType,intent:result.intent,action:result.action,draft:result.draft};
 const encoded=JSON.stringify(output);
 if(encoded.length>100000)throw Error("Auditoria comercial excede limite.");
 return prisma.commercialAIExecution.create({data:{leadId,kind,auditJson:JSON.stringify(audit),resultJson:encoded}});
}
