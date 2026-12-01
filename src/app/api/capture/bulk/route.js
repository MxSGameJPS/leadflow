import {hasOtherSessionData} from "../../../../services/whatsapp/sessionContinuity.js";
import {commercialAccountId} from "../../../../services/whatsapp/accountIdentity.js";
import {NextResponse} from "next/server";
import {prisma} from "../../../../lib/prisma.js";
import {authorizeCaptureBatch,repairInvalidCaptureNumber} from "../../../../services/capture/bulkApproval.js";
import {latestTodaySend} from "../../../../services/capture/crmStatus.js";
import {captureIntakePaused,setCaptureIntakePaused} from "../../../../services/capture/intakeControl.js";
export const runtime="nodejs";
export const dynamic="force-dynamic";
const fail=(error,status=400)=>NextResponse.json({error},{status});
export async function GET(){
 if(process.env.NODE_ENV==="production")return fail("Disponível somente no computador local.",403);
 const sessionId=commercialAccountId();
 if(!sessionId)return fail("Sessão OpenWA ausente.");
 const now=new Date(),start=new Date(now.getFullYear(),now.getMonth(),now.getDate()),end=new Date(now.getFullYear(),now.getMonth(),now.getDate()+1);
 const [records,followups]=await Promise.all([
  prisma.captureApproval.findMany({where:{sessionId},select:{leadId:true,status:true,chatId:true,messageText:true,approvedAt:true,sentAt:true,errorReason:true},orderBy:{approvedAt:"desc"}}),
  prisma.captureFollowup.findMany({where:{sessionId,status:"sent",sentAt:{gte:start,lt:end}},select:{leadId:true,sentAt:true}})
 ]);
 const byLead=new Map(followups.map(row=>[row.leadId,row.sentAt]));
 const items=records.map(row=>({...row,todaySentAt:latestTodaySend(row.status==="sent"?row.sentAt:null,byLead.get(row.leadId),now)}));
 return NextResponse.json({items,intakePaused:captureIntakePaused()});
}
export async function POST(request){
 if(process.env.NODE_ENV==="production")return fail("Disponível somente no computador local.",403);
 try{
  const data=await request.json();
  if(data.action==="pause_intake"||data.action==="resume_intake"){
   if(data.confirmation!=="CONFIRMO CONTROLE DE APROVACOES")return fail("Confirme a alteração.");
   return NextResponse.json(setCaptureIntakePaused(data.action==="pause_intake"));
  }
  if(await hasOtherSessionData(prisma,commercialAccountId()))return fail("Migre o histórico da sessão antiga antes de aprovar novos contatos.",409);
  if(data.action==="repair"){
   if(captureIntakePaused())return fail("Novas aprovações estão pausadas.",423);
   if(data.confirmation!=="CORRIGI O NUMERO")return fail("Confirme que alterou o número no CRM.");
   return NextResponse.json(await repairInvalidCaptureNumber({sessionId:commercialAccountId(),leadId:data.leadId}));
  }
  if(captureIntakePaused())return fail("Novas aprovações estão pausadas. Retome na aba Aprovados.",423);
  if(data.confirmation!=="AUTORIZO PRIMEIRO CONTATO")return fail("Confirme a autorização dos leads selecionados.");
  const result=await authorizeCaptureBatch({sessionId:commercialAccountId(),leadIds:data.leadIds});
  return NextResponse.json(result);
 }catch(error){return fail(String(error.message||error).slice(0,300))}
}
