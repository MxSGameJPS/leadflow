import test from "node:test";
import assert from "node:assert/strict";
import {readHistory,normalizeLiveHistory} from "../src/services/whatsapp/historyClient.js";
const chat="5551999990001@c.us",settings={base:"https://example.test",sessionId:"session",key:"SECRET"};
const row={chatId:chat,fromMe:true,timestamp:1796200000,body:"test"};
test("histórico vivo e arquivo são consultados separadamente sem mídia",async()=>{
 const live=await readHistory(chat,{settings,request:async(url,opts)=>{assert.match(url.pathname,/history$/);assert.equal(url.searchParams.get("includeMedia"),"false");assert.equal(opts.method,undefined);return Response.json({messages:[row]})}});
 assert.equal(live[0].at.getTime(),1796200000000);
 const archive=await readHistory(chat,{source:"archive",settings,request:async(url)=>{assert.equal(url.searchParams.get("chatId"),chat);assert.equal(url.searchParams.get("inlineMedia"),"false");return Response.json({messages:[row]})}});
 assert.equal(archive.length,1);
});
test("HTTP 500 preserva causa e nunca vira histórico vazio",async()=>{
 await assert.rejects(readHistory(chat,{settings,request:async()=>Response.json({message:"Engine error SECRET "+chat},{status:500})}),error=>error.httpStatus===500&&error.code==="HTTP_500"&&!error.message.includes("SECRET")&&!error.message.includes(chat)&&error.message.includes("Engine error"));
});
test("não interpreta erro, direção desconhecida ou outro chat como ausência de resposta",()=>{
 for(const payload of [{error:"failed",messages:[]},{data:{}},{messages:[{...row,chatId:"123@lid"}]},{messages:[{...row,fromMe:null}]}])assert.throws(()=>normalizeLiveHistory(payload,chat));
 assert.deepEqual(normalizeLiveHistory({messages:[]},chat),[]);
});

test("aceita os dois sufixos do mesmo número sem confundir LID",()=>{assert.equal(normalizeLiveHistory({messages:[{...row,chatId:chat.replace("@c.us","@s.whatsapp.net")}]},chat)[0].chatId,chat);assert.throws(()=>normalizeLiveHistory({messages:[{...row,chatId:chat.replace("@c.us","@lid")}]},chat));});
