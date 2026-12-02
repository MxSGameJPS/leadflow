"use client";
import {useEffect,useState} from "react";
import {canEditCapturePhone,isNumberError,normalizeCapturePhone} from "../../services/capture/contactCorrection.js";
import s from "./WhatsAppContactEditor.module.css";
export default function WhatsAppContactEditor({lead,onSaved}){
 const [phone,setPhone]=useState(lead.whatsapp||lead.phone||"");
 const [approval,setApproval]=useState(null),[loaded,setLoaded]=useState(false);
 const [busy,setBusy]=useState(false),[notice,setNotice]=useState(""),[error,setError]=useState("");
 useEffect(()=>{let active=true;setLoaded(false);setError("");setPhone(lead.whatsapp||lead.phone||"");
  fetch("/api/capture/lead?leadId="+encodeURIComponent(lead.id),{cache:"no-store"}).then(async res=>{const data=await res.json();if(!res.ok)throw Error(data.error||"Não foi possível consultar a situação.");if(active){setApproval(data.approval);setLoaded(true)}}).catch(e=>{if(active)setError(e.message)});
  return ()=>{active=false};
 },[lead.id,lead.whatsapp,lead.phone]);
 async function save(event){
  event.preventDefault();setBusy(true);setNotice("");setError("");
  try{const res=await fetch("/api/capture/lead",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({leadId:lead.id,action:"save_phone",whatsapp:phone})});const data=await res.json();if(!res.ok)throw Error(data.error||"Não foi possível salvar.");
   setPhone(data.whatsapp);setApproval(data.approval);onSaved?.(data.whatsapp);setNotice(data.notice);
  }catch(e){setError(e.message)}finally{setBusy(false)}
 }
 const locked=loaded&&!canEditCapturePhone(approval?.status);
 return <form className={s.form} onSubmit={save}>
  <label className={s.label}>WhatsApp do lead<input type="tel" autoComplete="tel" value={phone} onChange={e=>setPhone(e.target.value)} disabled={busy||!loaded||locked} placeholder="(51) 99999-8888"/></label>
  <button type="submit" disabled={busy||!loaded||locked||!normalizeCapturePhone(phone)}>{busy?"Salvando...":"Salvar WhatsApp"}</button>
  {locked&&<p>Destinatário com autorização ativa ou histórico de envio; edição protegida.</p>}
  {isNumberError(approval?.status)&&<p>Corrija o número aqui. Depois, use a aba Captação para reaprovar o contato.</p>}
  {error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}
 </form>
}
