"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {applyCaptureRecord,isCaptureError,captureErrorReason} from "../../services/capture/crmStatus.js";
import { STAGES, STAGE_IDS } from "../../services/leads/stages.js";
import {
  createLeadAction,
  deleteLeadAction,
  deleteLeadsAction,
  moveStageAction,
  recordContactAction,
} from "../../app/actions/leads.js";
import s from "./CRMBoard.module.css";
import {folderKey,nicheKey,nicheLabel,groupNiches} from "../../services/leads/crmFolders.js";

const STAGE_COLOR = {
  novo: "#8b949e",
  erro: "#ef4444",
  contatado: "#1473e6",
  sem_resposta: "#f59e0b",
  com_resposta: "#0ea5a5",
  proposta: "#6d5ce7",
  proposta_rejeitada: "#ef4444",
  negociacao: "#f2760c",
  ganho: "#22c55e",
  perdido: "#ef4444",
};

const GRADE_LABEL = { A: "Quente", B: "Morno", C: "Em análise", D: "Frio" };
const CLOSED_STAGES = new Set(["ganho", "perdido"]);

function BRL(value) { return new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 }).format(Number(value) || 0); }

function csvValue(value) {
  const raw = String(value ?? "");
  const text = /^[=+@\t\r]|^-\D/.test(raw) ? "'"+raw : raw;
  return /[;\n\r\"]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function normalizeFilterValue(value) {
  return folderKey(value);
}

function cityLabel(lead) {
  return String(lead?.city || "").trim() || "Sem cidade";
}

function cityKey(lead) {
  return normalizeFilterValue(cityLabel(lead)) || "__sem_cidade";
}

function isPossibleMobile(phone) {
  const digits = String(phone || "").replace(/\D/g, "");
  const local = digits.startsWith("55") ? digits.slice(2) : digits;
  return /^\d{2}9\d{8}$/.test(local);
}

function whatsappUrl(lead) {
  const raw = lead.whatsapp || (isPossibleMobile(lead.phone) ? lead.phone : "");
  let digits = String(raw || "").replace(/\D/g, "");
  if (!digits) return null;
  if (!digits.startsWith("55")) digits = `55${digits}`;
  return `https://wa.me/${digits}`;
}

function contactAgeDays(value) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  const now = new Date();
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const contactDay = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
  return Math.max(0, Math.floor((today - contactDay) / 86_400_000));
}

function lastContactLabel(lead) {
  const days = contactAgeDays(lead.lastContactAt);
  if (days == null) return "Nunca contatado";
  if (days === 0) return "Hoje";
  if (days === 1) return "Ontem";
  if (days <= 15) return `Há ${days} dias`;
  return new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric" }).format(new Date(lead.lastContactAt));
}

function matchesContactFilter(lead, filter) {
  if (filter === "all") return true;
  const days = contactAgeDays(lead.lastContactAt);
  if (filter === "never") return days == null;
  if (days == null) return false;
  if (filter === "today") return days === 0;
  if (filter === "1-3") return days >= 1 && days <= 3;
  if (filter === "4-7") return days >= 4 && days <= 7;
  if (filter === "8-15") return days >= 8 && days <= 15;
  if (filter === "16+") return days >= 16;
  return true;
}

function stageMeta(stageId) {
  return STAGES.find(stage => stage.id === stageId) || { id: stageId, label: stageId || "Etapa", sub: "" };
}

function todayKey() {
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, "0");
  const dd = String(now.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

function priorityReason(lead) {
  const today = todayKey();
  const age = contactAgeDays(lead.lastContactAt);

  if (lead.followUpAt && lead.followUpAt <= today && !CLOSED_STAGES.has(lead.stage)) {
    return { rank: 0, label: lead.followUpAt < today ? "Follow-up atrasado" : "Follow-up para hoje", kind: "danger" };
  }
  if (lead.stage === "com_resposta") {
    return { rank: 1, label: "Cliente respondeu — avançar", kind: "hot" };
  }
  if (lead.stage === "negociacao" || lead.stage === "proposta") {
    return { rank: 2, label: lead.stage === "negociacao" ? "Negociação ativa" : "Proposta em aberto", kind: "money" };
  }
  if (lead.landingStatus === "done" && lead.stage === "novo") {
    return { rank: 3, label: "Prévia pronta — ainda não enviada", kind: "preview" };
  }
  if (lead.grade === "A" && age == null && lead.stage === "novo") {
    return { rank: 4, label: "Lead quente sem primeiro contato", kind: "hot" };
  }
  if (lead.stage === "sem_resposta" && (age == null || age >= 2)) {
    return { rank: 5, label: age == null ? "Sem resposta registrada" : `Sem resposta há ${age} dias`, kind: "wait" };
  }
  return null;
}

function displayText(value){return String(value||"").replace(/\\\\n/g,"\n").replace(/\\n/g,"\n").trim()}

export default function CRMBoard({ initialLeads = [] }) {
  const router = useRouter();
  const [rawLeads, setLeads] = useState(initialLeads);
  const [view, setView] = useState("list");
  const [captureRecords,setCaptureRecords]=useState([]);
  const leads=useMemo(()=>{const byLead=new Map(captureRecords.map(record=>[record.leadId,record]));return rawLeads.map(lead=>applyCaptureRecord(lead,byLead.get(lead.id)))},[rawLeads,captureRecords]);
  const [captureIntakePaused,setCaptureIntakePaused]=useState(false);
  const [captureBusy,setCaptureBusy]=useState(false);
  const [captureResults,setCaptureResults]=useState([]);
  const [cityFolder, setCityFolder] = useState("all");
  const [stageFilter, setStageFilter] = useState("all");
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [activeLeadId, setActiveLeadId] = useState("");
  const [search, setSearch] = useState("");
  const [nicheFilter, setNicheFilter] = useState("all");
  const [gradeFilter, setGradeFilter] = useState("all");
  const [quick, setQuick] = useState("all");
  const [contactFilter, setContactFilter] = useState("all");
  const [sort, setSort] = useState("score");
  const [dragOver, setDragOver] = useState("");
  const [creating, setCreating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [notice, setNotice] = useState("");
  const [noticeKind, setNoticeKind] = useState("error");
  const [boardScrollWidth, setBoardScrollWidth] = useState(0);
  const boardRef = useRef(null);
  const topScrollRef = useRef(null);
  const [form, setForm] = useState({ name: "", segment: "", city: "", location: "", phone: "" });

  useEffect(() => {
    setLeads(initialLeads);
    const availableIds = new Set(initialLeads.map(lead => lead.id));
    setSelectedIds(current => new Set([...current].filter(id => availableIds.has(id))));
    setActiveLeadId(current => current && availableIds.has(current) ? current : "");
  }, [initialLeads]);

  useEffect(() => {
    const savedCity = window.localStorage.getItem("leadflow_crm_city_folder");
    const savedView = window.localStorage.getItem("leadflow_crm_view");
    if (savedCity) setCityFolder(savedCity);
    if (["list", "today", "pipeline", "approved", "error"].includes(savedView)) setView(savedView);
  }, []);

  const cityFolders = useMemo(() => {
    const grouped = new Map();
    for (const lead of leads) {
      const key = cityKey(lead);
      const label = cityLabel(lead);
      const current = grouped.get(key);
      if (current) {
        current.count += 1;
        if (lead.grade === "A") current.hot += 1;
        if (["proposta", "negociacao"].includes(lead.stage)) current.pipeline += 1;
      } else {
        grouped.set(key, {
          key,
          label,
          count: 1,
          hot: lead.grade === "A" ? 1 : 0,
          pipeline: ["proposta", "negociacao"].includes(lead.stage) ? 1 : 0,
        });
      }
    }
    return [...grouped.values()].sort((a, b) => {
      if (a.label === "Sem cidade") return 1;
      if (b.label === "Sem cidade") return -1;
      return a.label.localeCompare(b.label, "pt-BR");
    });
  }, [leads]);

  useEffect(() => {
    if (cityFolder === "all") return;
    if (!cityFolders.some(folder => folder.key === cityFolder)) setCityFolder("all");
  }, [cityFolder, cityFolders]);

  function selectCityFolder(value) {
    setCityFolder(value);
    setNicheFilter("all");
    window.localStorage.setItem("leadflow_crm_city_folder", value);
    setSelectedIds(new Set());
    setActiveLeadId("");
  }

  async function refreshCaptureRecords(){
    try{const response=await fetch("/api/capture/bulk",{cache:"no-store"});const data=await response.json();if(!response.ok)throw Error(data.error||"Falha ao consultar Captação.");setCaptureRecords(data.items||[]);setCaptureIntakePaused(data.intakePaused===true)}catch(error){showNotice(error.message)}
  }
  useEffect(()=>{refreshCaptureRecords();const timer=setInterval(refreshCaptureRecords,15000);return ()=>clearInterval(timer)},[]);
  async function toggleCaptureIntake(){
    setCaptureBusy(true);
    try{const response=await fetch("/api/capture/bulk",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:captureIntakePaused?"resume_intake":"pause_intake",confirmation:"CONFIRMO CONTROLE DE APROVACOES"})});const data=await response.json();if(!response.ok)throw Error(data.error||"Falha ao alterar.");setCaptureIntakePaused(data.paused===true);showNotice(data.paused?"Novas aprovações pausadas. Envios já aprovados permanecem na fila.":"Novas aprovações liberadas.","success");}catch(error){showNotice(error.message)}finally{setCaptureBusy(false)}
  }
  async function approveSelectedCapture(){
    const leadIds=[...selectedIds].filter(id=>leads.some(lead=>lead.id===id));
    if(!leadIds.length)return;
    if(leadIds.length>50){showNotice("Aprovação limitada a 50 leads por vez.");return}
    if(!window.confirm("Autorizar o Agente de Captação a preparar e enviar o primeiro contato aos "+leadIds.length+" leads selecionados, conforme limites de expediente e cotas?"))return;
    setCaptureBusy(true);setCaptureResults([]);
    try{const response=await fetch("/api/capture/bulk",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({leadIds,confirmation:"AUTORIZO PRIMEIRO CONTATO"})});const data=await response.json();if(!response.ok)throw Error(data.error||"Falha na aprovação.");setCaptureResults(data.results||[]);showNotice(data.approved+" autorizado(s), "+data.review+" para revisão.","success");setSelectedIds(new Set());await refreshCaptureRecords();changeView(data.approved?"approved":"error");}catch(error){showNotice(error.message)}finally{setCaptureBusy(false)}
  }
  async function retryCorrectedCaptureNumber(leadId){
    if(!window.confirm("Você já corrigiu o número na ficha do CRM? O agente poderá tentar o novo número sem repetir o anterior."))return;
    setCaptureBusy(true);
    try{
      const response=await fetch("/api/capture/bulk",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"repair",leadId,confirmation:"CORRIGI O NUMERO"})});
      const data=await response.json();
      if(!response.ok)throw Error(data.error||"Falha ao reenfileirar.");
      showNotice("Número atualizado; contato autorizado novamente.","success");
      await refreshCaptureRecords();
    }catch(error){showNotice(error.message)}finally{setCaptureBusy(false)}
  }
  async function retryCaptureApproval(leadId){
    if(!window.confirm("Você revisou o cadastro e autoriza novamente o primeiro contato?"))return;
    setCaptureBusy(true);
    try{const response=await fetch("/api/capture/bulk",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({leadIds:[leadId],confirmation:"AUTORIZO PRIMEIRO CONTATO"})});const data=await response.json();if(!response.ok)throw Error(data.error||"Falha ao revisar.");showNotice(data.approved?"Lead aprovado novamente.":data.results?.[0]?.reason||"Revisão necessária.",data.approved?"success":"error");await refreshCaptureRecords()}catch(error){showNotice(error.message)}finally{setCaptureBusy(false)}
  }
  function changeView(next) {
    setView(next);
    window.localStorage.setItem("leadflow_crm_view", next);
  }

  const cityLeads = useMemo(()=>leads.filter(lead=>cityFolder==="all"||cityKey(lead)===cityFolder),[leads,cityFolder]);
  const nicheOptions=useMemo(()=>groupNiches(cityLeads),[cityLeads]);
  const scopedLeads=useMemo(()=>cityLeads.filter(lead=>nicheFilter==="all"||nicheKey(lead)===nicheFilter),[cityLeads,nicheFilter]);
  useEffect(()=>{if(nicheFilter!=="all"&&!nicheOptions.some(item=>item.value===nicheFilter))setNicheFilter("all")},[nicheFilter,nicheOptions]);
  useEffect(()=>{setSelectedIds(new Set());setActiveLeadId("")},[cityFolder,nicheFilter]);
  const stageCounts = useMemo(() => {
    const counts = Object.fromEntries(STAGE_IDS.map(id => [id, 0]));
    for (const lead of scopedLeads) {
      if (counts[lead.stage] != null) counts[lead.stage]++;
    }
    return counts;
  }, [scopedLeads]);

  const visible = useMemo(() => {
    const query = search.trim().toLocaleLowerCase("pt-BR");
    const filtered = scopedLeads.filter(lead => {
      if (stageFilter !== "all" && lead.stage !== stageFilter) return false;
      if (query) {
        const haystack = [lead.name, lead.segment, lead.city, lead.location, lead.phone, lead.whatsapp, lead.email]
          .filter(Boolean).join(" ").toLocaleLowerCase("pt-BR");
        if (!haystack.includes(query)) return false;
      }
      if (nicheFilter !== "all" && nicheKey(lead) !== nicheFilter) return false;
      if (gradeFilter !== "all" && lead.grade !== gradeFilter) return false;
      if (quick === "no-site" && lead.site && !lead.weakSite) return false;
      if (quick === "score" && Number(lead.score || 0) < 50) return false;
      if (quick === "phone" && !lead.phone && !lead.whatsapp) return false;
      if (quick === "whatsapp" && !lead.whatsapp && !isPossibleMobile(lead.phone)) return false;
      if (!matchesContactFilter(lead, contactFilter)) return false;
      return true;
    });

    return filtered.sort((a, b) => {
      if (sort === "score") return Number(b.score || 0) - Number(a.score || 0);
      if (sort === "name") return String(a.name).localeCompare(String(b.name), "pt-BR");
      if (sort === "contact-oldest") {
        if (!a.lastContactAt && !b.lastContactAt) return Number(b.score || 0) - Number(a.score || 0);
        if (!a.lastContactAt) return -1;
        if (!b.lastContactAt) return 1;
        return new Date(a.lastContactAt) - new Date(b.lastContactAt);
      }
      if (sort === "contact-newest") {
        if (!a.lastContactAt && !b.lastContactAt) return 0;
        if (!a.lastContactAt) return 1;
        if (!b.lastContactAt) return -1;
        return new Date(b.lastContactAt) - new Date(a.lastContactAt);
      }
      return new Date(b.updatedAt || b.createdAt || 0) - new Date(a.updatedAt || a.createdAt || 0);
    });
  }, [scopedLeads, stageFilter, nicheFilter, gradeFilter, quick, contactFilter, search, sort]);

  const captureItems=useMemo(()=>{const byLead=new Map(visible.map(lead=>[lead.id,lead]));return captureRecords.filter(record=>byLead.has(record.leadId)).map(record=>({...record,lead:byLead.get(record.leadId)}))},[visible,captureRecords]);
  const todayItems=useMemo(()=>captureItems.filter(item=>item.todaySentAt).sort((a,b)=>new Date(b.todaySentAt)-new Date(a.todaySentAt)),[captureItems]);
  const errorItems=useMemo(()=>captureItems.filter(item=>isCaptureError(item.status)),[captureItems]);
  const approvedItems=useMemo(()=>captureItems.filter(item=>item.status==="approved"||item.status==="sending"),[captureItems]);
  const byStage = useMemo(() => {
    const grouped = Object.fromEntries(STAGE_IDS.map(id => [id, []]));
    for (const lead of visible) {
      if (grouped[lead.stage]) grouped[lead.stage].push(lead);
    }
    return grouped;
  }, [visible]);

  useEffect(() => {
    if (view !== "pipeline") return;
    const board = boardRef.current;
    if (!board) return;
    const updateWidth = () => setBoardScrollWidth(board.scrollWidth);
    updateWidth();
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(updateWidth) : null;
    observer?.observe(board);
    window.addEventListener("resize", updateWidth);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", updateWidth);
    };
  }, [visible.length, cityFolder, view]);

  function syncFromTop(event) {
    if (boardRef.current) boardRef.current.scrollLeft = event.currentTarget.scrollLeft;
  }

  function syncFromBoard(event) {
    if (topScrollRef.current && topScrollRef.current.scrollLeft !== event.currentTarget.scrollLeft) {
      topScrollRef.current.scrollLeft = event.currentTarget.scrollLeft;
    }
  }

  const activeLead = useMemo(
    () => leads.find(lead => lead.id === activeLeadId) || null,
    [leads, activeLeadId],
  );

  useEffect(()=>{const ids=new Set(visible.map(lead=>lead.id));setSelectedIds(current=>new Set([...current].filter(id=>ids.has(id))))},[visible]);
  const selectedCount = selectedIds.size;
  const allVisibleSelected = visible.length > 0 && visible.every(lead => selectedIds.has(lead.id));
  const activeFilterCount = [
    Boolean(search.trim()),
    stageFilter !== "all",
    nicheFilter !== "all",
    gradeFilter !== "all",
    quick !== "all",
    contactFilter !== "all",
  ].filter(Boolean).length;

  function showNotice(message, kind = "error") {
    setNoticeKind(kind);
    setNotice(message);
  }

  function clearFilters() {
    setSearch("");
    setStageFilter("all");
    setNicheFilter("all");
    setGradeFilter("all");
    setQuick("all");
    setContactFilter("all");
  }

  function toggleLeadSelection(leadId) {
    setSelectedIds(current => {
      const next = new Set(current);
      if (next.has(leadId)) next.delete(leadId);
      else next.add(leadId);
      return next;
    });
  }

  function toggleVisibleSelection() {
    setSelectedIds(current => {
      const next = new Set(current);
      if (allVisibleSelected) for (const lead of visible) next.delete(lead.id);
      else for (const lead of visible) next.add(lead.id);
      return next;
    });
  }

  async function trackContact(lead, kind) {
    const previous = leads;
    const optimistic = {
      lastContactAt: new Date().toISOString(),
      lastContactKind: kind,
      contactCount: Number(lead.contactCount || 0) + 1,
    };
    setLeads(current => current.map(item => item.id === lead.id ? { ...item, ...optimistic } : item));
    try {
      const saved = await recordContactAction(lead.id, kind);
      setLeads(current => current.map(item => item.id === lead.id ? { ...item, ...saved } : item));
      router.refresh();
    } catch (error) {
      setLeads(previous);
      showNotice(`Não foi possível registrar o contato: ${error.message}`);
    }
  }

  async function moveLead(leadId, stage) {
    const previous = leads;
    setLeads(current => current.map(lead => lead.id === leadId ? { ...lead, stage } : lead));
    try {
      await moveStageAction(leadId, stage);
      router.refresh();
    } catch (error) {
      setLeads(previous);
      showNotice(`Erro ao mover lead: ${error.message}`);
    }
  }

  async function createLead(event) {
    event.preventDefault();
    if (!form.name.trim()) return;
    setSaving(true);
    setNotice("");
    try {
      const created = await createLeadAction({
        ...form,
        source: "Manual",
        stage: "novo",
        score: 10,
        grade: "D",
        weakSite: true,
      });
      setLeads(current => [created, ...current]);
      setForm({ name: "", segment: "", city: "", location: "", phone: "" });
      setCreating(false);
      setActiveLeadId(created.id);
      router.refresh();
    } catch (error) {
      showNotice(`Erro ao criar lead: ${error.message}`);
    } finally {
      setSaving(false);
    }
  }

  async function removeLead(lead) {
    const confirmed = window.confirm(`Excluir o lead "${lead.name}" do CRM? Esta ação não pode ser desfeita.`);
    if (!confirmed) return;
    setDeleting(true);
    setNotice("");
    try {
      await deleteLeadAction(lead.id);
      setLeads(current => current.filter(item => item.id !== lead.id));
      setSelectedIds(current => {
        const next = new Set(current);
        next.delete(lead.id);
        return next;
      });
      setActiveLeadId(current => current === lead.id ? "" : current);
      showNotice(`Lead "${lead.name}" excluído com sucesso.`, "success");
      router.refresh();
    } catch (error) {
      showNotice(`Erro ao excluir lead: ${error.message}`);
    } finally {
      setDeleting(false);
    }
  }

  async function removeSelectedLeads() {
    const ids = [...selectedIds].filter(id => leads.some(lead => lead.id === id));
    if (!ids.length) return;
    const label = ids.length === 1 ? "1 lead selecionado" : `${ids.length} leads selecionados`;
    if (!window.confirm(`Excluir ${label} do CRM? Esta ação não pode ser desfeita.`)) return;

    setDeleting(true);
    setNotice("");
    try {
      const result = await deleteLeadsAction(ids);
      const removedIds = new Set(ids);
      setLeads(current => current.filter(lead => !removedIds.has(lead.id)));
      setSelectedIds(new Set());
      setActiveLeadId(current => removedIds.has(current) ? "" : current);
      const removed = Number(result?.count ?? ids.length);
      showNotice(`${removed} lead${removed === 1 ? "" : "s"} excluído${removed === 1 ? "" : "s"} com sucesso.`, "success");
      router.refresh();
    } catch (error) {
      showNotice(`Erro ao excluir leads: ${error.message}`);
    } finally {
      setDeleting(false);
    }
  }

  function exportCsv() {
    const source = visible;
    const header = ["Nome", "Categoria", "Cidade", "Estado", "Telefone", "WhatsApp", "Site", "Score", "Nota", "Etapa", "Último contato", "Quantidade de contatos"];
    const rows = source.map(lead => [lead.name, lead.segment, lead.city, lead.location, lead.phone, lead.whatsapp, lead.site, lead.score, lead.grade, lead.stage, lead.lastContactAt || "", lead.contactCount || 0]);
    const content = [header, ...rows].map(row => row.map(csvValue).join(";")).join("\n");
    const blob = new Blob(["\uFEFF" + content], { type: "text/csv;charset=utf-8" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `leadflow-crm-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }

  function renderList() {
    return <section className={s.listPanel}>
      <div className={s.listHead}>
        <div className={s.listHeadLead}>Lead</div>
        <div>Etapa</div>
        <div>Presença</div>
        <div>Último contato</div>
        <div>Próxima ação</div>
      </div>

      {visible.length === 0 ? <div className={s.emptyState}><strong>Nenhum lead encontrado</strong><p>Ajuste os filtros ou selecione outra cidade.</p></div>
        : visible.map(lead => {
          const selected = selectedIds.has(lead.id);
          const stage = stageMeta(lead.stage);
          return <article
            key={lead.id}
            className={`${s.leadRow} ${activeLeadId === lead.id ? s.leadRowActive : ""} ${selected ? s.leadRowSelected : ""}`}
            onClick={() => setActiveLeadId(lead.id)}
          >
            <div className={s.leadIdentity}>
              <input type="checkbox" checked={selected} aria-label={`Selecionar ${lead.name}`} onClick={event => event.stopPropagation()} onChange={() => toggleLeadSelection(lead.id)} />
              <span className={`${s.scoreBadge} ${s["grade" + lead.grade]}`}>{lead.score}</span>
              <div><strong>{lead.name}</strong><small>{lead.segment || "Sem categoria"} · {cityLabel(lead)}</small></div>
            </div>
            <div><span className={s.stageBadge}><i style={{ background: STAGE_COLOR[lead.stage] || "#94a3b8" }} />{stage.label}</span><small>{lead.stageProbability}% · ponderado {BRL(lead.weightedValue || 0)}</small></div>
            <div className={s.presence}>
              <span className={lead.whatsapp || isPossibleMobile(lead.phone) ? s.presenceYes : ""}>WA</span>
              <span className={lead.instagram ? s.presenceYes : ""}>IG</span>
              <span className={lead.site && !lead.weakSite ? s.presenceYes : ""}>Site</span>
              <span className={["done", "sent"].includes(lead.landingStatus) ? s.presenceYes : ""}>Prévia</span>
            </div>
            <div className={s.rowMuted}>{lastContactLabel(lead)}{lead.contactCount ? <small>{lead.contactCount} contato{lead.contactCount === 1 ? "" : "s"}</small> : null}{lead.operationalRisk?.bucket === "no_next_action" ? <small>⚠ Sem próximo passo definido</small> : lead.operationalRisk?.bucket === "in_flight" ? <small>↗ Retorno já programado</small> : lead.pipelineHealth?.stale ? <small>⚠ {lead.pipelineHealth.reason === "stage_stuck" ? `Há ${lead.pipelineHealth.stageDays ?? "?"} dias nesta etapa` : `Estagnado há ${lead.pipelineHealth.days ?? "?"} dias`}</small> : null}</div>
            <div className={s.nextActionCell}>{lead.nextAction || lead.followUpAt || priorityReason(lead)?.label || "Definir próximo passo"}</div>
          </article>;
        })}
    </section>;
  }

  function renderToday() {
    return <section className={s.todayPanel}><div className={s.todayQueue}>
      <div className={s.queueHeading}><div><h2>Contatos enviados hoje</h2><p>Primeiros contatos e acompanhamentos de captação confirmados no dia atual.</p></div><span>{todayItems.length}</span></div>
      {todayItems.length===0?<div className={s.emptyState}><strong>Nenhum contato enviado hoje</strong><p>Os envios confirmados serão exibidos automaticamente.</p></div>:todayItems.map(({lead,todaySentAt})=><button key={lead.id} className={s.priorityItem} onClick={()=>setActiveLeadId(lead.id)}>
      <span className={s.scoreBadge+" "+s["grade"+lead.grade]}>{lead.score}</span><span className={s.priorityText}><strong>{lead.name}</strong><small>{new Date(todaySentAt).toLocaleTimeString("pt-BR",{hour:"2-digit",minute:"2-digit"})} · {lead.segment||"Sem categoria"}</small></span><span className={s.priorityStage}>{stageMeta(lead.stage).label}</span><span className={s.priorityArrow}>›</span></button>)}
    </div></section>;
  }
  function renderCaptureQueue(errors=false){
    const items=errors?errorItems:approvedItems;
    return <section className={s.approvedPanel}>
      <h2>{errors?"Leads com erro na Captação":"Leads autorizados para Captação"}</h2>
      <p>{errors?"Revise o motivo de cada falha. Envios incertos nunca são repetidos automaticamente.":"Aprovados aguardando envio ou em processamento, respeitando expediente e cotas."}</p>
      <div className={s.approvedControls}><button type="button" onClick={refreshCaptureRecords}>Atualizar situação</button>{!errors&&<button type="button" disabled={captureBusy} onClick={toggleCaptureIntake}>{captureIntakePaused?"Retomar novas aprovações":"Pausar novas aprovações"}</button>}</div>
      {captureResults.filter(x=>x.status==="review"&&!captureRecords.some(record=>record.leadId===x.leadId&&isCaptureError(record.status))).map(x=><div className={s.approvedWarning} key={x.leadId}><strong>{leads.find(lead=>lead.id===x.leadId)?.name||x.leadId}</strong> — {x.reason}</div>)}
      {items.map(item=><article className={s.approvedRow+(errors?" "+s.approvedRowWarning:"")} key={item.leadId}><div><strong>{item.lead.name}</strong><small>{item.chatId.startsWith("pending:")?"Número não validado":item.chatId}</small>{errors&&<small>{captureErrorReason(item)}</small>}</div><span>{errors?"Erro":item.status==="sending"?"Enviando":"Aguardando envio"}</span>
      {errors&&["invalid_number","number_review"].includes(item.status)&&<button type="button" disabled={captureBusy||captureIntakePaused} onClick={()=>retryCorrectedCaptureNumber(item.leadId)}>Reenfileirar após corrigir número</button>}
      {errors&&["approval_error","message_review"].includes(item.status)&&<button type="button" disabled={captureBusy||captureIntakePaused} onClick={()=>retryCaptureApproval(item.leadId)}>Revisar e aprovar novamente</button>}
      <a href={"/crm/"+encodeURIComponent(item.leadId)}>Abrir lead</a></article>)}
      {!items.length&&<p>{errors?"Nenhum lead com erro neste recorte.":"Nenhum lead aguardando envio neste recorte."}</p>}
    </section>;
  }

  function renderPipeline() {
    return <section className={s.pipelinePanel}>
      <div className={s.topScrollbar} ref={topScrollRef} onScroll={syncFromTop} aria-label="Rolagem horizontal do pipeline">
        <div style={{ width: Math.max(boardScrollWidth, 1) }} />
      </div>
      <div className={s.board} ref={boardRef} onScroll={syncFromBoard}>
        {STAGES.map(stage => <div
          key={stage.id}
          className={`${s.column} ${dragOver === stage.id ? s.dragOver : ""}`}
          onDragOver={event => { event.preventDefault(); setDragOver(stage.id); }}
          onDragLeave={() => setDragOver(current => current === stage.id ? "" : current)}
          onDrop={event => {
            event.preventDefault();
            setDragOver("");
            const id = event.dataTransfer.getData("text/plain");
            if (id) moveLead(id, stage.id);
          }}
        >
          <div className={s.columnHeader}>
            <span className={s.stageDot} style={{ background: STAGE_COLOR[stage.id] }} />
            <strong>{stage.label}</strong>
            <span>{byStage[stage.id]?.length || 0}</span>
          </div>
          <small className={s.columnSub}>{stage.sub} · {byStage[stage.id]?.[0]?.stageProbability ?? 0}% prob.</small>
          <div className={s.columnBody}>
            {(byStage[stage.id] || []).length === 0 ? <div className={s.pipelineEmpty}>Sem leads</div>
              : byStage[stage.id].map(lead => <article
                key={lead.id}
                className={`${s.pipelineCard} ${activeLeadId === lead.id ? s.pipelineCardActive : ""}`}
                draggable={!deleting}
                onDragStart={event => event.dataTransfer.setData("text/plain", lead.id)}
                onClick={() => setActiveLeadId(lead.id)}
              >
                <div><span className={`${s.scoreBadge} ${s["grade" + lead.grade]}`}>{lead.score}</span><span className={s.tempLabel}>{GRADE_LABEL[lead.grade] || lead.grade}</span></div>
                <h3>{lead.name}</h3>
                <p>{lead.segment || "Sem categoria"} · {cityLabel(lead)}</p>
                <small>{lastContactLabel(lead)}{lead.pipelineHealth?.stageDays != null ? " · "+lead.pipelineHealth.stageDays+"d na etapa" : ""}{lead.operationalRisk?.bucket === "no_next_action" ? " · ⚠ sem próximo passo" : lead.operationalRisk?.bucket === "in_flight" ? " · ↗ em voo" : lead.pipelineHealth?.stale ? " · ⚠ estagnado" : ""}{lead.proposalValue ? " · "+BRL(lead.weightedValue || 0)+" ponderado" : ""}</small>
              </article>)}
          </div>
        </div>)}
      </div>
    </section>;
  }

  function renderQuickPanel() {
    if (!activeLead) return <aside className={s.quickPanel}>
      <div className={s.quickEmpty}><span>◎</span><strong>Selecione um lead</strong><p>Clique em qualquer item para ver os dados e ações rápidas sem sair do CRM.</p></div>
    </aside>;

    const wa = whatsappUrl(activeLead);
    const stage = stageMeta(activeLead.stage);
    const priority = priorityReason(activeLead);

    return <aside className={s.quickPanel}>
      <div className={s.quickTop}>
        <button className={s.closeQuick} onClick={() => setActiveLeadId("")}>×</button>
        <div className={s.quickScoreLine}>
          <span className={`${s.scoreBig} ${s["grade" + activeLead.grade]}`}>{activeLead.score}</span>
          <span className={`${s.tempBig} ${s["grade" + activeLead.grade]}`}>{GRADE_LABEL[activeLead.grade] || activeLead.grade}</span>
        </div>
        <h2>{activeLead.name}</h2>
        <p>{activeLead.segment || "Sem categoria"} · {cityLabel(activeLead)}</p>
      </div>

      {priority && <div className={s.quickPriority}><span>Próxima prioridade</span><strong>{priority.label}</strong></div>}

      <div className={s.quickSection}>
        <span className={s.quickLabel}>Etapa</span>
        <select value={activeLead.stage} onChange={event => moveLead(activeLead.id, event.target.value)}>
          {STAGES.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
        </select>
        <small>{stage.sub} · {activeLead.stageProbability}% de probabilidade padrão desta etapa</small>
      </div>

      <div className={s.quickFacts}>
        {activeLead.googleRating && <div><span>Google</span><strong>★ {activeLead.googleRating}</strong><small>{activeLead.googleReviews || 0} avaliações</small></div>}
        <div><span>Último contato</span><strong>{lastContactLabel(activeLead)}</strong><small>{activeLead.contactCount || 0} contato{Number(activeLead.contactCount || 0) === 1 ? "" : "s"}</small></div>
        <div><span>Tempo na etapa</span><strong>{activeLead.pipelineHealth?.stageDays ?? 0} dias</strong><small>{activeLead.pipelineHealth?.stale ? "Requer atenção" : "Dentro do ritmo esperado"}</small></div>
        <div><span>Prévia</span><strong>{activeLead.landingStatus === "sent" ? "Enviada" : activeLead.landingStatus === "done" ? "Pronta" : activeLead.landingStatus === "todo" ? "A fazer" : "Não iniciada"}</strong><small>{activeLead.previewUrl ? "Link publicado" : "Sem link público"}</small></div>
        <div><span>Proposta</span><strong>{activeLead.proposalValue ? `R$ ${Number(activeLead.proposalValue).toLocaleString("pt-BR")}` : "Não definida"}</strong><small>{stage.label}</small></div>
      </div>

      <div className={s.quickContacts}>
        {wa ? <a className={s.whatsappAction} href={wa} target="_blank" rel="noopener noreferrer" onClick={() => trackContact(activeLead, "whatsapp")}>WhatsApp</a> : <span>Sem WhatsApp</span>}
        {activeLead.phone ? <a href={`tel:${activeLead.phone}`} onClick={() => trackContact(activeLead, "call")}>Ligar</a> : <span>Sem telefone</span>}
      </div>

      <div className={s.quickLinks}>
        {activeLead.previewUrl && <a href={activeLead.previewUrl} target="_blank" rel="noopener noreferrer">Abrir prévia ↗</a>}
        {activeLead.instagram && <a href={activeLead.instagram} target="_blank" rel="noopener noreferrer">Instagram ↗</a>}
        {activeLead.site && <a href={activeLead.site} target="_blank" rel="noopener noreferrer">Site atual ↗</a>}
        {activeLead.mapsLink && <a href={activeLead.mapsLink} target="_blank" rel="noopener noreferrer">Google Maps ↗</a>}
      </div>

      {(activeLead.problem || activeLead.nextAction || activeLead.notes) && <div className={s.quickContext}>
        {activeLead.problem && <div><span>Problema identificado</span><p>{displayText(activeLead.problem)}</p></div>}
        {activeLead.nextAction && <div><span>Próxima ação</span><p>{displayText(activeLead.nextAction)}</p></div>}
        {activeLead.notes && <div><span>Anotações</span><p>{displayText(activeLead.notes)}</p></div>}
      </div>}

      <div className={s.quickFooter}>
        <button className={s.openLead} onClick={() => router.push(`/crm/${activeLead.id}`)}>Abrir lead completo →</button>
        <button className={s.deleteLead} disabled={deleting} onClick={() => removeLead(activeLead)}>Excluir</button>
      </div>
    </aside>;
  }

  return <main className={s.page}>
    <header className={s.header}>
      <div><span className={s.eyebrow}>Carteira de oportunidades</span><h1>CRM</h1><p>Organize por cidade e nicho. Acompanhe as próximas ações em cada carteira.</p></div>
      <div className={s.headerActions}>
        <button className={s.primary} onClick={() => setCreating(true)}>+ Criar lead</button>
        <button onClick={exportCsv}>Exportar</button>
      </div>
    </header>

    <div className={s.viewTabs}>
      <button className={view === "list" ? s.viewActive : ""} onClick={() => changeView("list")}>Leads</button>
      <button className={view === "today" ? s.viewActive : ""} onClick={() => changeView("today")}>Hoje <span>{todayItems.length}</span></button>
      <button className={view === "pipeline" ? s.viewActive : ""} onClick={() => changeView("pipeline")}>Pipeline</button>
      <button className={view === "approved" ? s.viewActive : ""} onClick={() => changeView("approved")}>Aprovados <span>{approvedItems.length}</span></button>
      <button className={view === "error" ? s.viewActive : ""} onClick={() => changeView("error")}>Erro <span>{errorItems.length}</span></button>
    </div>

    <section className={s.filterShell}>
      <div className={s.searchWrap}><span>⌕</span><input value={search} onChange={event => setSearch(event.target.value)} aria-label="Buscar leads" placeholder="Buscar empresa, nicho, telefone..." /></div>
      <select aria-label="Nicho" value={nicheFilter} onChange={event => setNicheFilter(event.target.value)}><option value="all">Todos os nichos</option>{nicheOptions.map(option => <option key={option.value} value={option.value}>{option.label} ({option.count})</option>)}</select>
      <select aria-label="Temperatura" value={gradeFilter} onChange={event => setGradeFilter(event.target.value)}><option value="all">Todas as notas</option><option value="A">Quentes</option><option value="B">Mornos</option><option value="C">Em análise</option><option value="D">Frios</option></select>
      <select aria-label="Oportunidade" value={quick} onChange={event => setQuick(event.target.value)}><option value="all">Todas as oportunidades</option><option value="no-site">Sem site próprio</option><option value="score">Score 50+</option><option value="phone">Com telefone</option><option value="whatsapp">Com WhatsApp</option></select>
      <select aria-label="Último contato" value={contactFilter} onChange={event => setContactFilter(event.target.value)}><option value="all">Qualquer contato</option><option value="never">Nunca contatados</option><option value="today">Contato hoje</option><option value="1-3">Há 1–3 dias</option><option value="4-7">Há 4–7 dias</option><option value="8-15">Há 8–15 dias</option><option value="16+">Há mais de 15 dias</option></select>
      <select aria-label="Ordenação" value={sort} onChange={event => setSort(event.target.value)}><option value="score">Maior score</option><option value="recent">Mais recentes</option><option value="contact-oldest">Contato mais antigo</option><option value="contact-newest">Contato mais recente</option><option value="name">Nome</option></select>
      {activeFilterCount > 0 && <button className={s.clearFilters} onClick={clearFilters}>Limpar {activeFilterCount}</button>}
    </section>

    <div className={s.stageStrip}>
      <button className={stageFilter === "all" ? s.stageActive : ""} onClick={() => setStageFilter("all")}><span>Todos</span><b>{scopedLeads.length}</b></button>
      {STAGES.map(stage => <button key={stage.id} className={stageFilter === stage.id ? s.stageActive : ""} onClick={() => setStageFilter(stageFilter === stage.id ? "all" : stage.id)}><i style={{ background: STAGE_COLOR[stage.id] }} /><span>{stage.label}</span><b>{stageCounts[stage.id] || 0}</b></button>)}
    </div>

    {notice && <div className={`${s.notice} ${noticeKind === "success" ? s.noticeSuccess : ""}`}>{notice}</div>}

    <div className={s.commandLayout}>
      <aside className={s.citySidebar}>
        <div className={s.cityHeading}><span>Cidades</span><small>{cityFolders.length}</small></div>
        <button className={cityFolder === "all" ? s.cityActive : ""} onClick={() => selectCityFolder("all")}><span className={s.cityIcon}>▰</span><span><strong>Todas</strong><small>{leads.length} leads</small></span></button>
        <div className={s.cityList}>{cityFolders.map(folder => <div key={folder.key}><button aria-expanded={cityFolder===folder.key} className={cityFolder===folder.key?s.cityActive:""} onClick={()=>selectCityFolder(folder.key)}><span className={s.cityIcon}>▰</span><span className={s.cityText}><strong>{folder.label}</strong><small>{folder.count} leads · {folder.hot} quentes</small></span><b>{cityFolder===folder.key?"⌄":"›"}</b></button>{cityFolder===folder.key&&<div className={s.nicheFolders}><button className={nicheFilter==="all"?s.nicheActive:""} onClick={()=>setNicheFilter("all")}><span>Todos os nichos</span><b>{folder.count}</b></button>{nicheOptions.map(niche=><button key={niche.value} className={nicheFilter===niche.value?s.nicheActive:""} onClick={()=>setNicheFilter(niche.value)}><span>{niche.label}</span><b>{niche.count}</b></button>)}</div>}</div>)}</div>
      </aside>

      <section className={s.center}>
        <div className={s.centerToolbar}>
          <div><strong>{cityFolder === "all" ? "Todos os leads" : cityFolders.find(folder => folder.key === cityFolder)?.label || "Cidade"}{nicheFilter!=="all"?" / "+(nicheOptions.find(item=>item.value===nicheFilter)?.label||"Nicho"):""}</strong><span>{view === "today" ? `${todayItems.length} contatos enviados` : view === "error" ? `${errorItems.length} erros` : view === "approved" ? `${approvedItems.length} aprovados` : `${visible.length} de ${scopedLeads.length} leads`}</span></div>
          {["list","pipeline"].includes(view) && <div className={s.bulkActions}>
            <button onClick={toggleVisibleSelection} disabled={!visible.length || deleting}>{allVisibleSelected ? "Desmarcar" : "Selecionar exibidos"}</button>
            {selectedCount > 0 && <button type="button" onClick={approveSelectedCapture} disabled={captureBusy||deleting||captureIntakePaused}>{captureBusy?"Aprovando...":captureIntakePaused?"Novas aprovações pausadas":"Aprovar "+selectedCount+" para Captação"}</button>}
            {selectedCount > 0 && <button className={s.bulkDelete} onClick={removeSelectedLeads} disabled={deleting}>Excluir {selectedCount}</button>}
          </div>}
        </div>
        {view === "approved" ? renderCaptureQueue() : view === "error" ? renderCaptureQueue(true) : view === "today" ? renderToday() : view === "pipeline" ? renderPipeline() : renderList()}
      </section>

      {renderQuickPanel()}
    </div>

    {creating && <div className={s.modalBackdrop} onMouseDown={() => !saving && setCreating(false)}>
      <form className={s.modal} onSubmit={createLead} onMouseDown={event => event.stopPropagation()}>
        <div className={s.modalHead}><div><h2>Criar lead</h2><p>Cadastre manualmente uma oportunidade no CRM.</p></div><button type="button" onClick={() => setCreating(false)}>×</button></div>
        <label><span>Nome da empresa</span><input autoFocus required value={form.name} onChange={event => setForm(current => ({ ...current, name: event.target.value }))} /></label>
        <div className={s.formGrid}>
          <label><span>Categoria</span><input value={form.segment} onChange={event => setForm(current => ({ ...current, segment: event.target.value }))} /></label>
          <label><span>Telefone</span><input value={form.phone} onChange={event => setForm(current => ({ ...current, phone: event.target.value }))} /></label>
          <label><span>Cidade</span><input value={form.city} onChange={event => setForm(current => ({ ...current, city: event.target.value }))} /></label>
          <label><span>Estado</span><input maxLength={40} value={form.location} onChange={event => setForm(current => ({ ...current, location: event.target.value }))} /></label>
        </div>
        <div className={s.modalActions}><button type="button" onClick={() => setCreating(false)}>Cancelar</button><button className={s.primary} disabled={saving}>{saving ? "Salvando..." : "Criar lead"}</button></div>
      </form>
    </div>}
  </main>;
}
