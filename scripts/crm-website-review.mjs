import nextEnv from "@next/env";
import { mkdir, readFile, writeFile, stat } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { reviewCrmWebsites, applyWebsiteReview, eligibleForWebsiteReview } from "../src/services/places/crmWebsiteReview.js";

import { hasBusinessDomainIdentity } from "../src/services/places/websiteEnrichment.js";

nextEnv.loadEnvConfig(process.cwd(), true);
const directory=path.resolve("data","website-reviews");
const args=process.argv.slice(2);
let prisma;

function parseArgs() {
  const opts={limit:10,offset:0,apply:null};
  const seen=new Set();
  for(let i=0;i<args.length;i++){
    const flag=args[i];
    if(!["--limit","--offset","--apply"].includes(flag) || seen.has(flag) || !args[i+1] || args[i+1].startsWith("--")) throw new Error("Use --limit 10 --offset 0 ou --apply <arquivo.json>.");
    seen.add(flag);
    const value=args[++i];
    if(flag==="--apply") opts.apply=value;
    else if(!/^\d+$/.test(value)) throw new Error("Limite ou deslocamento inválido.");
    else opts[flag.slice(2)]=Number(value);
  }
  if(opts.apply && seen.size!==1) throw new Error("A aplicação de um relatório não aceita outros argumentos.");
  if(!Number.isSafeInteger(opts.offset)||opts.offset<0||!Number.isSafeInteger(opts.limit)||opts.limit<1||opts.limit>20) throw new Error("Use um limite entre 1 e 20 e um deslocamento não negativo.");
  return opts;
}

try {
  const opts=parseArgs();
  if(String(process.env.LEADFLOW_DATA_PROVIDER || "local").trim().toLowerCase()!=="local") throw new Error("Esta rotina está restrita à base SQLite local.");
  if(!String(process.env.DATABASE_URL||"").startsWith("file:")) throw new Error("DATABASE_URL precisa apontar para a base SQLite local.");
  ({prisma}=await import("../src/lib/prisma.js"));
  await mkdir(directory,{recursive:true});
  if(opts.apply){
    if(!/^review-[a-f0-9-]{36}\.json$/i.test(opts.apply)) throw new Error("Informe somente o nome do relatório gerado pela auditoria.");
    const file=path.join(directory,opts.apply);
    if((await stat(file)).size>1024*1024) throw new Error("Relatório excede o tamanho permitido.");
    const report=JSON.parse(await readFile(file,"utf8"));
    const result=await applyWebsiteReview(report,{compareAndSet:async(item,patch)=>{
      const current=await prisma.lead.findUnique({where:{id:item.id}});
      if(!current || !eligibleForWebsiteReview(current) || !hasBusinessDomainIdentity(current.name,patch.site) || new Date(current.updatedAt).toISOString()!==item.previousUpdatedAt || (current.site??null)!==item.previousSite || current.weakSite!==item.previousWeakSite) return false;
      const write=await prisma.lead.updateMany({
        where:{id:item.id,updatedAt:new Date(item.previousUpdatedAt),site:item.previousSite,weakSite:item.previousWeakSite},
        data:patch,
      });
      return write.count===1;
    }});
    const summary={updated:0,conflict:0,ignored:0,write_error:0};
    for(const item of result) summary[item.status]++;
    console.log("[CRM sites] Aplicação:",JSON.stringify(summary));
    if(summary.write_error) process.exitCode=1;
  }else{
    const leads=await prisma.lead.findMany({select:{id:true,externalId:true,name:true,segment:true,city:true,location:true,address:true,phone:true,email:true,instagram:true,site:true,weakSite:true,googleRating:true,googleReviews:true,source:true,stage:true,updatedAt:true}});
    const report=await reviewCrmWebsites(leads,{limit:opts.limit,offset:opts.offset,onProgress:item=>console.log("[CRM sites] Verificação:",item.websiteEnrichment?.status||"desconhecida")});
    const filename="review-"+randomUUID()+".json";
    await writeFile(path.join(directory,filename),JSON.stringify(report,null,2)+"\n",{flag:"wx",mode:0o600});
    console.log("[CRM sites] Auditoria concluída. Nenhum lead alterado.");
    console.log("[CRM sites] Elegíveis:",report.totalEligible,"| Lote:",report.items.length);
    console.log("[CRM sites] Relatório:",path.join("data","website-reviews",filename));
    console.log("[CRM sites] Revise o arquivo antes de autorizar qualquer atualização.");
  }
} catch(error) {
  console.error("[CRM sites] Não foi possível concluir:",error?.message||"erro desconhecido");
  process.exitCode=1;
} finally {
  await prisma?.$disconnect();
}
