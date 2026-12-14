import {registerManual,syncConversations} from "../src/services/whatsapp/conversationRecovery.js";
import {acceptWebhook,getRecordedReply,hasRecordedReply,hasRecordedRefusal,restrictionActive} from "../src/services/whatsapp/webhookEvents.js";
import {isExplicitInvalidRecipient,isRecipientResolutionFailure,classifyCaptureRejection,createDispatchSafety} from "../src/services/whatsapp/dispatchSafety.js";
import {requeueCaptureFailures} from "../src/services/capture/requeueFailures.js";
import test from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync,rmSync,readdirSync,readFileSync} from "node:fs";
import {tmpdir} from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {spawnSync} from "node:child_process";
import {PrismaClient} from "@prisma/client";
import {commercialAccountId,openwaConnectionId} from "../src/services/whatsapp/accountIdentity.js";
import {inspectSessions,migrateSessions,hasOtherSessionData,SESSION_MODELS} from "../src/services/whatsapp/sessionContinuity.js";
import {getCaptureDailyUsage} from "../src/services/capture/dailyQuota.js";

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..");
const temp=mkdtempSync(path.join(tmpdir(),"leadflow-account-"));
const url="file:"+path.join(temp,"test.db").replace(/\\/g,"/");
const db=new PrismaClient({datasourceUrl:url});
const target=commercialAccountId();
const day=new Date(2026,11,1,10,0), dayKey="2026-12-01";
const previousEnv=process.env.OPENWA_SESSION_ID;

test("a conta comercial permanece a mesma ao trocar a conexão",()=>{
 try{
  process.env.OPENWA_SESSION_ID="sessao-antiga";
  assert.equal(openwaConnectionId(),"sessao-antiga");
  assert.equal(commercialAccountId(),target);
  process.env.OPENWA_SESSION_ID="sessao-nova";
  assert.equal(openwaConnectionId(),"sessao-nova");
  assert.equal(commercialAccountId(),target);
  delete process.env.OPENWA_SESSION_ID;
  assert.equal(commercialAccountId(),target);
  assert.throws(()=>openwaConnectionId(),/Configure OPENWA_SESSION_ID/);
 }finally{if(previousEnv===undefined)delete process.env.OPENWA_SESSION_ID;else process.env.OPENWA_SESSION_ID=previousEnv}
});

test("migração SQLite preserva aprovações, IDs, datas, cota e impede repetição",async()=>{
 const push=spawnSync(process.execPath,[path.join(root,"node_modules","prisma","build","index.js"),"db","push","--skip-generate"],{cwd:root,env:{...process.env,DATABASE_URL:url},encoding:"utf8"});
 assert.equal(push.status,0,push.stderr||push.stdout);
 try{
  await db.captureApproval.createMany({data:[
   {id:"approved1",leadId:"lead-a",sessionId:"old",chatId:"5511999990001@c.us",status:"approved",messageText:"Mensagem autorizada",approvedAt:day,createdAt:day,updatedAt:day},
   {id:"sent1",leadId:"lead-b",sessionId:"old",chatId:"5511999990002@c.us",status:"sent",messageText:"Enviada",approvedAt:day,sentAt:day,createdAt:day,updatedAt:day},
   {id:"sending1",leadId:"lead-c",sessionId:"old",chatId:"5511999990003@c.us",status:"sending",messageText:"Em curso",approvedAt:day,createdAt:day,updatedAt:day},
   {id:"new1",leadId:"lead-d",sessionId:"new",chatId:"5511999990004@c.us",status:"approved",messageText:"Outra aprovação",approvedAt:day,createdAt:day,updatedAt:day}
  ]});
  await db.recoveryDecision.create({data:{id:"dec1",sessionId:"old",chatId:"5511999990005@c.us",status:"sent",sentAt:day,updatedAt:day}});
  await db.recoveryDecisionAudit.create({data:{decisionId:"dec1",action:"sent",previousStatus:"message_approved"}});
  await db.recoveryDispatch.create({data:{id:"dispatch1",sessionId:"old",chatId:"5511999990005@c.us",decisionId:"dec1",dayKey,status:"sent",messageSnapshot:"Enviada"}});
  await db.captureFollowup.create({data:{id:"follow1",sessionId:"old",leadId:"lead-b",chatId:"5511999990002@c.us",status:"sent",firstSentAt:day,lastOutgoingAt:day,eligibleAt:day,sentAt:day,dayKey}});
  assert.equal(await hasOtherSessionData(db,target),true);
  const inventory=await inspectSessions(db,target);
  assert.equal(inventory.previous.reduce((sum,row)=>sum+row.approved,0),2);
  await assert.rejects(migrateSessions(db,{from:["old","new"],to:target,confirmed:false}),/confirme/);
  const result=await migrateSessions(db,{from:["old","new"],to:target,confirmed:true});
  assert.equal(result.counts.captureApproval,4);
  assert.equal(result.uncertain.captureApproval,1);
  assert.equal(await hasOtherSessionData(db,target),false);
  const approved=await db.captureApproval.findMany({where:{sessionId:target,status:"approved"}});
  assert.equal(approved.length,2);
  assert.equal(approved.find(row=>row.id==="approved1").approvedAt.getTime(),day.getTime());
  assert.equal(approved.find(row=>row.id==="approved1").messageText,"Mensagem autorizada");
  const sent=await db.captureApproval.findUnique({where:{leadId:"lead-b"}});
  assert.equal(sent.status,"sent");assert.equal(sent.sentAt.getTime(),day.getTime());
  assert.equal(sent.updatedAt.getTime(),day.getTime());
  const uncertain=await db.captureApproval.findUnique({where:{id:"sending1"}});
  assert.equal(uncertain.status,"uncertain");assert.equal(uncertain.updatedAt.getTime(),day.getTime());
  const usage=await getCaptureDailyUsage(db,target,day);
  assert.equal(usage.confirmed,2);assert.equal(usage.used,3);
  assert.equal((await db.recoveryDispatch.findUnique({where:{id:"dispatch1"}})).decisionId,"dec1");
  assert.equal(await db.recoveryDecisionAudit.count({where:{decisionId:"dec1"}}),1);
  assert.equal((await inspectSessions(db,target)).previous.length,0);
  const event={event:"message.received",sessionId:"new",idempotencyKey:"in-1",at:new Date(day.getTime()+1000),data:{id:"wa-1",chatId:"5511999990002@s.whatsapp.net",timestamp:day.getTime()/1000+1,fromMe:false,body:"Não tenho interesse"}};
  assert.equal((await acceptWebhook(db,target,event)).stored,true);
  assert.equal((await acceptWebhook(db,target,event)).duplicate,true);
  assert.equal(await db.commercialWhatsAppEvent.count({where:{accountId:target}}),1);
  assert.equal(await hasRecordedReply(db,target,"5511999990002@c.us",day,"lead-b"),true);
  assert.equal((await getRecordedReply(db,target,"5511999990002@c.us",day,"lead-b")).body,"Não tenho interesse");
  assert.equal(await hasRecordedRefusal(db,target,"5511999990002@c.us"),true);
  const observation=await db.outreachObservation.findUnique({where:{sessionId_channel_chatId:{sessionId:target,channel:"capture",chatId:"5511999990002@c.us"}}});
  assert.equal(observation.category,"not_interested");assert.equal(observation.status,"replied");
  assert.equal((await acceptWebhook(db,target,{...event,idempotencyKey:"personal",data:{...event.data,id:"personal",chatId:"5511999999999@c.us"}})).reason,"chat_not_in_crm");
  const diagnostic=await db.commercialWhatsAppEvent.findFirst({where:{accountId:target,event:"diagnostic.message.received"}});
  assert.equal(diagnostic.chatId,"");assert.equal(diagnostic.body,"");assert.equal(diagnostic.messageId,"");
  const lidEvent={...event,idempotencyKey:"lid-send",event:"message.sent",data:{...event.data,id:"lid-msg",chatId:"12345678901234@lid",fromMe:true,body:"Mensagem comercial"}};
  assert.equal((await acceptWebhook(db,target,lidEvent,{resolvePhone:async()=>({phone:"5511999990002@c.us",reason:"lid_resolved"})})).stored,true);
  const lidSaved=await db.commercialWhatsAppEvent.findFirst({where:{messageId:"lid-msg"}});assert.equal(lidSaved.leadId,"lead-b");assert.equal(lidSaved.chatId,"5511999990002@c.us");
  assert.equal((await acceptWebhook(db,target,{...lidEvent,idempotencyKey:"unresolved-lid"},{resolvePhone:async()=>({phone:"",reason:"lid_unresolved"})})).reason,"lid_unresolved");
  const newContact={...event,idempotencyKey:"crm-only",data:{...event.data,id:"crm-only-msg",chatId:"5511999990098@c.us"}};
  assert.equal((await acceptWebhook(db,target,newContact,{lookupCRM:async phone=>{assert.equal(phone,newContact.data.chatId);return ["crm-only-lead"]}})).stored,true);
  assert.equal((await db.commercialWhatsAppEvent.findFirst({where:{messageId:"crm-only-msg"}})).leadId,"crm-only-lead");
  assert.equal(await db.captureApproval.count({where:{leadId:"crm-only-lead"}}),0);
  const ambiguous={...newContact,idempotencyKey:"crm-ambiguous",data:{...newContact.data,id:"crm-ambiguous-msg"}};
  assert.equal((await acceptWebhook(db,target,ambiguous,{lookupCRM:async()=>["crm-one","crm-two"]})).reason,"conflicting_crm_contacts");
  const lidOnly={...newContact,idempotencyKey:"crm-lid",data:{...newContact.data,id:"crm-lid-msg",chatId:"98765432109876@lid"}};
  assert.equal((await acceptWebhook(db,target,lidOnly,{resolvePhone:async()=>({phone:newContact.data.chatId,reason:"lid_resolved"}),lookupCRM:async()=>["crm-only-lead"]})).stored,true);
  const retryable={...newContact,idempotencyKey:"crm-unavailable",data:{...newContact.data,id:"crm-unavailable-msg"}};
  await assert.rejects(acceptWebhook(db,target,retryable,{lookupCRM:async()=>{throw Error("CRM offline")}}),/CRM offline/);
  assert.equal((await acceptWebhook(db,target,retryable,{lookupCRM:async()=>["crm-only-lead"]})).stored,true);
  // Same verified telephone under two recovery aliases is not a lead conflict.
  const aliasPhone="5511999990088@c.us",aliasOther="5511999990088@s.whatsapp.net";
  await db.whatsAppLeadLink.create({data:{sessionId:target,chatId:aliasPhone,leadId:"alias-lead"}});
  await db.recoveryDecision.createMany({data:[{sessionId:target,chatId:aliasPhone,status:"sent",sentAt:day},{sessionId:target,chatId:aliasOther,status:"sent",sentAt:day}]});
  const aliasMessage={...event,idempotencyKey:"alias-reply",data:{...event.data,id:"alias-reply-msg",chatId:aliasOther}};
  assert.equal((await acceptWebhook(db,target,aliasMessage)).stored,true);
  assert.equal((await db.commercialWhatsAppEvent.findFirst({where:{messageId:"alias-reply-msg"}})).leadId,"alias-lead");
  assert.equal(await db.outreachObservation.count({where:{sessionId:target,channel:"recovery",chatId:{in:[aliasPhone,aliasOther]},status:"replied"}}),2);
  const aliasSend={...aliasMessage,idempotencyKey:"alias-sent",event:"message.sent",data:{...aliasMessage.data,id:"alias-sent-msg",fromMe:true,body:"Mensagem teste"}};
  assert.equal((await acceptWebhook(db,target,aliasSend)).stored,true);
  assert.equal((await acceptWebhook(db,target,{...aliasSend,idempotencyKey:"alias-ack",event:"message.ack",data:{messageId:"alias-sent-msg",chatId:aliasPhone,status:"delivered"}})).stored,true);
  await db.whatsAppLeadLink.create({data:{sessionId:target,chatId:aliasOther,leadId:"other-alias-lead"}});
  assert.equal((await acceptWebhook(db,target,{...aliasMessage,idempotencyKey:"alias-conflict",data:{...aliasMessage.data,id:"alias-conflict-msg"}})).reason,"conflicting_whatsapp_links");
  // Import and manual registration use the real commercial event table,
  // and never create a dispatch authorization or affect the daily quota.
  const testLead={id:"test-recovery-lead",whatsapp:"51999998877"},testChat="5551999998877@c.us";
  const testTime=new Date(Math.floor(Date.now()/1000)*1000-60000);
  const beforeUsage=await getCaptureDailyUsage(db,target,day);
  const input={direction:"in",body:"Quero saber mais",occurredAt:testTime.toISOString()};
  const manualArgs={db,account:target,connectionId:"new",leads:[testLead],leadId:testLead.id,input};
  assert.equal((await registerManual(manualArgs)).stored,true);
  assert.equal((await registerManual(manualArgs)).duplicate,true);
  assert.equal((await db.outreachObservation.findFirst({where:{leadId:testLead.id}})).status,"replied");
  const archiveRow={id:"archive-db-row",waMessageId:"real-wa-id",sessionId:"new",chatId:testChat,direction:"incoming",timestamp:testTime.getTime()/1000,body:input.body};
  const syncArgs={db,account:target,connectionId:"new",leads:[testLead],leadId:testLead.id,settings:{base:"http://127.0.0.1:2785",key:"test"},request:async()=>Response.json({total:1,messages:[archiveRow]})};
  const syncedHistory=await syncConversations(syncArgs);
  assert.equal(syncedHistory.complete,true);assert.equal(syncedHistory.duplicates,1);
  assert.equal(await db.commercialWhatsAppEvent.count({where:{accountId:target,leadId:testLead.id,direction:"in"}}),1);
  assert.equal((await db.commercialWhatsAppEvent.findFirst({where:{messageId:"real-wa-id"}})).source,"manual+archive");
  assert.equal((await acceptWebhook(db,target,{event:"message.received",sessionId:"new",at:testTime,idempotencyKey:"real-webhook",data:{id:"real-wa-id",chatId:testChat,fromMe:false,timestamp:archiveRow.timestamp,body:input.body}},{lookupCRM:async()=>[testLead.id]})).duplicate,true);
  assert.equal(await db.captureApproval.count({where:{leadId:testLead.id}}),0);
  assert.deepEqual(await getCaptureDailyUsage(db,target,day),beforeUsage);
  const cursor=await db.commercialConversationSync.findFirst({where:{scope:"lead:"+testLead.id}});
  assert.ok(cursor.cursorAt);
  const failed=await syncConversations({...syncArgs,request:async()=>new Response(null,{status:500})});
  assert.equal(failed.complete,false);
  assert.equal((await db.commercialConversationSync.findFirst({where:{scope:"lead:"+testLead.id}})).cursorAt.getTime(),cursor.cursorAt.getTime());
  const group={...newContact,idempotencyKey:"crm-group",data:{...newContact.data,id:"crm-group-msg",isGroup:true}};
  assert.equal((await acceptWebhook(db,target,group,{lookupCRM:async()=>assert.fail("grupo não consulta CRM")})).reason,"non_commercial_chat_kind");
  assert.equal((await acceptWebhook(db,target,{...event,idempotencyKey:"restriction",event:"session.restriction",data:{active:true}})).stored,true);
  assert.equal(await restrictionActive(db,target,"new"),true);
  assert.equal(await restrictionActive(db,target,"other"),false);
  assert.equal((await acceptWebhook(db,target,{...event,idempotencyKey:"test-event",event:"test",data:{message:"probe"}})).stored,true);
  assert.equal(await db.commercialWhatsAppEvent.count({where:{accountId:target,event:"test"}}),1);
  // The next connection is unrelated to storage, with no new migration.
  process.env.OPENWA_SESSION_ID="third";
  assert.equal(await db.captureApproval.count({where:{sessionId:commercialAccountId(),status:"approved"}}),2);
  await db.lead.create({data:{id:"lead-c",name:"Empresa teste",stage:"erro"}});
  const options={sessionId:target,expected:1,confirmed:true,getWorkspace:async()=>({lastContactAt:"",contactCount:0}),now:day};
  await assert.rejects(requeueCaptureFailures(db,{...options,confirmed:false}),/confirme/);
  await assert.rejects(requeueCaptureFailures(db,{...options,expected:27}),/esperados 27/);
  const restored=await requeueCaptureFailures(db,options);
  assert.equal(restored.requeued,1);
  assert.equal((await db.captureApproval.findUnique({where:{id:"sending1"}})).status,"approved");
  assert.equal((await db.captureApproval.findUnique({where:{id:"sent1"}})).status,"sent");
  assert.equal((await db.lead.findUnique({where:{id:"lead-c"}})).stage,"novo");
  assert.equal((await getCaptureDailyUsage(db,target,day)).used,2);
  // CRM storage may be external. Missing records and prior contacts must not
  // prevent safe recovery of the other, explicitly reviewed contacts.
  await db.captureApproval.createMany({data:[
   {id:"external-ok",leadId:"external-a",sessionId:target,chatId:"5511999990091@c.us",status:"uncertain",messageText:"Mensagem autorizada",approvedAt:day},
   {id:"external-blocked",leadId:"external-b",sessionId:target,chatId:"5511999990092@c.us",status:"uncertain",messageText:"Mensagem autorizada",approvedAt:day},
   {id:"external-missing",leadId:"external-c",sessionId:target,chatId:"5511999990093@c.us",status:"uncertain",messageText:"Mensagem autorizada",approvedAt:day}
  ]});
  const synced=[];
  const externalOptions={...options,expected:3,lookupLead:async id=>id==="external-c"?null:{id,name:id,stage:id==="external-b"?"contatado":"erro"},syncStage:async(id,status)=>synced.push([id,status])};
  const preview=await requeueCaptureFailures(db,{...externalOptions,preview:true});
  assert.equal(preview.eligible,1);assert.equal(preview.blocked.length,2);assert.equal(preview.requeued,0);
  const atomic=await requeueCaptureFailures(db,externalOptions);
  assert.equal(atomic.requeued,0);
  const partial=await requeueCaptureFailures(db,{...externalOptions,allowPartial:true});
  assert.equal(partial.requeued,1);
  assert.equal(partial.blocked.length,2);
  assert.deepEqual(synced,[["external-a","approved"]]);
  assert.equal((await db.captureApproval.findUnique({where:{id:"external-ok"}})).status,"approved");
  assert.equal((await db.captureApproval.findUnique({where:{id:"external-blocked"}})).status,"uncertain");
  assert.equal((await db.captureApproval.findUnique({where:{id:"external-missing"}})).status,"uncertain");
  await db.whatsAppLeadLink.create({data:{sessionId:target,chatId:"conflict@c.us",leadId:"one"}});
  await db.whatsAppLeadLink.create({data:{sessionId:"other",chatId:"conflict@c.us",leadId:"two"}});
  await db.captureApproval.create({data:{sessionId:"other",leadId:"not-moved",chatId:"5511999990009@c.us",status:"approved"}});
  await assert.rejects(migrateSessions(db,{from:"other",to:target,confirmed:true}),/Conflito/);
  assert.equal((await db.captureApproval.findUnique({where:{leadId:"not-moved"}})).sessionId,"other");
  assert.equal(await db.whatsAppLeadLink.count({where:{chatId:"conflict@c.us"}}),2);
 }finally{if(previousEnv===undefined)delete process.env.OPENWA_SESSION_ID;else process.env.OPENWA_SESSION_ID=previousEnv;await db.$disconnect();rmSync(temp,{recursive:true,force:true})}
});

test("todos os modelos com sessionId estão incluídos na migração",()=>{
 const schema=readFileSync(path.join(root,"prisma/schema.prisma"),"utf8");
 const models=[...schema.matchAll(/model\s+(\w+)\s*\{([\s\S]*?)\n\}/g)].filter(match=>/^\s*sessionId\s+String\b/m.test(match[2])).map(match=>match[1]).sort();
 assert.deepEqual(SESSION_MODELS.map(item=>item[1]).sort(),models);
});
test("ID de conexão não volta a ser usado como chave comercial",()=>{
 const allowed=new Set(["src/services/whatsapp/accountIdentity.js","src/services/whatsapp/openwaClient.js","src/services/whatsapp/openwaInbox.js","src/app/api/capture/control/route.js","scripts/recovery-worker.mjs","scripts/recovery-monitor.mjs"]);
 function scan(dir){
  for(const item of readdirSync(path.join(root,dir),{withFileTypes:true})){
   const file=dir+"/"+item.name;
   if(item.isDirectory())scan(file);
   else if(/\.(?:js|jsx|mjs)$/.test(file)&&!allowed.has(file))assert.doesNotMatch(readFileSync(path.join(root,file),"utf8"),/process\.env\.OPENWA_SESSION_ID\b/,file);
  }
 }
 scan("src");scan("scripts");
});

test("falha de conexão nunca equivale a número inválido",()=>{
 for(const [status,detail] of [[404,"Invalid session"],[500,"invalid recipient"],[400,"Invalid connection"],[422,"invalid recipient: session disconnected"],[400,"invalid"]])assert.equal(isExplicitInvalidRecipient(status,detail),false);
 assert.equal(isExplicitInvalidRecipient(422,"invalid recipient"),true);
 assert.equal(isExplicitInvalidRecipient(400,"phone number does not exist"),true);
});

test("suspensão técnica recupera automaticamente e mantém 30 minutos após tentativa, inclusive após reinício",async()=>{
 let now=1_000_000, state={lastAttemptAt:0,retryAt:0,failures:0,reason:"",checkedAt:0},online=true,probes=0;
 const manual={capture:true,recovery:false};
 const deps={clock:()=>now,read:()=>({...state}),write:value=>{state={...value}},probe:async()=>{probes++;return online?{ready:true}:{ready:false,reason:"Conexão indisponível"}},log:{warn(){},info(){}}};
 let safety=createDispatchSafety(deps);
 assert.equal(await safety.requireConnection(),true);
 safety.markAttempt();
 safety.recordFailure("Timeout; resultado incerto");
 assert.deepEqual(manual,{capture:true,recovery:false});
 assert.equal(safety.snapshot().technicalHold,true);
 const lastAttempt=state.lastAttemptAt;
 const before=probes;
 assert.equal(await safety.requireConnection(),false);
 assert.equal(probes,before);
 online=false;now+=60_000;
 assert.equal(await safety.requireConnection(),false);
 assert.equal(state.retryAt,now+120_000);
 // A new worker reads the same persisted state. It cannot send early.
 safety=createDispatchSafety(deps);
 online=true;now+=120_000;
 assert.equal(await safety.requireConnection(),false);
 assert.equal(safety.snapshot().technicalHold,false);
 assert.equal(safety.snapshot().coolingDown,true);
 assert.equal(state.lastAttemptAt,lastAttempt);
 now=lastAttempt+30*60_000-1;
 assert.equal(await safety.requireConnection(),false);
 now+=1;
 assert.equal(await safety.requireConnection(),true);
 assert.equal(safety.snapshot().nextAt,null);
 assert.deepEqual(manual,{capture:true,recovery:false});
});
test("queda antes de disparo não inicia intervalo nem exige intervenção",async()=>{
 let now=1_000_000, state={lastAttemptAt:0,retryAt:0,failures:0,reason:"",checkedAt:0}, online=false;
 const safety=createDispatchSafety({clock:()=>now,read:()=>({...state}),write:value=>{state={...value}},probe:async()=>({ready:online,reason:"Offline"}),log:{warn(){},info(){}}});
 assert.equal(await safety.requireConnection(),false);
 assert.equal(state.lastAttemptAt,0);
 online=true;now+=60_000;
 assert.equal(await safety.requireConnection(),true);
 assert.equal(state.reason,"");
 assert.equal(state.failures,0);
});
test("espera entre sondagens cresce até cinco minutos",async()=>{
 let now=1_000_000,state={lastAttemptAt:0,retryAt:0,failures:0,reason:"",checkedAt:0};
 const safety=createDispatchSafety({clock:()=>now,read:()=>({...state}),write:value=>{state={...value}},probe:async()=>({ready:false,reason:"Offline"}),log:{warn(){},info(){}}});
 for(const delay of [60_000,120_000,240_000,300_000,300_000]){
  assert.equal(await safety.requireConnection(),false);
  assert.equal(state.retryAt-now,delay);
  now=state.retryAt;
 }
});

import {parseOpenWASessionStatus,describeOpenWAHttp,getOpenWAStatus} from "../src/services/whatsapp/openwaClient.js";
test("diagnóstico distingue sessão pronta de resposta desconhecida ou sessão diferente",()=>{
 for(const payload of [{status:"ready"},{data:{status:"READY"}},{data:{session:{id:"actual",status:"ready"}}},{session:{state:"connected"}}])assert.equal(parseOpenWASessionStatus(payload,"actual").connected,true);
 for(const status of ["disconnected","authenticating","failed","action_required","initializing","unknown"])assert.equal(parseOpenWASessionStatus({status},"actual").connected,false);
 assert.equal(parseOpenWASessionStatus({id:"other",status:"ready"},"actual").code,"SESSION_MISMATCH");
 assert.equal(describeOpenWAHttp(401).code,"AUTHENTICATION");
 assert.equal(describeOpenWAHttp(403).code,"PERMISSION");
 assert.equal(describeOpenWAHttp(404).code,"SESSION_NOT_FOUND");
});
test("diagnóstico expõe causa TLS sem expor segredo",async()=>{
 const keys=["OPENWA_URL","OPENWA_API_KEY","OPENWA_SESSION_ID"],previous=Object.fromEntries(keys.map(k=>[k,process.env[k]]));
 try{
  process.env.OPENWA_URL="https://example.test";process.env.OPENWA_API_KEY="secret-test";process.env.OPENWA_SESSION_ID="test-session";
  const result=await getOpenWAStatus({request:async()=>{throw Object.assign(new Error("fetch failed"),{cause:{code:"UNABLE_TO_VERIFY_LEAF_SIGNATURE"}})}});
  assert.equal(result.connected,false);assert.equal(result.code,"UNABLE_TO_VERIFY_LEAF_SIGNATURE");assert.match(result.message,/TLS/);assert.doesNotMatch(JSON.stringify(result),/secret-test/);
  const html=await getOpenWAStatus({request:async()=>new Response("<html>dashboard</html>",{status:200})});
  assert.equal(html.code,"INVALID_RESPONSE");
  const success=await getOpenWAStatus({request:async()=>Response.json({status:"ready"})});
  assert.equal(success.connected,true);
 }finally{for(const k of keys){if(previous[k]===undefined)delete process.env[k];else process.env[k]=previous[k]}}
});

test("HTTP 400 de resolução do destinatário não equivale a queda do OpenWA nem comprova número inválido",()=>{
 const detail="WhatsApp could not resolve the recipient 5551999990001@c.us. Either the number is not on WhatsApp, or this session has no existing chat with it — message it once from the phone, then retry.";
 assert.equal(isRecipientResolutionFailure(400,detail),true);
 assert.equal(isExplicitInvalidRecipient(400,detail),false);
 assert.equal(classifyCaptureRejection(400,detail,true),"number_review");
 assert.equal(classifyCaptureRejection(400,detail,false),"uncertain");
 assert.equal(classifyCaptureRejection(500,detail,true),"uncertain");
 assert.equal(classifyCaptureRejection(400,"Invalid session",true),"uncertain");
 assert.equal(classifyCaptureRejection(422,"invalid recipient",true),"invalid_number");
 assert.equal(classifyCaptureRejection(422,"invalid recipient",false),"uncertain");
});

test("LID send failure cannot be cleared by a ready probe or restart",async()=>{
 let now=1_000_000,state={lastAttemptAt:0,retryAt:0,failures:0,reason:"",checkedAt:0},probes=0;
 const deps={clock:()=>now,read:()=>({...state}),write:value=>{state={...value}},probe:async()=>{probes++;return {ready:true}},log:{warn(){},info(){}}};
 let safety=createDispatchSafety(deps);
 safety.markAttempt();
 safety.recordFailure("OpenWA HTTP 500: WhatsApp Web rejected the operation: Error: No LID for user");
 assert.equal(safety.snapshot().manualReview,true);
 assert.equal(classifyCaptureRejection(500,"No LID for user",true),"uncertain");
 now+=60*60_000;
 safety=createDispatchSafety(deps);
 assert.equal(await safety.requireConnection(),false);
 assert.equal(probes,0);
 safety.recordFailure("Offline");
 assert.equal(safety.snapshot().manualReview,true);
 assert.throws(()=>safety.acknowledgeReview());
 assert.equal(safety.acknowledgeReview({confirmed:true}),true);
 assert.equal(state.lastAttemptAt,1_000_000);
 assert.equal(await safety.requireConnection(),true);
});
test("legacy LID hold is recognized and explicit review does not shorten the interval",async()=>{
 let now=1_000_000,state={lastAttemptAt:now,retryAt:0,failures:1,reason:"No LID for user",checkedAt:now};
 const safety=createDispatchSafety({clock:()=>now,read:()=>({...state}),write:value=>{state={...value}},probe:async()=>({ready:true}),log:{warn(){},info(){}}});
 assert.equal(safety.snapshot().manualReview,true);
 assert.equal(await safety.requireConnection(),false);
 assert.equal(safety.acknowledgeReview({confirmed:true}),true);
 assert.equal(await safety.requireConnection(),false);
 now+=30*60_000;
 assert.equal(await safety.requireConnection(),true);
});
