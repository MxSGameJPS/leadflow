import {canonicalChat} from "./webhookSecurity.js";
import {openwaConnectionId} from "./accountIdentity.js";

const validChat=id=>/^\d+@(lid|c\.us|s\.whatsapp\.net)$/.test(String(id||""));
function config(){
 const base=process.env.OPENWA_URL?.trim().replace(/\/+$/,""),key=process.env.OPENWA_API_KEY?.trim();
 if(!base||!key)throw Error("OpenWA não configurado.");
 return {base,key,sessionId:openwaConnectionId()};
}
export function redactHistoryError(value,key=""){
 let text=String(value||"");
 if(key)text=text.split(key).join("[chave omitida]");
 return text.replace(/\d{7,}(?:@(?:c\.us|lid|s\.whatsapp\.net))?/g,"[identificador omitido]").replace(/Bearer\s+\S+/gi,"Bearer [omitido]").replace(/https?:\/\/\S+/gi,"[URL omitida]").replace(/[\r\n\t]+/g," ").slice(0,200);
}
export class HistoryReadError extends Error{
 constructor(message,{httpStatus=null,code="HISTORY_ERROR",source="live"}={}){
  super(message);this.name="HistoryReadError";this.httpStatus=httpStatus;this.code=code;this.source=source;
 }
}
export function normalizeLiveHistory(payload,chatId){
 const rows=Array.isArray(payload)?payload:Array.isArray(payload?.messages)?payload.messages:Array.isArray(payload?.data?.messages)?payload.data.messages:Array.isArray(payload?.data)?payload.data:null;
 if(!rows||payload?.success===false||payload?.ok===false||payload?.error)throw new HistoryReadError("Formato inesperado ou falha explícita no histórico.",{code:"INVALID_HISTORY_RESPONSE"});
 // Never infer a chat identity from a phone or accept an unverified alias.
 if(rows.some(row=>!row||typeof row.chatId!=="string"||canonicalChat(row.chatId)!==canonicalChat(chatId)||row.isGroup===true||typeof row.fromMe!=="boolean"||!Number.isFinite(Number(row.timestamp))||Number(row.timestamp)<=0))
  throw new HistoryReadError("Histórico contém mensagens com identidade, direção ou data não verificável.",{code:"UNVERIFIED_HISTORY"});
 return rows.map(row=>({...row,chatId,at:new Date(Number(row.timestamp)*1000)})).sort((a,b)=>a.at-b.at);
}
export async function readHistory(chatId,{source="live",limit=100,request=fetch,settings,timeoutMs=15000}={}){
 if(!validChat(chatId))throw Error("Conversa inválida.");
 if(!["live","archive"].includes(source))throw Error("Origem de histórico inválida.");
 const {base,key,sessionId}=settings||config();
 const prefix=base+"/api/sessions/"+encodeURIComponent(sessionId)+"/messages";
 const url=new URL(source==="live"?prefix+"/"+encodeURIComponent(chatId)+"/history":prefix);
 url.searchParams.set("limit",String(Math.max(1,Math.min(100,Math.trunc(Number(limit)||100)))));
 if(source==="live")url.searchParams.set("includeMedia","false");
 else{url.searchParams.set("chatId",chatId);url.searchParams.set("offset","0");url.searchParams.set("inlineMedia","false");}
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeoutMs);
 try{
  const response=await request(url,{headers:{"X-API-Key":key,Accept:"application/json"},signal:controller.signal,cache:"no-store",redirect:"manual"});
  if(!response.ok){
   let code="HTTP_"+response.status,detail="";
   try{const payload=await response.json();const raw=payload?.error?.code??payload?.code;if(typeof raw==="string"&&/^[A-Z][A-Z_0-9]{0,63}$/.test(raw))code=raw;const message=payload?.error?.message??payload?.message??payload?.error;if(typeof message==="string")detail=redactHistoryError(message,key);}catch{}
   throw new HistoryReadError("Histórico OpenWA "+source+" HTTP "+response.status+" ("+code+")"+(detail?": "+detail:""),{httpStatus:response.status,code,source});
  }
  let payload;try{payload=await response.json()}catch{throw new HistoryReadError("Histórico respondeu sem JSON válido.",{code:"INVALID_JSON",source})}
  if(source==="live")return normalizeLiveHistory(payload,chatId);
  if(payload?.success===false||payload?.ok===false||payload?.error||!Array.isArray(payload?.messages))throw new HistoryReadError("Formato inesperado do arquivo local.",{code:"INVALID_ARCHIVE",source});
  if(payload.messages.some(m=>!canonicalChat(m?.chatId)||canonicalChat(m.chatId)!==canonicalChat(chatId)))throw new HistoryReadError("Arquivo retornou mensagens de outra conversa.",{code:"UNVERIFIED_ARCHIVE",source});
  return payload.messages.map(m=>({...m,chatId}));
 }catch(error){
  if(error instanceof HistoryReadError)throw error;
  const raw=String(error?.cause?.code||error?.code||error?.name||"NETWORK_ERROR");
  const code=/^[A-Za-z_0-9]{1,64}$/.test(raw)?raw:"NETWORK_ERROR";
  throw new HistoryReadError("Falha na leitura "+source+" ("+code+").",{code,source});
 }finally{clearTimeout(timer)}
}
