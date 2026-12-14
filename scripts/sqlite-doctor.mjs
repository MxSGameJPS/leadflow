import nextEnv from "@next/env";
import {sqliteRuntimeUrl} from "./lib/sqlite-runtime.mjs";
nextEnv.loadEnvConfig(process.cwd(),true);
let db;
try{
 const {PrismaClient}=await import("@prisma/client");
 db=new PrismaClient({datasourceUrl:sqliteRuntimeUrl(process.env.DATABASE_URL)});
 const mode=await db.$queryRawUnsafe("PRAGMA journal_mode");
 const busy=await db.$queryRawUnsafe("PRAGMA busy_timeout");
 const check=await db.$queryRawUnsafe("PRAGMA quick_check(1)");
 const ok=check.length===1&&Object.values(check[0])[0]==="ok";
 const approvals=await db.captureApproval.count();
 console.log(JSON.stringify({journalMode:mode[0]?.journal_mode,busyTimeoutMs:Number(busy[0]?.timeout??0),quickCheck:ok?"ok":"failed",captureApprovals:approvals},null,2));
 if(!ok)process.exitCode=1;
}catch(error){
 console.error("[SQLite] Diagnóstico não concluído:",error.code||error.name);
 process.exitCode=1;
}finally{await db?.$disconnect();}
