import {getOpenWAStatus} from "./openwaClient.js";
import {setCaptureRunning} from "../capture/dispatchControl.js";
import {setRecoveryRunning} from "../recovery/dispatchControl.js";

// Only explicit recipient failures, never a generic "invalid", 404, or session error.
export function isExplicitInvalidRecipient(status,detail){
 const text=String(detail||"").trim();
 if(/session|connection|disconnect|authenticat|engine|browser|timeout|token|api key|not ready/i.test(text))return false;
 return [400,422].includes(status)&&/\b(?:invalid (?:phone number|recipient|chat id|destination)|(?:phone number|recipient|chat id|destination) (?:is )?(?:invalid|not on whatsapp|does not exist)|not a whatsapp user|wid not found)\b/i.test(text);
}
export async function checkDispatchConnection(){
 try{const state=await getOpenWAStatus();return state.connected?{ready:true}:{ready:false,reason:state.message||"Sessão OpenWA não está conectada: "+(state.status||"desconhecida")}}
 catch(error){return {ready:false,reason:String(error.message||error)}}
}
export function pauseAgentsAfterUncertain(reason){
 // Fail closed; both agents use the same transport.
 for(const pause of [setCaptureRunning,setRecoveryRunning]){
  try{pause(false)}catch(error){console.error("[OpenWA] Falha ao persistir pausa:",error.message)}
 }
 console.error("[OpenWA] Agentes pausados por segurança:",String(reason||"Resultado incerto").slice(0,250));
}
let lastAttemptAt=0;
export function markDispatchAttempt(now=Date.now()){lastAttemptAt=now}
export async function requireDispatchConnection(){
 if(lastAttemptAt&&Date.now()-lastAttemptAt<30*60*1000){console.log("[OpenWA] Intervalo de 30 minutos após tentativa de envio.");return false;}
 const state=await checkDispatchConnection();
 if(!state.ready){console.warn("[OpenWA] Sem envio; fila preservada:",state.reason);return false}
 return true;
}
