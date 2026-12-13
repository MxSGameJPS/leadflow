const blocked=/\b(?:pare de (?:me )?(?:mandar|enviar)|remova (?:meu )?contato|n[aã]o (?:me mande|me envie|quero receber|tenho interesse|temos interesse|quero interesse|quero contato|preciso)|sem interesse|n[aã]o queremos)\b/i;
const normalize=value=>String(value||"").trim().replace(/\s+/g," ");

export function assessCaptureReplyHistory({chatId,firstSentAt,messageText,messages}){
  const first=new Date(firstSentAt).getTime();
  if(!chatId||!firstSentAt||!Number.isFinite(first)||!normalize(messageText)||!Array.isArray(messages)||!messages.length)return {status:"history_unverified"};
  const rows=messages.filter(m=>m?.chatId===chatId&&!m.isGroup);
  if(!rows.length||rows.some(m=>typeof m.fromMe!=="boolean"||!Number.isFinite(Number(m.timestamp))||Number(m.timestamp)<=0||Number(m.timestamp)>8640000000000))return {status:"history_unverified"};
  const ordered=rows.map(m=>({...m,ms:Number(m.timestamp)*1000})).sort((a,b)=>a.ms-b.ms);
  const initial=ordered.filter(m=>m.fromMe===true&&Math.abs(m.ms-first)<=120000&&normalize(m.body)===normalize(messageText));
  if(initial.length!==1)return {status:"history_unverified"};
  const start=initial[0].ms;
  const after=ordered.filter(m=>m.ms>start);
  if(ordered.filter(m=>m.ms===start).length!==1)return {status:"needs_review"};
  const incoming=after.filter(m=>!m.fromMe);
  const latest=incoming.at(-1);
  const replyAt=latest?new Date(latest.ms).toISOString():null;
  if(incoming.some(m=>blocked.test(normalize(m.body))))return {status:"do_not_contact",replyAt};
  if(after.some(m=>m.fromMe))return {status:"manual_or_external",replyAt};
  if(!latest)return {status:"waiting_reply"};
  if(!normalize(latest.body))return {status:"needs_review",replyAt};
  return {status:"pending_reply",replyAt};
}

// The local journal is not a complete transcript. / El registro local no es una transcripción completa. / O diário local não é uma transcrição completa.
export function assessRecordedCaptureInbox({target,rows,refusal=false,ambiguous=false}){
  if(refusal)return {status:"do_not_contact"};
  if(ambiguous||!Array.isArray(rows)||rows.length>100)return {status:"needs_review"};
  const messages=rows.map(row=>({chatId:target.chatId,fromMe:row.direction==="out",timestamp:new Date(row.occurredAt).getTime()/1000,body:row.body}));
  const assessment=assessCaptureReplyHistory({chatId:target.chatId,firstSentAt:target.sentAt,messageText:target.messageText,messages});
  if(assessment.status==="waiting_reply")return {status:"history_unverified"};
  if(assessment.status==="history_unverified"){
    const first=new Date(target.sentAt).getTime();
    const incoming=rows.filter(row=>row.direction==="in"&&new Date(row.occurredAt).getTime()>=first).sort((a,b)=>new Date(b.occurredAt)-new Date(a.occurredAt));
    if(incoming.length)return {status:"needs_review",replyAt:new Date(incoming[0].occurredAt).toISOString()};
  }
  return assessment;
}
