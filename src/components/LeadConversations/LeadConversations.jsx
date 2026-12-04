"use client";
import {useEffect,useState} from "react";
import s from "./LeadConversations.module.css";
export default function LeadConversations({leadId}){
 const [events,setEvents]=useState([]),[error,setError]=useState(""),[loading,setLoading]=useState(true);
 useEffect(()=>{let active=true;async function refresh(){try{const r=await fetch("/api/whatsapp/conversations?leadId="+encodeURIComponent(leadId),{cache:"no-store"}),d=await r.json();if(!r.ok)throw Error(d.error);if(active){setEvents(d.events);setError("")}}catch{if(active)setError("Não foi possível consultar as conversas.")}finally{if(active)setLoading(false)}}refresh();const timer=setInterval(refresh,10000);return()=>{active=false;clearInterval(timer)}},[leadId]);
 return <section className={s.panel}><h2>Conversas WhatsApp</h2><p>Eventos comerciais registrados desde a ativação do webhook. Histórico anterior pode estar incompleto.</p>{error&&<p role="alert">{error}</p>}{loading?<p>Carregando…</p>:!events.length?<p>Nenhum evento registrado para este lead.</p>:events.map(e=><article key={e.id} className={e.direction==="out"?s.out:s.message}><small>{e.direction==="in"?"Recebida":e.direction==="out"?"Enviada":e.event} · {new Date(e.occurredAt).toLocaleString("pt-BR")}</small>{e.body&&<p>{e.body}</p>}{e.detail&&<small>{e.detail}</small>}</article>)}</section>
}
