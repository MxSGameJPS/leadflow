import {NextResponse} from "next/server";
import {prisma} from "../../../../../lib/prisma.js";
import {commercialAccountId,openwaConnectionId} from "../../../../../services/whatsapp/accountIdentity.js";
import {listLeads} from "../../../../../repositories/leadRepository.js";
import {registerManual,syncConversations,leadChat} from "../../../../../services/whatsapp/conversationRecovery.js";
import {VERIFICATION_TTL_MS} from "../../../../../services/whatsapp/localCoverage.js";
import {chatAliases} from "../../../../../services/whatsapp/webhookSecurity.js";
import {findCRMPhoneMatches} from "../../../../../services/whatsapp/webhookIdentity.js";
export const runtime="nodejs";
export const dynamic="force-dynamic";
function allowed(request){
 if(process.env.NODE_ENV==="production")return false;
 const url=new URL(request.url);
 if(!["localhost","127.0.0.1","[::1]"].includes(url.hostname))return false;
 const origin=request.headers.get("origin");
 return !origin||origin===url.origin;
}
export async function GET(request){
 if(!allowed(request))return NextResponse.json({error:"Somente local."},{status:403});
 try{
  const leadId=new URL(request.url).searchParams.get("leadId")||"";
  const scope=leadId?"lead:"+leadId:"all",accountId=commercialAccountId(),connectionId=openwaConnectionId();
  const sync=await prisma.commercialConversationSync.findUnique({where:{accountId_connectionId_scope:{accountId,connectionId,scope}}});
  return NextResponse.json({lastCompletedAt:sync?.lastCompletedAt||null,cursorAt:sync?.cursorAt||null,lastAttemptAt:sync?.lastAttemptAt||null,result:sync?JSON.parse(sync.resultJson):null,coverage:"unverified"});
 }catch{return NextResponse.json({error:"Não foi possível consultar a sincronização."},{status:503});}
}
export async function POST(request){
 if(!allowed(request)||!request.headers.get("content-type")?.startsWith("application/json"))return NextResponse.json({error:"Somente requisição local JSON."},{status:403});
 try{
  const raw=await request.text();if(raw.length>18000)return NextResponse.json({error:"Registro muito grande."},{status:413});
  const input=JSON.parse(raw),account=commercialAccountId(),connectionId=openwaConnectionId(),leads=await listLeads();
  if(input.action==="manual"){
   const result=await registerManual({db:prisma,account,connectionId,leads,leadId:input.leadId,input});
   if(result.ignored)return NextResponse.json({error:"Associação não confirmada: "+result.reason},{status:409});
   return NextResponse.json(result);
  }
  if(input.action==="verify"){
   const lead=leads.find(l=>l.id===input.leadId),chatId=leadChat(lead);
   if(input.confirmed!==true||!process.env.LEADFLOW_RUN_STARTED_AT||findCRMPhoneMatches(leads,chatId).length!==1)throw Error("Conferência explícita e contato único são necessários.");
   const aliases=chatAliases(chatId);
   const [approvals,links]=await Promise.all([prisma.captureApproval.findMany({where:{sessionId:account,chatId:{in:aliases}},select:{leadId:true}}),prisma.whatsAppLeadLink.findMany({where:{sessionId:account,chatId:{in:aliases}},select:{leadId:true}})]);
   if([...approvals,...links].some(row=>row.leadId!==lead.id))throw Error("Conflito entre o cadastro atual e o vínculo comercial anterior.");
   const accountId=account,verifiedAt=new Date();
   await prisma.commercialConversationVerification.upsert({where:{accountId_connectionId_chatId:{accountId,connectionId,chatId}},create:{accountId,connectionId,chatId,verifiedAt},update:{verifiedAt}});
   return NextResponse.json({verifiedAt,expiresAt:new Date(verifiedAt.getTime()+VERIFICATION_TTL_MS)});
  }
  if(input.action!=="sync")throw Error("Ação inválida.");
  const base=process.env.OPENWA_URL?.trim().replace(/\/+$/,""),key=process.env.OPENWA_API_KEY?.trim();
  if(!base||!key)throw Error("OpenWA não configurado.");
  const result=await syncConversations({db:prisma,account,connectionId,leads,leadId:input.leadId||"",from:input.from||"",to:input.to||"",settings:{base,key,sessionId:connectionId}});
  return NextResponse.json(result,{status:result.complete?200:409});
 }catch(error){return NextResponse.json({error:String(error.message||error).slice(0,180)},{status:400});}
}
