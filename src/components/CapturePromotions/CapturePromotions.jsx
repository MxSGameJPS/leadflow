"use client";
import {useEffect,useRef,useState} from "react";
import s from "./CapturePromotions.module.css";

const empty={name:"",startsAt:"",endsAt:"",mechanics:"",enabled:true};
const labels={active:"Ativa",scheduled:"Programada",expired:"Encerrada",paused:"Pausada"};
const date=value=>value.split("-").reverse().join("/");
export default function CapturePromotions(){
 const [rows,setRows]=useState([]),[form,setForm]=useState(empty),[busy,setBusy]=useState(false),[error,setError]=useState(""),[loaded,setLoaded]=useState(false);
 const dialog=useRef(null);
 async function refresh(){
  try{
   const response=await fetch("/api/capture/promotions",{cache:"no-store"}),data=await response.json();
   if(!response.ok)throw Error(data.error||"Não foi possível consultar as promoções.");
   setRows(data.promotions);setLoaded(true);
  }catch(error){setError(error.message)}
 }
 useEffect(()=>{refresh();const timer=setInterval(refresh,30000);return ()=>clearInterval(timer)},[]);
 function open(promotion=empty){setForm({...promotion});setError("");dialog.current?.showModal()}
 function update(key,value){setForm(current=>({...current,[key]:value}))}
 async function save(event){
  event.preventDefault();setBusy(true);setError("");
  try{
   const response=await fetch("/api/capture/promotions",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(form)}),data=await response.json();
   if(!response.ok)throw Error(data.error||"Não foi possível salvar.");
   setRows(data.promotions);dialog.current?.close();
   window.dispatchEvent(new Event("leadflow:capture-control-changed"));
  }catch(error){setError(error.message)}finally{setBusy(false)}
 }
 return <section className={s.section} aria-label="Promoções comerciais">
  <div className={s.heading}><div><h3>Promoções</h3><small>Cadastre ofertas para os primeiros contatos da Captação.</small></div><button type="button" onClick={()=>open()} disabled={!loaded}>+ Nova promoção</button></div>
  {!loaded&&!error&&<p>Consultando promoções...</p>}
  {loaded&&!rows.length&&<p>Nenhuma promoção cadastrada.</p>}
  <div className={s.list}>{[...rows].sort((a,b)=>b.startsAt.localeCompare(a.startsAt)).map(p=><article className={s.item} key={p.id}>
   <div className={s.heading}><strong>{p.name}</strong><span className={s.status} data-state={p.status}>{labels[p.status]}</span></div>
   <small>{date(p.startsAt)} a {date(p.endsAt)}</small><p className={s.mechanics}>{p.mechanics}</p>
   <button type="button" onClick={()=>open(p)}>Gerenciar promoção</button>
  </article>)}</div>
  {error&&<p role="alert" className={s.error}>{error}</p>}
  <dialog ref={dialog} className={s.dialog} aria-labelledby="promotion-title" onCancel={e=>{if(busy)e.preventDefault();else setError("")}}>
   <form onSubmit={save} className={s.form}>
    <div className={s.heading}><h3 id="promotion-title">{form.id?"Editar promoção":"Nova promoção"}</h3><button type="button" aria-label="Fechar formulário" disabled={busy} onClick={()=>{dialog.current?.close();setError("")}}>Fechar</button></div>
    <label>Nome da promoção<input autoFocus required maxLength={100} value={form.name} onChange={e=>update("name",e.target.value)} placeholder="Ex.: Promoção de verão"/></label>
    <div className={s.dates}><label>Data de início<input type="date" required value={form.startsAt} onChange={e=>update("startsAt",e.target.value)}/></label><label>Data de vencimento<input type="date" required min={form.startsAt||undefined} value={form.endsAt} onChange={e=>update("endsAt",e.target.value)}/></label></div>
    <label>Mecânica da promoção<textarea required maxLength={650} rows={5} value={form.mechanics} onChange={e=>update("mechanics",e.target.value)} placeholder="Ex.: Landing page por R$ 350,00, sem mensalidade e com 30 dias de suporte."/></label>
    <small>{form.mechanics.length}/650 caracteres. Informe os valores, condições e benefícios exatamente como deverão aparecer na abordagem.</small>
    <label className={s.check}><input type="checkbox" checked={form.enabled} onChange={e=>update("enabled",e.target.checked)}/> Habilitar envio durante a vigência</label>
    <p className={s.note}>Aplica-se aos primeiros contatos já autorizados da fila regular e aos novos. Não autoriza contatos, não envia mensagens ao salvar e não altera a Recuperação. Apenas uma promoção pode estar habilitada por período.</p>
    {error&&<p role="alert" className={s.error}>{error}</p>}
    <div className={s.actions}><button type="button" disabled={busy} onClick={()=>{dialog.current?.close();setError("")}}>Cancelar</button><button type="submit" disabled={busy}>{busy?"Salvando...":"Salvar promoção"}</button></div>
   </form>
  </dialog>
 </section>
}
