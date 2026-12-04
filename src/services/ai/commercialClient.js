import {COMMERCIAL_ROLES,OMNIROUTE_BASE} from "./commercialRoles.js";
import {loadCommercialSpecialists,saveCommercialSpecialists} from "./configStore.js";
export function parseSpecialistJSON(value){
 if(typeof value!=="string"||value.length>50000)throw Error("Resposta IA inválida.");
 const clean=value.trim().replace(/^\x60{3}(?:json)?\s*\n?/i,"").replace(/\s*\x60{3}$/,"").trim();
 const obj=JSON.parse(clean);
 if(!obj||typeof obj!=="object"||Array.isArray(obj))throw Error("Especialista deve retornar objeto JSON.");
 return obj;
}
async function settings(){
 const saved=await loadCommercialSpecialists();
 const keys=Object.fromEntries(COMMERCIAL_ROLES.map(role=>[role.id,String(process.env["LEADFLOW_AI_"+role.id.toUpperCase()+"_API_KEY"]||saved.keys?.[role.id]||"").trim()]));
 return {keys};
}
export async function specialistStatus(){
 const {keys}=await settings();
 return COMMERCIAL_ROLES.map(role=>({...role,configured:!!keys[role.id]}));
}
export async function configureSpecialists(input){
 const old=await loadCommercialSpecialists(),keys={...old.keys};
 for(const role of COMMERCIAL_ROLES){
  const value=input?.[role.id];
  if(typeof value==="string"&&value.trim()){
   if(value.length>4096||/\s/.test(value.trim()))throw Error("Formato de chave inválido: "+role.label);
   keys[role.id]=value.trim();
  }
 }
 await saveCommercialSpecialists({keys});
 return specialistStatus();
}
export class SpecialistError extends Error{
 constructor(role,message,{retryable=true}={}){super(role+": "+message);this.name="SpecialistError";this.retryable=retryable;}
}
export async function callSpecialist(roleId,{system,payload,maxTokens=1600},{request=fetch,config,timeoutMs=90000}={}){
 const role=COMMERCIAL_ROLES.find(x=>x.id===roleId);
 if(!role)throw Error("Especialista desconhecido.");
 const {keys}=config||await settings();
 if(!keys[roleId])throw new SpecialistError(role.label,"chave não configurada.");
 const started=Date.now();
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeoutMs);
 try{
  const response=await request(OMNIROUTE_BASE+"/chat/completions",{method:"POST",headers:{Authorization:"Bearer "+keys[roleId],"Content-Type":"application/json",Accept:"application/json","x-omniroute-no-memory":"true"},body:JSON.stringify({model:role.model,messages:[{role:"system",content:system},{role:"user",content:JSON.stringify(payload)}],max_tokens:maxTokens,stream:false}),signal:controller.signal,cache:"no-store",redirect:"error"});
  if(!response.ok)throw new SpecialistError(role.label,"OmniRoute HTTP "+response.status);
  const result=await response.json();
  if(typeof result.model!=="string"||!result.model.trim())throw Error("Modelo executado não informado.");
  const data=parseSpecialistJSON(result.choices?.[0]?.message?.content);
  return {data,audit:{role:roleId,combo:role.model,model:result.model.slice(0,200),elapsedMs:Date.now()-started}};
 }catch(error){if(error instanceof SpecialistError)throw error;throw new SpecialistError(role.label,"falha de transporte ou resposta JSON inválida.")}
 finally{clearTimeout(timer)}
}
export async function testSpecialist(id){
 const result=await callSpecialist(id,{system:'Retorne somente JSON {"ok":true}.',payload:{test:true},maxTokens:256});
 if(result.data.ok!==true)throw Error("O especialista não retornou o contrato esperado.");
 return result.audit;
}
