import s from "./CaptureReplyInbox.module.css";

const labels={
 pending_reply:"Resposta pendente",
 manual_or_external:"Atendimento manual ou externo",
 do_not_contact:"Não contatar",
 waiting_reply:"Aguardando resposta",
 needs_review:"Revisão necessária",
 history_unverified:"Histórico inconclusivo",
 not_checked:"Ainda não consultado",
};
const priority={pending_reply:0,needs_review:1,history_unverified:2,do_not_contact:3,manual_or_external:4,waiting_reply:5,not_checked:6};
const date=value=>value?new Date(value).toLocaleString("pt-BR",{timeZone:"America/Sao_Paulo"}):"—";

export default function CaptureReplyInbox({inbox,names={},unavailable=false}){
 const {counts,items,total}=inbox;
 const visible=items.filter(item=>item.status!=="waiting_reply"&&item.status!=="not_checked").sort((a,b)=>(priority[a.status]-priority[b.status])||String(b.replyAt||b.checkedAt).localeCompare(String(a.replyAt||a.checkedAt))).slice(0,20);
 return <section className={s.section} aria-labelledby="capture-reply-inbox">
  <div className={s.header}><div><h2 id="capture-reply-inbox">Central de respostas da captação</h2><p>Monitoramento independente dos primeiros envios. Nenhuma resposta automática é enviada nesta etapa.</p></div><a className={s.refresh} href="/captacao">Atualizar painel</a></div>
  {unavailable&&<p role="alert">Registro local de monitoramento indisponível. Não presuma ausência de resposta.</p>}
  <div className={s.metrics}>{Object.entries(labels).map(([key,label])=><div className={s.metric} key={key}><strong>{counts[key]||0}</strong><span>{label}</span></div>)}</div>
  <p className={s.note}>{total} primeiros contatos enviados · {counts.stale||0} verificações com mais de 10 minutos. Os estados são observações do histórico, não confirmações em tempo real.</p>
  {visible.length?<div className={s.list}>{visible.map(item=><article className={s.row} key={item.leadId}><div><strong>{names[item.leadId]||"Lead cadastrado"}</strong><p>Última consulta: {date(item.checkedAt)}{item.replyAt?" · Resposta: "+date(item.replyAt):""}</p></div><span className={s.status}>{labels[item.status]}{item.stale?" · Desatualizado":""}</span><a href={"/crm/"+encodeURIComponent(item.leadId)}>Abrir CRM</a></article>)}</div>:<p className={s.note}>Nenhum atendimento identificado nesta visão. Aguarde novas consultas do monitor ou revise as conversas manualmente.</p>}
  {items.filter(item=>item.status!=="waiting_reply"&&item.status!=="not_checked").length>20&&<p className={s.note}>Exibindo até 20 registros prioritários; os totais incluem todos os contatos enviados.</p>}
 </section>;
}
