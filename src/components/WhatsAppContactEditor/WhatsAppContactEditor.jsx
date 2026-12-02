"use client";
import {useEffect,useState} from "react";
import {canEditCapturePhone,canRequeueAfterPhoneEdit,needsPreviousSendConfirmation,normalizeCapturePhone} from "../../services/capture/contactCorrection.js";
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
  event.preventDefault();
  const needsConfirmation=needsPreviousSendConfirmation(approval,phone);
  const confirmedNotSent=needsConfirmation&&window.confirm("Confira a conversa anterior no WhatsApp. Confirma que a mensagem anterior NÃO foi enviada e autoriza o contato com o número corrigido?");
  if(needsConfirmation&&!confirmedNotSent)return;
  setBusy(true);setNotice("");setError("");
  try{const res=await fetch("/api/capture/lead",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({leadId:lead.id,action:"save_phone",whatsapp:phone,confirmedNotSent})});const data=await res.json();if(!res.ok)throw Error(data.error||"Não foi possível salvar.");
   setPhone(data.whatsapp);setApproval(data.approval);onSaved?.(data.whatsapp,data.requeued===true);setNotice(data.notice);
  }catch(e){setError(e.message)}finally{setBusy(false)}
 }
 const locked=loaded&&!canEditCapturePhone(approval?.status);
 return <form className={s.form} onSubmit={save}>
  <label className={s.label}>WhatsApp do lead<input type="tel" autoComplete="tel" value={phone} onChange={e=>setPhone(e.target.value)} disabled={busy||!loaded||locked} placeholder="(51) 99999-8888"/></label>
  <button type="submit" disabled={busy||!loaded||locked||!normalizeCapturePhone(phone)}>{busy?"Salvando...":"Salvar WhatsApp"}</button>
  {locked&&<p>Destinatário com autorização ativa ou envio em andamento; edição protegida.</p>}
  {canRequeueAfterPhoneEdit(approval?.status)&&<p>Corrija e salve o número. O lead elegível retornará automaticamente à fila.{approval?.status==="uncertain"?" Confirme antes que a mensagem anterior não foi enviada.":""}</p>}
  {approval?.status==="sent"&&<p>Alterar o cadastro não modifica o histórico nem autoriza outro primeiro contato.</p>}
  {error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}
 </form>
}
