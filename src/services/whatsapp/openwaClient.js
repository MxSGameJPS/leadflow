import {commercialAccountId} from "./accountIdentity.js";
/**
 * OpenWA transport adapter. No WhatsApp sends are performed by this module.
 * Configuration is server-only; never expose API key to client bundles.
 */
function config() {
  const baseUrl = process.env.OPENWA_URL?.trim().replace(/\/+$/, "");
  const apiKey = process.env.OPENWA_API_KEY?.trim();
  const sessionId = process.env.OPENWA_SESSION_ID?.trim();
  if (!baseUrl || !apiKey || !sessionId) {
    return { configured: false, baseUrl: null, sessionId: null };
  }
  const url = new URL(baseUrl);
  if (!["http:", "https:"].includes(url.protocol)) throw new Error("OPENWA_URL deve utilizar HTTP(S).");
  if (process.env.NODE_ENV === "production" && url.protocol !== "https:") {
    throw new Error("OPENWA_URL precisa de HTTPS em produção.");
  }
  return { configured: true, baseUrl, apiKey, sessionId };
}
export function isOpenWAConfigured() {
  try { return config().configured; } catch { return false; }
}
export function parseOpenWASessionStatus(payload, expectedSessionId){
 const session=payload?.data?.session??payload?.session??payload?.data??payload;
 const raw=session?.status??session?.state;
 const status=typeof raw==="string"?raw.trim().toLowerCase():"unknown";
 const sessionId=session?.id??session?.sessionId;
 if(sessionId&&String(sessionId)!==expectedSessionId)return {connected:false,status,code:"SESSION_MISMATCH",message:"A API retornou uma sessão diferente da configurada."};
 const connected=["connected","ready","authenticated"].includes(status);
 return {connected,status,code:connected?"READY":status==="unknown"?"UNKNOWN_STATUS":"SESSION_NOT_READY",message:connected?null:status==="unknown"?"API respondeu, mas não informou um estado de sessão reconhecível.":"API acessível; sessão no estado "+status+"."};
}
export function describeOpenWAHttp(status){
 if(status===401)return {code:"AUTHENTICATION",message:"API OpenWA respondeu HTTP 401: confira a chave OPENWA_API_KEY."};
 if(status===403)return {code:"PERMISSION",message:"API OpenWA respondeu HTTP 403: chave sem permissão para consultar esta sessão."};
 if(status===404)return {code:"SESSION_NOT_FOUND",message:"API OpenWA respondeu HTTP 404: confira OPENWA_URL, o prefixo /api e OPENWA_SESSION_ID."};
 if(status>=300&&status<400)return {code:"REDIRECT",message:"API OpenWA redirecionou a consulta (HTTP "+status+"); confira a URL configurada."};
 return {code:"API_HTTP_ERROR",message:"Consulta da sessão OpenWA retornou HTTP "+status+"; isso não confirma indisponibilidade do servidor."};
}
function networkFailure(error){
 const raw=error?.cause?.code||error?.code||error?.name||"UNKNOWN";
 const code=/^[A-Z0-9_]+$/i.test(String(raw))?String(raw).slice(0,64):"UNKNOWN";
 const tls=/CERT|TLS|SSL|VERIFY|SELF_SIGNED/i.test(code);
 return {code,message:tls?"Node.js não conseguiu validar o certificado TLS do OpenWA ("+code+"). O navegador pode usar outra cadeia de confiança.":error?.name==="AbortError"?"A consulta da sessão excedeu o tempo limite.":"Falha na consulta da sessão pelo Node.js ("+code+"). O painel web pode continuar acessível."};
}
export async function getOpenWAStatus({request=fetch,timeoutMs=15000}={}){
 let settings;
 try{settings=config()}catch{return {configured:false,connected:false,code:"CONFIG_INVALID",message:"OPENWA_URL inválida; confira o arquivo de ambiente."}}
 if(!settings.configured)return {configured:false,connected:false,code:"CONFIG_MISSING",message:"Configure OPENWA_URL, OPENWA_API_KEY e OPENWA_SESSION_ID."};
 const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),timeoutMs);
 const common={configured:true,sessionId:settings.sessionId,accountId:commercialAccountId()};
 try{
  const response=await request(settings.baseUrl+"/api/sessions/"+encodeURIComponent(settings.sessionId),{headers:{"X-API-Key":settings.apiKey,Accept:"application/json"},signal:controller.signal,cache:"no-store",redirect:"manual"});
  if(!response.ok)return {...common,connected:false,httpStatus:response.status,...describeOpenWAHttp(response.status)};
  let payload;
  try{payload=await response.json()}catch{return {...common,connected:false,httpStatus:response.status,code:"INVALID_RESPONSE",message:"API respondeu HTTP "+response.status+" mas não retornou JSON de sessão. Confira a URL e o proxy."}}
  return {...common,httpStatus:response.status,...parseOpenWASessionStatus(payload,settings.sessionId)};
 }catch(error){return {...common,connected:false,...networkFailure(error)}}
 finally{clearTimeout(timeout)}
}
