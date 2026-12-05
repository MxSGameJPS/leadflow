import {normalizeCapturePhone} from "../capture/contactCorrection.js";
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

/** Match the current commercial contact field, not a guessed number or LID.
 * The original phone is considered only when no WhatsApp is registered.
 * A duplicate phone is deliberately ambiguous. */
export function findCRMPhoneMatches(leads,chatId){
 const phone=canonicalChat(chatId);
 if(!phone.endsWith("@c.us"))return [];
 return [...new Set(leads.filter(lead=>{
  if(typeof lead.id!=="string"||!lead.id)return false;
  const value=typeof lead.whatsapp==="string"&&lead.whatsapp.trim()?lead.whatsapp:lead.phone;
  const normalized=normalizeCapturePhone(value);
  return normalized!==null&&normalized+"@c.us"===phone;
 }).map(lead=>lead.id))];
}

// Local read-only inventory. No inference between distinct telephone numbers or LIDs.
export function findMappingConflicts({approvals=[],links=[],recovery=[],leads=[]}={}){
 const groups=new Map();
 function group(chatId){
  const chat=canonicalChat(chatId);
  if(!chat)return null;
  if(!groups.has(chat))groups.set(chat,{chat,capture:new Set(),links:new Set(),crm:new Set(),recovery:0});
  return groups.get(chat);
 }
 for(const row of approvals){const g=group(row.chatId);if(g&&row.leadId)g.capture.add(row.leadId);}
 for(const row of links){const g=group(row.chatId);if(g&&row.leadId)g.links.add(row.leadId);}
 for(const row of recovery){const g=group(row.chatId);if(g)g.recovery++;}
 for(const lead of leads){
  const phone=normalizeCapturePhone(typeof lead.whatsapp==="string"&&lead.whatsapp.trim()?lead.whatsapp:lead.phone);
  if(phone&&lead.id)group(phone+"@c.us").crm.add(lead.id);
 }
 return [...groups.values()].filter(g=>new Set([...g.capture,...g.links,...g.crm]).size>1||g.recovery>1).map(g=>({
  kind:g.chat.endsWith("@lid")?"lid":"phone",
  captureLeadIds:[...g.capture],linkedLeadIds:[...g.links],crmLeadIds:[...g.crm],recoveryRows:g.recovery,
  distinctLeads:new Set([...g.capture,...g.links,...g.crm]).size
 }));
}
