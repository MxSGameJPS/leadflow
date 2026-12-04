"use client";
import {useEffect,useState} from "react";
import {canEditCapturePhone,isNumberError,canRequeueAfterPhoneEdit,needsPreviousSendConfirmation,normalizeCapturePhone} from "../../services/capture/contactCorrection.js";
import {captureErrorReason} from "../../services/capture/crmStatus.js";
import s from "./CaptureApproval.module.css";
import {CAPTURE_APPROACHES,captureApproachForLead,buildCaptureMessage} from "../../services/capture/approaches.js";
import {scoreCaptureLead} from "../../services/capture/prioritization.js";
export default function CaptureApproval({lead,initialMessage,onContactSaved,onReapproved}){
 const qualification=scoreCaptureLead(lead);
 const [approachVariant,setApproachVariant]=useState(()=>captureApproachForLead(lead));
 const [message,setMessage]=useState("");
 const [reviewFailure,setReviewFailure]=useState(null);
 const [whatsapp,setWhatsapp]=useState(lead.whatsapp||lead.phone||"");
 const [approval,setApproval]=useState(null);
 const [confirmed,setConfirmed]=useState(false);
 const [busy,setBusy]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
 const [loaded,setLoaded]=useState(false),[campaignActive,setCampaignActive]=useState(false);
 async function load(){
  setBusy(true);setError("");
  try{
   const r=await fetch("/api/capture/lead?leadId="+encodeURIComponent(lead.id),{cache:"no-store"}),d=await r.json();
   if(!r.ok)throw Error(d.error||"Erro ao consultar autorização");
   setConfirmed(false);setReviewFailure(null);setApproval(d.approval);setCampaignActive(d.campaignActive===true);if(d.approval?.messageText)setMessage(d.approval.messageText);else if(d.campaignActive===true){setApproachVariant("black_friday");setMessage(buildCaptureMessage(lead,"black_friday"));}else{setMessage("");setApproachVariant(captureApproachForLead(lead));}if(d.approval?.approachVariant&&CAPTURE_APPROACHES.some(a=>a.id===d.approval.approachVariant))setApproachVariant(d.approval.approachVariant);setLoaded(true);
  }catch(e){setError(e.message)}finally{setBusy(false)}
 }
 useEffect(()=>{load()},[lead.id]);
 const numberError=isNumberError(approval?.status);
 const phoneLocked=!canEditCapturePhone(approval?.status);
 const approvalLocked=["approved","sending","sent","uncertain"].includes(approval?.status);
 const numberSaved=normalizeCapturePhone(whatsapp)!==null&&normalizeCapturePhone(whatsapp)===normalizeCapturePhone(lead.whatsapp);
 async function generate(){
  if(!loaded){setError("Consulte a situação antes de gerar.");return}
  setBusy(true);setConfirmed(false);setError("");setNotice("");setReviewFailure(null);
  setMessage("");
  try{
   const res=await fetch("/api/capture/generate",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({leadId:lead.id,approachVariant})});const data=await res.json();
   if(!res.ok){if(data.review)setReviewFailure({review:data.review,attempts:data.attempts||[],audit:data.audit||[]});throw Error(data.error||"Não foi possível gerar a mensagem")}
   setMessage(data.message);setNotice(data.source==="ia"?"Mensagem revisada pelos especialistas. "+(data.audit||[]).map(a=>a.model).join(" → ")+". Revise antes da aprovação.":"Mensagem de campanha preparada. Revise antes da aprovação.");
  }catch(e){setError(e.message)}finally{setBusy(false)}
 }
 async function act(action){
  if(!loaded){setError("Clique primeiro em 'Consultar situação'.");return}
  if(action==="approve"&&(!message.trim()||!confirmed||reviewFailure)){setError("Prepare uma mensagem aprovada ou escreva uma nova para revisão manual.");return;}
  if(action!=="save_phone"&&!confirm(action==="repair_number"?"Autorizar novo envio ao número corrigido? Será preparada uma mensagem convencional atualizada, respeitando a fila.":action==="approve"?"Confirmar aprovação individual desta abordagem? Não haverá envio imediato.":"Rejeitar a primeira abordagem?"))return;
  const needsConfirmation=action==="save_phone"&&needsPreviousSendConfirmation(approval,whatsapp);
  const confirmedNotSent=needsConfirmation&&window.confirm("Confirma que conferiu o WhatsApp e a mensagem anterior NÃO foi enviada? O número corrigido voltará à fila se elegível.");
  if(needsConfirmation&&!confirmedNotSent)return;
  setBusy(true);setError("");setNotice("");
  try{
   const r=await fetch("/api/capture/lead",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({leadId:lead.id,action,messageText:message,confirmed,whatsapp,approachVariant,confirmedNotSent})}),d=await r.json();
   if(!r.ok)throw Error(d.error||"Falha ao registrar");
   if(d.approval){setApproval(d.approval);if((action==="repair_number"||d.requeued)&&d.approval.messageText)setMessage(d.approval.messageText);}
   if(d.whatsapp){setWhatsapp(d.whatsapp);onContactSaved?.(d.whatsapp)}
   if(action==="save_phone")setConfirmed(false);
   if(action==="repair_number"||action==="approve"||d.requeued)onReapproved?.();
   setNotice(d.notice||"Decisão salva.");
  }catch(e){setError(e.message)}finally{setBusy(false)}
 }
 return <section className={s.card}><h2>Agente de Captação — primeiro contato</h2>
 <p>Nova abordagem preparada na ficha do lead. Você revisa e autoriza individualmente. Não utiliza a fila de Recuperação.</p>
 {campaignActive&&<p role="status"><strong>Black Friday ativa:</strong> R$ 500 com prévia gratuita. Revise o texto e autorize individualmente.</p>}
 <div role="note"><strong>Avaliação preliminar: {qualification.score}/100 · {qualification.confidence}</strong><p>{qualification.reasons.join(" ")||"Sem evidência comercial registrada."}</p>{qualification.warnings.length>0&&<p>Antes de aprovar: {qualification.warnings.join(" ")}</p>}<small>A pontuação não comprova necessidade ou interesse. Verifique histórico e destinatário antes de qualquer contato.</small></div>
 <p><strong>Empresa:</strong> {lead.name} · <strong>Telefone disponível:</strong> {lead.whatsapp||lead.phone||"Não informado"}. O contato será aprovado usando esse número, com possibilidade de correção antes do envio.</p>
 <label>Número para o primeiro contato <input className={s.phone} type="tel" value={whatsapp} onChange={e=>setWhatsapp(e.target.value)} disabled={busy||!loaded||phoneLocked} placeholder="Ex.: 51999998888"/></label>
 <p>Usamos o número comercial encontrado no cadastro como candidato. Um telefone válido não garante que tenha WhatsApp; confira o destinatário e autorize apenas se o contato for apropriado. Se houver falha ou resultado incerto, será necessária revisão antes de qualquer repetição.</p>
 <button type="button" disabled={busy||!loaded||phoneLocked||!normalizeCapturePhone(whatsapp)} onClick={()=>act("save_phone")}>Salvar WhatsApp na ficha</button>
 <button type="button" disabled={busy} onClick={load}>Consultar situação</button>
 {loaded&&<p role="status">Situação: <strong>{({invalid_number:"Erro — número inválido",number_review:"Erro — número pendente",approval_error:"Erro na aprovação",message_review:"Mensagem em revisão",approved:"Aprovada — aguardando despacho (Captação exige ativação específica)",rejected:"Rejeitada",draft:"Rascunho",sending:"Enviando",sent:"Enviada",uncertain:"Envio incerto"})[approval?.status]||"Não avaliada"}</strong></p>}
 {canRequeueAfterPhoneEdit(approval?.status)&&<p role="status">{captureErrorReason(approval)} Corrija e salve o WhatsApp para retornar à fila, se elegível.{approval?.status==="uncertain"?" Será necessária a conferência do envio anterior.":""}</p>}
 <label>Abordagem comercial <select disabled={busy||!loaded||approvalLocked||numberError} value={approachVariant} onChange={e=>{const variant=e.target.value;setApproachVariant(variant);setConfirmed(false);setReviewFailure(null);setError("");setNotice("");setMessage(variant==="black_friday"?buildCaptureMessage(lead,variant):"")}}>{CAPTURE_APPROACHES.map(item=><option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
 <small>Abordagens são distribuídas de forma estável por lead. A variante escolhida fica registrada para comparar taxas de resposta e conversão.</small>
 <button type="button" disabled={busy||!loaded||approvalLocked||numberError} onClick={generate}>{busy?"Gerando...":"Personalizar mensagem com IA"}</button>
 <label>Mensagem de primeiro contato <textarea rows={7} disabled={busy||!loaded||approvalLocked||numberError} value={message} placeholder="Gere uma mensagem com os especialistas ou escreva uma abordagem para revisão manual." onChange={e=>{setMessage(e.target.value);setConfirmed(false);if(!reviewFailure||reviewFailure.review.decision!=="reject")setReviewFailure(null);setNotice("Texto em revisão manual.");}}/></label>
 <label className={s.check}><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/> Confirmo que revisei o destinatário, a mensagem e a base apropriada para este contato.</label>
 <div className={s.actions}>{numberError?<button type="button" disabled={busy||!loaded||!confirmed||!numberSaved||normalizeCapturePhone(whatsapp)+"@c.us"===approval.chatId} onClick={()=>act("repair_number")}>Reaprovar número corrigido</button>:<button type="button" disabled={busy||!loaded||!confirmed||approvalLocked||!message.trim()||!!reviewFailure} onClick={()=>act("approve")}>Aprovar primeiro contato</button>}<button type="button" disabled={busy||approval?.status==="approved"||approval?.status==="sent"} onClick={()=>act("reject")}>Rejeitar</button></div>
 {error&&<p role="alert">{error}</p>}{reviewFailure&&<div role="status"><strong>{reviewFailure.review.source==="local"?"Validação local":"Revisor comercial"} — {reviewFailure.review.decision==="reject"?"Bloqueio substantivo":"Revisão necessária"}</strong><ul>{reviewFailure.review.reasons.map((reason,i)=><li key={i}>{reason}</li>)}</ul><details><summary>Ver tentativas e modelos utilizados</summary>{reviewFailure.attempts.map(attempt=><div key={attempt.attempt}><strong>Tentativa {attempt.attempt} · {attempt.source} · {attempt.decision}</strong><p>{attempt.message}</p><ul>{attempt.reasons.map((reason,i)=><li key={i}>{reason}</li>)}</ul></div>)}<p>{reviewFailure.audit.map(a=>a.model).join(" → ")}</p></details><small>Nenhum texto reprovado foi colocado no campo de aprovação.</small></div>}{notice&&<p role="status">{notice}</p>}
 <p><a href="/captacao">Acompanhar este atendimento na Central de Captação →</a></p><small>As mensagens aprovadas são processadas pelo worker somente quando LEADFLOW_CAPTURE_AUTO_SEND=true. O padrão é desligado. Captação e Recuperação mantêm suas cotas próprias e o expediente configurado.</small>
 </section>;
}
