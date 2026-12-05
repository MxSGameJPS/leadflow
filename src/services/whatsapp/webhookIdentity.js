import {canonicalChat} from "./webhookSecurity.js";
import {openwaConnectionId} from "./accountIdentity.js";
// A LID is an opaque privacy identifier, not a telephone number. Only the
// authenticated gateway's explicit mapping can establish the equivalent phone.
export async function resolveWebhookPhone(chatId,{request=fetch,settings}={}){
 const lid=canonicalChat(chatId);
 if(!lid.endsWith("@lid"))return {phone:"",reason:"not_lid"};
 try{
  const config=settings||{base:process.env.OPENWA_URL?.trim().replace(/\/+$/,""),key:process.env.OPENWA_API_KEY?.trim(),sessionId:openwaConnectionId()};
  if(!config.base||!config.key||!config.sessionId)return {phone:"",reason:"lid_config_missing"};
  const res=await request(config.base+"/api/sessions/"+encodeURIComponent(config.sessionId)+"/contacts/"+encodeURIComponent(lid)+"/phone",{headers:{"X-API-Key":config.key,Accept:"application/json"},signal:AbortSignal.timeout(4500),cache:"no-store",redirect:"error"});
  if(!res.ok)return {phone:"",reason:"lid_http_"+res.status};
  const data=await res.json();
  if(data?.contactId!==lid||typeof data.phone!=="string"||!/^\d{10,15}$/.test(data.phone))return {phone:"",reason:"lid_unresolved"};
  return {phone:data.phone+"@c.us",reason:"lid_resolved"};
 }catch{return {phone:"",reason:"lid_lookup_failed"}}
}
