import nextEnv from "@next/env";
import { selectWebsiteControls, runWebsiteControl } from "../src/services/places/websiteControl.js";
import { websiteSearchProvider } from "../src/services/places/websiteEnrichment.js";

nextEnv.loadEnvConfig(process.cwd(),true);
let prisma;
try {
  const args=process.argv.slice(2);
  const options={limit:3,name:""};
  const seen=new Set();
  for(let i=0;i<args.length;i++){
    const flag=args[i], value=args[++i];
    if(!["--limit","--name"].includes(flag)||seen.has(flag)||!value||value.startsWith("--")) throw new Error("Use --limit 3 ou --name \"Nome da empresa\".");
    seen.add(flag);
    if(flag==="--limit"){if(!/^[1-5]$/.test(value))throw new Error("Limite deve estar entre 1 e 5.");options.limit=Number(value);}
    else options.name=value;
  }
  if(String(process.env.LEADFLOW_DATA_PROVIDER||"local").trim().toLowerCase()!=="local"||!String(process.env.DATABASE_URL||"").startsWith("file:")) throw new Error("Controle disponível apenas para SQLite local.");
  if(websiteSearchProvider()!=="exa"||process.env.LEADFLOW_OBSCURA_ENABLED==="false") throw new Error("Ative a integração Exa + Obscura antes do controle.");
  ({prisma}=await import("../src/lib/prisma.js"));
  const leads=await prisma.lead.findMany({select:{id:true,externalId:true,name:true,city:true,location:true,phone:true,segment:true,site:true,stage:true,updatedAt:true}});
  const controls=selectWebsiteControls(leads,options);
  if(!controls.length)throw new Error("Nenhuma referência cadastrada elegível foi encontrada.");
  console.log("[Controle sites] Referências cadastradas:",controls.length,"(necessitam de confirmação humana)");
  const results=[];
  for(const lead of controls){
    const result=await runWebsiteControl(lead);
    results.push(result);
    console.log("[Controle sites]",JSON.stringify(result));
  }
  console.log("[Controle sites] Resumo:",JSON.stringify({total:results.length,referenceVerified:results.filter(x=>x.referenceStatus==="verified").length,returnedByExa:results.filter(x=>x.searchReturnedReference).length,matchesReference:results.filter(x=>x.matchesReference).length}));
  console.log("[Controle sites] Nenhum cadastro alterado.");
}catch(error){console.error("[Controle sites]",error?.message||"Falha no controle.");process.exitCode=1;}
finally{await prisma?.$disconnect();}
