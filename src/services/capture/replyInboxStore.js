import fs from "node:fs/promises";
import path from "node:path";
import {randomUUID} from "node:crypto";

const file=()=>path.resolve("data","capture-reply-inbox.json");
const statuses=new Set(["history_unverified","needs_review","do_not_contact","manual_or_external","waiting_reply","pending_reply"]);
export const INBOX_FRESH_MS=10*60*1000;

export async function readCaptureReplyInbox(sessionId,{filename=file()}={}){
  try{
    const raw=JSON.parse(await fs.readFile(filename,"utf8"));
    if(raw.version!==1||raw.sessionId!==sessionId||!Array.isArray(raw.items))return [];
    return raw.items.filter(item=>typeof item?.leadId==="string"&&typeof item.chatId==="string"&&statuses.has(item.status)&&Number.isFinite(Date.parse(item.checkedAt)));
  }catch(error){if(error.code==="ENOENT")return [];throw error;}
}

export async function saveCaptureReplyInbox(sessionId,updates,{filename=file()}={}){
  const previous=await readCaptureReplyInbox(sessionId,{filename});
  const map=new Map(previous.map(item=>[item.leadId,item]));
  for(const update of updates){
    if(typeof update?.leadId!=="string"||!update.leadId||typeof update.chatId!=="string"||!statuses.has(update.status))continue;
    const old=map.get(update.leadId);
    const sameChat=old?.chatId===update.chatId;
    const sticky=sameChat&&old.status==="do_not_contact";
    const status=sticky?"do_not_contact":update.status;
    map.set(update.leadId,{leadId:update.leadId,chatId:update.chatId,status,checkedAt:update.checkedAt,replyAt:update.replyAt|| (sticky?old.replyAt:null)});
  }
  await fs.mkdir(path.dirname(filename),{recursive:true});
  const temp=filename+"."+randomUUID()+".tmp";
  try{
    await fs.writeFile(temp,JSON.stringify({version:1,sessionId,items:[...map.values()]})+"\n",{flag:"wx",mode:0o600});
    await fs.rename(temp,filename);
  }finally{await fs.rm(temp,{force:true});}
}

export function summarizeCaptureInbox(approvals,records,now=Date.now()){
  const byLead=new Map(records.map(item=>[item.leadId,item]));
  const items=approvals.filter(item=>item.status==="sent").map(item=>{
    const record=byLead.get(item.leadId);
    if(!record||record.chatId!==item.chatId)return {leadId:item.leadId,status:"not_checked",checkedAt:null,replyAt:null};
    return {leadId:item.leadId,status:record.status,checkedAt:record.checkedAt,replyAt:record.replyAt,stale:now-Date.parse(record.checkedAt)>INBOX_FRESH_MS};
  });
  const counts={pending_reply:0,manual_or_external:0,do_not_contact:0,waiting_reply:0,needs_review:0,history_unverified:0,not_checked:0,stale:0};
  for(const item of items){counts[item.status]++;if(item.stale)counts.stale++;}
  return {items,counts,total:items.length};
}
