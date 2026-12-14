import {canonicalChat} from "./webhookSecurity.js";
export function archiveMessage(row,{sessionId,since,until}){
 if(row?.sessionId!==sessionId||typeof row.id!=="string"||!row.id||typeof row.waMessageId!=="string"||!row.waMessageId||row.waMessageId.length>300)return null;
 const chatId=canonicalChat(row.chatId),timestamp=Number(row.timestamp);
 if(!chatId||!Number.isInteger(timestamp)||timestamp<=0||timestamp*1000<since||timestamp*1000>=until||!["incoming","outgoing"].includes(row.direction))return null;
 if(row.direction==="outgoing"&&!["sent","delivered","read"].includes(row.status))return null;
 return {id:row.waMessageId,chatId,timestamp,fromMe:row.direction==="outgoing",body:typeof row.body==="string"?row.body:""};
}
export async function readArchiveWindow({base,key,sessionId,since,until,chatId="",request=fetch,maxPages=20,onPage}){
 if(!Number.isFinite(since)||!Number.isFinite(until)||since<0||since>=until)throw Error("Intervalo inválido.");
 let after="",seen=0,pages=0,unknown=0,expected=null;
 const cursors=new Set();
 while(pages<maxPages){
  const url=new URL(base+"/api/sessions/"+encodeURIComponent(sessionId)+"/messages");
  for(const [k,v] of Object.entries({since,until,limit:100,inlineMedia:false,orderBy:"timestamp",...(chatId?{chatId}:{}),...(after?{after}:{})}))url.searchParams.set(k,String(v));
  const res=await request(url,{headers:{"X-API-Key":key,Accept:"application/json"},cache:"no-store",redirect:"error",signal:AbortSignal.timeout(12000)});
  if(!res.ok)throw Error("Arquivo OpenWA HTTP "+res.status+".");
  const data=await res.json();
  if(!Array.isArray(data?.messages)||!Number.isInteger(data.total)||data.total<0||data.messages.length>100)throw Error("Resposta inesperada do arquivo OpenWA.");
  if(expected===null)expected=data.total;
  else if(expected!==data.total)throw Error("Arquivo mudou durante a leitura. Repita a sincronização.");
  unknown=Math.max(unknown,Number(data.unknownTimestampTotal)||0);
  const rows=data.messages;
  if(rows.some(row=>typeof row?.id!=="string"||!row.id||cursors.has(row.id)))throw Error("Paginação inconsistente no arquivo OpenWA.");
  rows.forEach(row=>cursors.add(row.id));
  await onPage(rows);
  seen+=rows.length;pages++;
  if(seen===expected)return {complete:true,pages,seen,unknown};
  if(seen>expected||!rows.length)throw Error("Arquivo incompleto; cursor preservado.");
  after=rows.at(-1).id;
 }
 return {complete:false,pages,seen,unknown};
}
