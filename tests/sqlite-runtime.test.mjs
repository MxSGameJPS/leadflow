import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,rm} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {PrismaClient} from "@prisma/client";
import {sqliteRuntimeUrl,prepareSqliteRuntime} from "../scripts/lib/sqlite-runtime.mjs";
import {isSqliteBusy} from "../src/lib/sqliteErrors.js";

test("SQLite runtime preserves the existing database path and explicit URL options",()=>{
 assert.equal(sqliteRuntimeUrl("file:../data/leadflow.db"),"file:../data/leadflow.db?connection_limit=1&socket_timeout=5");
 assert.equal(sqliteRuntimeUrl("file:../data/leadflow.db?socket_timeout=9"),"file:../data/leadflow.db?socket_timeout=9&connection_limit=1");
 assert.equal(sqliteRuntimeUrl("file:E:/data/leadflow.db?connection_limit=2"),"file:E:/data/leadflow.db?connection_limit=2&socket_timeout=5");
 assert.throws(()=>sqliteRuntimeUrl("postgresql://localhost/test"));
 assert.throws(()=>sqliteRuntimeUrl("file::memory:"));
});
test("startup never changes journal mode when the CRM schema cannot be read",async()=>{
 const busy=Object.assign(Error("locked"),{code:"P1008"});
 await assert.rejects(prepareSqliteRuntime({captureApproval:{count:async()=>{throw busy}},$queryRawUnsafe:async()=>assert.fail("unexpected PRAGMA")}),busy);
 assert.equal(isSqliteBusy(busy),true);
 assert.equal(isSqliteBusy({code:"P2021"}),false);
});
test("SQLite WAL initialization is idempotent and readers can count during a write",async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),"leadflow-sqlite-"));
 const url=sqliteRuntimeUrl("file:"+path.join(dir,"test.db").replaceAll("\\","/"));
 const writer=new PrismaClient({datasourceUrl:url});
 const reader=new PrismaClient({datasourceUrl:url});
 let release;
 try{
  await writer.$executeRawUnsafe('CREATE TABLE "CaptureApproval" ("id" TEXT PRIMARY KEY NOT NULL)');
  await writer.$executeRawUnsafe('INSERT INTO "CaptureApproval" ("id") VALUES (\'before\')');
  const state=await prepareSqliteRuntime(writer);
  assert.equal(state.journalMode,"wal");
  assert.equal(state.busyTimeoutMs,5000);
  assert.equal((await prepareSqliteRuntime(reader)).journalMode,"wal");
  let ready;
  const inserted=new Promise(resolve=>{ready=resolve});
  const gate=new Promise(resolve=>{release=resolve});
  const transaction=writer.$transaction(async tx=>{
   await tx.$executeRawUnsafe('INSERT INTO "CaptureApproval" ("id") VALUES (\'during\')');
   ready();await gate;
  },{timeout:10000});
  try{
   await Promise.race([inserted,transaction]);
   assert.equal(await reader.captureApproval.count(),1);
  }finally{release();await transaction;}
  assert.equal(await reader.captureApproval.count(),2);
 }finally{release?.();await Promise.all([writer.$disconnect(),reader.$disconnect()]);await rm(dir,{recursive:true,force:true});}
});
