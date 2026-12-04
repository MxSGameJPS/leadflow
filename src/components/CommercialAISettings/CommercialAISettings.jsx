"use client";
import {useState} from "react";
import {saveCommercialAI,testCommercialAI} from "../../app/actions/commercialAI.js";
import {COMMERCIAL_ROLES,OMNIROUTE_BASE} from "../../services/ai/commercialRoles.js";
import s from "./CommercialAISettings.module.css";
export default function CommercialAISettings({initial=[]}){
 const [roles,setRoles]=useState(initial),[keys,setKeys]=useState({}),[busy,setBusy]=useState(""),[notice,setNotice]=useState(""),[tests,setTests]=useState({});
 async function save(e){e.preventDefault();setBusy("save");setNotice("");try{setRoles(await saveCommercialAI(keys));setKeys({});setNotice("Chaves salvas no servidor.")}catch{setNotice("Falha ao salvar as chaves.")}finally{setBusy("")}}
 async function test(role){setBusy(role);try{const result=await testCommercialAI(role);setTests(x=>({...x,[role]:result.model+" · "+result.elapsedMs+" ms"}))}catch{setTests(x=>({...x,[role]:"Falha no teste. Confira chave, combo e OmniRoute."}))}finally{setBusy("")}}
 return <section className={s.panel}><h2>Orquestração comercial — OmniRoute</h2><p>{OMNIROUTE_BASE} · Chaves exclusivas por responsabilidade. Os demais provedores permanecem intactos.</p><form onSubmit={save}>{COMMERCIAL_ROLES.map(role=><div key={role.id} className={s.role}><div><strong>{role.label}</strong><small>{role.model}</small><small>{roles.find(x=>x.id===role.id)?.configured?"Chave configurada":"Chave pendente"}</small></div><label>Chave de API<input type="password" autoComplete="off" value={keys[role.id]||""} onChange={e=>setKeys(x=>({...x,[role.id]:e.target.value}))} placeholder="Cole a chave deste combo"/></label><button type="button" disabled={!!busy||!roles.find(x=>x.id===role.id)?.configured} onClick={()=>test(role.id)}>Testar conexão</button>{tests[role.id]&&<small role="status">{tests[role.id]}</small>}</div>)}<button type="submit" disabled={!!busy}>Salvar especialistas</button>{notice&&<p role="status">{notice}</p>}</form></section>
}
