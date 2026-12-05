"use client";
import {useEffect,useState} from "react";
import s from "./ConversationRecovery.module.css";
const endpoint="/api/whatsapp/conversations/recovery";
function localDateTime(){
 const now=new Date();return new Date(now.getTime()-now.getTimezoneOffset()*60000).toISOString().slice(0,19);
}
export default function ConversationRecovery({leadId="",onChanged}){
 const [status,setStatus]=useState(null),[from,setFrom]=useState(""),[to,setTo]=useState(""),[busy,setBusy]=useState(false),[notice,setNotice]=useState(""),[error,setError]=useState(""),[direction,setDirection]=useState("in"),[body,setBody]=useState(""),[date,setDate]=useState(""),[confirmed,setConfirmed]=useState(false);
 async function refresh(){const r=await fetch(endpoint+(leadId?"?leadId="+encodeURIComponent(leadId):""),{cache:"no-store"});const d=await r.json();if(r.ok)setStatus(d);}
 useEffect(()=>{setDate(localDateTime());refresh().catch(()=>{});},[leadId]);
 async function act(action,extra={}){
  setBusy(true);setError("");setNotice("");
  try{
   const r=await fetch(endpoint,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action,leadId,...extra})}),d=await r.json();
   if(action==="sync"&&typeof d.stored==="number"){
    setNotice(d.stored+" mensagens novas · "+d.duplicates+" já registradas · "+d.ignored+" ignoradas"+(d.unknown?" · "+d.unknown+" registros sem data no arquivo":"")+".");
    if(d.ignoredReasons&&Object.keys(d.ignoredReasons).length)setNotice(v=>v+" Motivos: "+Object.entries(d.ignoredReasons).map(([reason,count])=>reason+": "+count).join(" · "));
    await refresh();onChanged?.();
   }
   if(!r.ok)throw Error(d.error||"Não foi possível concluir.");
   if(action==="manual"){setNotice(d.duplicate?"Mensagem já registrada.":"Mensagem registrada; nenhum envio realizado.");setBody("");setDate(localDateTime());onChanged?.();}
   if(action==="verify"){setNotice("Conferência registrada até "+new Date(d.expiresAt).toLocaleTimeString("pt-BR")+". Não envia nem aprova mensagens.");setConfirmed(false);}
  }catch(e){setError(e.message)}finally{setBusy(false)}
 }
 return <section className={s.panel} aria-label="Recuperação de conversas">
  <h3>{leadId?"Atualizar esta conversa":"Atualizar todas as conversas"}</h3>
  <p>Busca incremental no arquivo do OpenWA, sem baixar mídias. Não comprova ausência de resposta.</p>
  <p>Última leitura concluída do arquivo: {status?.lastCompletedAt?new Date(status.lastCompletedAt).toLocaleString("pt-BR"):"Ainda não realizada"}</p>
  {status?.cursorAt&&<p>Próxima leitura incremental a partir de: {new Date(status.cursorAt).toLocaleString("pt-BR")} (com margem de 5 minutos).</p>}
  <label>Data inicial opcional (primeira busca: 7 dias)<input type="datetime-local" value={from} onChange={e=>setFrom(e.target.value)}/></label>
  <label>Data final opcional (padrão: agora)<input type="datetime-local" value={to} onChange={e=>setTo(e.target.value)}/></label>
  <button disabled={busy} type="button" onClick={()=>act("sync",{from:from?new Date(from).toISOString():"",to:to?new Date(to).toISOString():""})}>{busy?"Processando…":leadId?"Atualizar esta conversa":"Atualizar todas as conversas"}</button>
  {leadId&&<details><summary>Registrar mensagem manualmente</summary><form className={s.form} onSubmit={e=>{e.preventDefault();act("manual",{direction,body,occurredAt:new Date(date).toISOString()})}}>
   <label>Direção<select value={direction} onChange={e=>setDirection(e.target.value)}><option value="in">Recebida do lead</option><option value="out">Enviada por mim</option></select></label>
   <label>Data e hora reais<input type="datetime-local" step="1" required value={date} onChange={e=>setDate(e.target.value)}/></label>
   <label>Mensagem<textarea required maxLength={4000} rows={4} value={body} onChange={e=>setBody(e.target.value)} placeholder="Cole o texto exato da conversa."/></label>
   <button type="submit" disabled={busy||!body.trim()||!date}>Registrar mensagem</button>
  </form></details>}
  {leadId&&<details><summary>Conferência para acompanhamento</summary><div className={s.form}><p>Se não houver resposta, confira a conversa no celular desde o primeiro envio confirmado e registre todas as mensagens faltantes. A conferência vale por dois minutos e não autoriza envio por si só.</p><label className={s.check}><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>Conferi a conversa completa no WhatsApp e registrei as mensagens faltantes.</label><button type="button" disabled={busy||!confirmed} onClick={()=>act("verify",{confirmed:true})}>Confirmar conferência</button></div></details>}
  {notice&&<p role="status">{notice}</p>}{error&&<p className={s.error} role="alert">{error}</p>}
 </section>;
}
