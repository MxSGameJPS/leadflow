import {commercialAccountId} from "../../../../services/whatsapp/accountIdentity.js";
import {NextResponse} from "next/server";
import {prisma} from "../../../../lib/prisma.js";
import {syncCaptureStageSafely} from "../../../../services/capture/crmSync.js";
export const runtime="nodejs";
const err=(message,status=400)=>NextResponse.json({error:message},{status});
export async function POST(request){
 if(process.env.NODE_ENV==="production")return err("Apenas ambiente local.",403);
 try{
  const {id,action,confirmation,secondConfirmation}=await request.json();
  if(typeof id!=="string"||id.length>128)return err("Registro inválido.");
  if(!["confirmed_sent","confirmed_not_sent"].includes(action))return err("Ação inválida.");
  if(confirmation!=="CONFERI NO WHATSAPP")return err("Confirme a conferência no WhatsApp.");
  const sessionId=commercialAccountId();
  if(!sessionId)return err("Sessão não configurada.");
  const attempt=await prisma.captureApproval.findFirst({where:{id,sessionId,status:"uncertain"}});
  if(!attempt)return err("Nenhuma tentativa incerta encontrada.",409);
  if(action==="confirmed_not_sent"){
   if(secondConfirmation!=="CONFIRMO QUE NAO FOI ENVIADA")return err("É necessário confirmar explicitamente que o histórico do WhatsApp foi conferido e a mensagem não foi enviada.");
   const changed=await prisma.captureApproval.updateMany({where:{id,sessionId,status:"uncertain"},data:{status:"rejected",approvedAt:null,errorReason:"Conferência manual: mensagem não enviada."}});
   if(changed.count!==1)return err("O estado foi alterado. Atualize a tela.",409);
   await syncCaptureStageSafely(attempt.leadId,"rejected");
   return NextResponse.json({ok:true,notice:"Tentativa encerrada após revisão manual. Corrija o número e aprove novamente na ficha do lead; nenhuma mensagem foi disparada."});
  }
  const changed=await prisma.captureApproval.updateMany({where:{id,sessionId,status:"uncertain"},data:{status:"sent",sentAt:attempt.sentAt||attempt.updatedAt,errorReason:""}});
  if(changed.count!==1)return err("O estado mudou; atualize a tela.",409);
  await syncCaptureStageSafely(attempt.leadId,"sent");
  console.log("[captação] Resultado confirmado manualmente no WhatsApp; sem novo envio:",attempt.leadId);
  return NextResponse.json({ok:true,notice:"Envio marcado como confirmado manualmente. Nenhuma mensagem foi reenviada."});
 }catch(e){return err(String(e.message||e),500)}
}
