import {prisma} from "../../lib/prisma.js";
import {commercialAccountId,openwaConnectionId} from "./accountIdentity.js";
import {restrictionActive} from "./webhookEvents.js";
import fs from "node:fs";
import path from "node:path";
import {getOpenWAStatus} from "./openwaClient.js";
import {REST_MS} from "../recovery/workSchedule.js";

// Only explicit recipient failures, never a generic "invalid", 404, or session error.
export function isExplicitInvalidRecipient(status,detail){
 const text=String(detail||"").trim();
 if(/session|connection|disconnect|authenticat|engine|browser|timeout|token|api key|not ready/i.test(text))return false;
 return [400,422].includes(status)&&/\b(?:invalid (?:phone number|recipient|chat id|destination)|(?:phone number|recipient|chat id|destination) (?:is )?(?:invalid|not on whatsapp|does not exist)|not a whatsapp user|wid not found)\b/i.test(text);
}
// OpenWA's explicit resolution rejection does not prove the number is invalid.
// Only classify it as a contact-specific error if a fresh session probe is ready.
export function isRecipientResolutionFailure(status,detail){
 return status===400&&/^WhatsApp could not resolve the recipient\s+\d{10,15}@c\.us\b/i.test(String(detail||"").trim());
}
export function classifyCaptureRejection(status,detail,sessionReady){
 if(!sessionReady)return "uncertain";
 if(isRecipientResolutionFailure(status,detail))return "number_review";
 if(isExplicitInvalidRecipient(status,detail))return "invalid_number";
 return "uncertain";
}
export async function checkDispatchConnection(){
 try{const state=await getOpenWAStatus();return state.connected?{ready:true}:{ready:false,reason:state.message||"Sessão OpenWA não está conectada: "+(state.status||"desconhecida")}}
 catch(error){return {ready:false,reason:String(error.message||error)}}
}

const INITIAL_BACKOFF_MS=60_000;
const MAX_BACKOFF_MS=5*60_000;
const empty=()=>({lastAttemptAt:0,retryAt:0,failures:0,reason:"",checkedAt:0,manualReview:false});
export const isLidDispatchFailure=reason=>/\bNo LID for user\b|\bLid is missing in chat table\b/i.test(String(reason||""));
const safeReason=value=>String(value||"Falha técnica no OpenWA").slice(0,250);
const statePath=()=>path.join(process.cwd(),"data","dispatch-health.json");
function load(){
 try{return {...empty(),...JSON.parse(fs.readFileSync(statePath(),"utf8"))}}
 catch(error){if(error.code==="ENOENT")return empty();throw error}
}
function save(state){
 const file=statePath(),temp=file+"."+process.pid+".tmp";
 fs.mkdirSync(path.dirname(file),{recursive:true});
 fs.writeFileSync(temp,JSON.stringify(state)+"\n",{encoding:"utf8"});
 try{fs.renameSync(temp,file)}catch(error){try{fs.unlinkSync(temp)}catch{}throw error}
}
// Automatic technical hold is deliberately independent from the manual
// Capture/Recovery switches. An uncertain contact is never retried here.
export function createDispatchSafety({read=load,write=save,probe=checkDispatchConnection,clock=Date.now,log=console}={}){
 function snapshot(){
  const state=read(),now=clock();
  const attemptUntil=state.lastAttemptAt?state.lastAttemptAt+REST_MS:0;
  const nextAt=Math.max(attemptUntil,state.retryAt||0);
  return {...state,manualReview:state.manualReview===true||isLidDispatchFailure(state.reason),technicalHold:Boolean(state.reason)||state.manualReview===true,coolingDown:attemptUntil>now,
   nextAt:nextAt>now?nextAt:null};
 }
 function recordFailure(reason){
  const state=read(),now=clock(),failures=Math.min(16,(state.failures||0)+1);
  if(state.manualReview===true||isLidDispatchFailure(state.reason)||isLidDispatchFailure(reason)){
   write({...state,failures,manualReview:true,reason:"Falha de resolução LID no envio. Confirme o funcionamento real antes de liberar os agentes.",retryAt:0,checkedAt:now});
   log.warn("[OpenWA] Despachos suspensos para revisão de LID; fila e tentativas incertas preservadas.");return;
  }
  const delay=Math.min(MAX_BACKOFF_MS,INITIAL_BACKOFF_MS*2**(failures-1));
  write({...state,failures,reason:safeReason(reason),retryAt:now+delay,checkedAt:now});
  log.warn("[OpenWA] Suspensão técnica temporária; fila preservada:",safeReason(reason));
 }
 function markAttempt(now=clock()){
  const state=read();
  write({...state,lastAttemptAt:now});
 }
 async function requireConnection(){
  const state=read(),now=clock();
  if(state.manualReview===true||isLidDispatchFailure(state.reason)||state.retryAt>now)return false;
  let result;
  try{result=await probe()}catch(error){result={ready:false,reason:error.message}}
  if(!result.ready){recordFailure(result.reason);return false}
  const latest=read();
  if(latest.manualReview===true||isLidDispatchFailure(latest.reason))return false;
  if(latest.reason){
   write({...latest,reason:"",failures:0,retryAt:0,checkedAt:clock()});
   log.info("[OpenWA] Conexão restabelecida. Retomada automática conforme expediente, cota e intervalo.");
  }
  const current=read();
  if(current.lastAttemptAt&&clock()-current.lastAttemptAt<REST_MS)return false;
  return true;
 }
 function acknowledgeReview({confirmed=false}={}){
  if(confirmed!==true)throw Error("Confirme o teste real de envio antes de liberar a revisão.");
  const state=read();
  if(state.manualReview!==true&&!isLidDispatchFailure(state.reason))return false;
  write({...state,manualReview:false,reason:"",retryAt:0,failures:0,checkedAt:clock()});
  return true;
 }
 return {snapshot,recordFailure,markAttempt,requireConnection,acknowledgeReview};
}
const safety=createDispatchSafety();
export const getDispatchHealth=()=>safety.snapshot();
export const suspendAfterUncertain=reason=>safety.recordFailure(reason);
export const markDispatchAttempt=now=>safety.markAttempt(now);
export const acknowledgeDispatchReview=options=>safety.acknowledgeReview(options);
export async function requireDispatchConnection(){
 if(process.env.OPENWA_WEBHOOK_SECRET&&await restrictionActive(prisma,commercialAccountId(),openwaConnectionId())){console.warn("[OpenWA] Restrição da conta registrada; disparo bloqueado.");return false;}
 return safety.requireConnection();
}
