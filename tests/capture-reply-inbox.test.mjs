import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,rm} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {assessCaptureReplyHistory,assessRecordedCaptureInbox} from "../src/services/capture/replyInboxPolicy.js";
import {readCaptureReplyInbox,saveCaptureReplyInbox,summarizeCaptureInbox} from "../src/services/capture/replyInboxStore.js";

const chatId="5551999999999@c.us",first=1760000000,firstSentAt=new Date(first*1000),messageText="Olá, posso preparar uma prévia gratuita?";
const initial={chatId,fromMe:true,timestamp:first,body:messageText};
const message=(offset,body,fromMe=false)=>({chatId,fromMe,timestamp:first+offset,body});
const assess=(messages)=>assessCaptureReplyHistory({chatId,firstSentAt,messageText,messages});

test("only confirmed initial outreach establishes an inbox baseline",()=>{
 assert.equal(assess([]).status,"history_unverified");
 assert.equal(assess([message(60,"Tenho interesse")]).status,"history_unverified");
 assert.equal(assess([{...initial,body:"Outra mensagem"}]).status,"history_unverified");
 assert.equal(assess([initial,message(60,"Tenho interesse")]).status,"pending_reply");
 assert.equal(assess([initial]).status,"waiting_reply");
});
test("manual or external outgoing messages prevent autonomous ownership",()=>{
 assert.equal(assess([initial,message(60,"Quero saber mais"),message(90,"Posso explicar",true)]).status,"manual_or_external");
 assert.equal(assess([initial,message(60,"Quero saber mais"),message(90,"Posso explicar",true),message(120,"Certo")]).status,"manual_or_external");
});
test("refusal takes precedence over manual activity or later positive language",()=>{
 assert.equal(assess([initial,message(60,"Não tenho interesse"),message(90,"Certo",true),message(120,"Obrigado")]).status,"do_not_contact");
 assert.equal(assess([initial,message(60,"Pare de me enviar mensagens")]).status,"do_not_contact");
});
test("non-text responses and ambiguous or malformed history require review",()=>{
 assert.equal(assess([initial,message(60,"")]).status,"needs_review");
 assert.equal(assess([initial,message(0,"Sim")]).status,"needs_review");
 assert.equal(assess([initial,{...message(60,"Sim"),timestamp:"invalid"}]).status,"history_unverified");
 assert.equal(assess([initial,{...message(60,"Sim"),chatId:"other@c.us"}]).status,"waiting_reply");
});
test("persistent inbox preserves refusal, excludes mismatched chats and reports stale snapshots",async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),"leadflow-inbox-"));
 const filename=path.join(dir,"inbox.json"),checkedAt=new Date(first*1000).toISOString();
 try{
  await saveCaptureReplyInbox("account",[{leadId:"a",chatId,status:"do_not_contact",checkedAt}],{filename});
  await saveCaptureReplyInbox("account",[{leadId:"a",chatId,status:"pending_reply",checkedAt},{leadId:"b",chatId,status:"pending_reply",checkedAt}],{filename});
  const records=await readCaptureReplyInbox("account",{filename});
  assert.equal(records.find(x=>x.leadId==="a").status,"do_not_contact");
  assert.deepEqual(await readCaptureReplyInbox("other",{filename}),[]);
  const inbox=summarizeCaptureInbox([{leadId:"a",chatId,status:"sent"},{leadId:"b",chatId:"other@c.us",status:"sent"},{leadId:"c",chatId,status:"approved"}],records,first*1000+660000);
  assert.equal(inbox.total,2);assert.equal(inbox.counts.do_not_contact,1);assert.equal(inbox.counts.not_checked,1);assert.equal(inbox.counts.stale,1);
 }finally{await rm(dir,{recursive:true,force:true});}
});

test("a partial webhook journal never certifies silence and keeps real replies visible",()=>{
 const target={chatId,sentAt:firstSentAt,messageText};
 const rows=[{direction:"out",body:messageText,occurredAt:firstSentAt}];
 const reply={direction:"in",body:"Tenho interesse",occurredAt:new Date((first+60)*1000)};
 assert.equal(assessRecordedCaptureInbox({target,rows}).status,"history_unverified");
 assert.equal(assessRecordedCaptureInbox({target,rows:[reply]}).status,"needs_review");
 assert.equal(assessRecordedCaptureInbox({target,rows:[...rows,reply]}).status,"pending_reply");
 assert.equal(assessRecordedCaptureInbox({target,rows:[...rows,reply,{direction:"out",body:"Obrigado",occurredAt:new Date((first+90)*1000)}]}).status,"manual_or_external");
 assert.equal(assessRecordedCaptureInbox({target,rows:[],refusal:true}).status,"do_not_contact");
 assert.equal(assessRecordedCaptureInbox({target,rows,ambiguous:true}).status,"needs_review");
});
