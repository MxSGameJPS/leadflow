// Bound SQLite concurrency per process. / Limitar la concurrencia por proceso. / Limitar a concorrência por processo.
export function sqliteRuntimeUrl(value){
 if(typeof value!=="string"||!value.startsWith("file:"))throw Error("DATABASE_URL deve apontar para o SQLite local.");
 const index=value.indexOf("?");
 const base=index<0?value:value.slice(0,index);
 if(base==="file:"||base==="file::memory:")throw Error("Configure o arquivo SQLite persistente.");
 const params=new URLSearchParams(index<0?"":value.slice(index+1));
 if(!params.has("connection_limit"))params.set("connection_limit","1");
 if(!params.has("socket_timeout"))params.set("socket_timeout","5");
 return base+"?"+params.toString();
}

export async function prepareSqliteRuntime(db){
 // A missing schema must not be mistaken for a newly initialized CRM.
 await db.captureApproval.count();
 const rows=await db.$queryRawUnsafe("PRAGMA journal_mode");
 let mode=String(rows[0]?.journal_mode||"").toLowerCase();
 if(mode!=="wal"){
  const changed=await db.$queryRawUnsafe("PRAGMA journal_mode = WAL");
  mode=String(changed[0]?.journal_mode||"").toLowerCase();
 }
 if(mode!=="wal")throw Error("SQLite não confirmou o modo WAL. Feche os outros processos do LeadFlow e tente novamente.");
 const [busy]=await db.$queryRawUnsafe("PRAGMA busy_timeout");
 return {journalMode:mode,busyTimeoutMs:Number(busy?.timeout??0)};
}
