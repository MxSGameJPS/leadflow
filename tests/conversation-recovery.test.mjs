import test from "node:test";
import assert from "node:assert/strict";
import {archiveMessage,readArchiveWindow} from "../src/services/whatsapp/conversationArchive.js";
import {manualMessageData,leadChat} from "../src/services/whatsapp/conversationRecovery.js";
import {assessLocalConversation,freshVerification} from "../src/services/whatsapp/localCoverage.js";
const start=1700000000000,end=start+100000,settings={base:"http://localhost:2785",key:"test",sessionId:"s",since:start,until:end};
test("arquivo utiliza waMessageId, janela em milissegundos e exclui grupos e envios não confirmados",()=>{
 const row={id:"db-id",waMessageId:"wa-id",sessionId:"s",chatId:"5551999990001@c.us",direction:"incoming",timestamp:start/1000,body:"Oi"};
 assert.equal(archiveMessage(row,settings).id,"wa-id");
 assert.equal(archiveMessage({...row,chatId:"123@g.us"},settings),null);
 assert.equal(archiveMessage({...row,sessionId:"other"},settings),null);
 assert.equal(archiveMessage({...row,direction:"outgoing",status:"failed"},settings),null);
});
test("consulta paginada com cursor real e sem mídia; falha não conclui",async()=>{
 let n=0;const seen=[];
 const request=async url=>{n++;assert.equal(url.searchParams.get("inlineMedia"),"false");assert.equal(url.searchParams.get("since"),String(start));assert.equal(url.searchParams.get("orderBy"),"timestamp");if(n===2)assert.equal(url.searchParams.get("after"),"a");return Response.json({total:2,messages:[{id:n===1?"a":"b"}],unknownTimestampTotal:0})};
 const result=await readArchiveWindow({...settings,request,onPage:async rows=>seen.push(...rows)});
 assert.equal(result.complete,true);assert.equal(seen.length,2);
 const partial=await readArchiveWindow({...settings,maxPages:1,request:async()=>Response.json({total:2,messages:[{id:"a"}]}),onPage:async()=>{}});
 assert.equal(partial.complete,false);
 await assert.rejects(readArchiveWindow({...settings,request:async()=>new Response(null,{status:500}),onPage:async()=>{}}),/HTTP 500/);
});
test("registro manual exige texto, data real e telefone exato",()=>{
 assert.equal(manualMessageData({direction:"in",body:"Olá",occurredAt:new Date(start)},end).fromMe,false);
 assert.throws(()=>manualMessageData({direction:"out",body:"",occurredAt:new Date(start)},end));
 assert.throws(()=>manualMessageData({direction:"in",body:"Oi",occurredAt:new Date(end+6000)},end));
 assert.equal(leadChat({whatsapp:"(51) 99999-0001"}),"5551999990001@c.us");
});
test("ausência de evento e arquivo completo nunca autorizam acompanhamento; confirmação expira",()=>{
 const firstSentAt=new Date(start),firstMessage="Olá",base={firstSentAt,firstMessage,rows:[]};
 assert.equal(assessLocalConversation({...base,verified:false}).status,"blocked");
 assert.equal(assessLocalConversation({...base,verified:true}).status,"verified");
 assert.equal(assessLocalConversation({...base,verified:true,rows:[{direction:"in",occurredAt:new Date(start+1000),body:"Sim"}]}).status,"closed");
 assert.equal(assessLocalConversation({...base,verified:true,rows:[{direction:"out",occurredAt:new Date(start+1000),body:"Nova mensagem"}]}).status,"closed");
 assert.equal(freshVerification({verifiedAt:new Date(start),runStartedAt:start-1000,now:start+1000}),true);
 assert.equal(freshVerification({verifiedAt:new Date(start),runStartedAt:start+1000,now:start+2000}),false);
 assert.equal(freshVerification({verifiedAt:new Date(start),runStartedAt:start-1000,now:start+120001}),false);
 assert.equal(freshVerification({verifiedAt:new Date(start),runStartedAt:start-1000,now:start+1000,interrupted:true}),false);
});
