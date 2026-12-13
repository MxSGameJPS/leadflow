import test from "node:test";
import assert from "node:assert/strict";
import { eligibleForWebsiteReview, selectWebsiteReviewBatch, reviewCrmWebsites, applyWebsiteReview, REVIEW_MAX_AGE_MS } from "../src/services/places/crmWebsiteReview.js";

const now=Date.now();
const checkedAt=new Date(now).toISOString();
const base={id:"a",name:"Padaria Exemplo",city:"Ivoti",location:"RS",phone:"(51) 99999-8888",site:null,weakSite:true,stage:"novo",updatedAt:checkedAt,notes:"preservar",score:90,grade:"A"};
const site="https://padariaexemplo.com.br/";
const finding={status:"verified",evidence:"Domínio compatível com a marca, nome no título, cidade e telefone correspondentes",verificationVersion:4,checkedAt};
const verified={...base,site,websiteEnrichment:finding,score:45,grade:"C",offer:"Auditoria e reformulação de site"};
const makeReport=async()=>reviewCrmWebsites([base],{enrich:async()=>({results:[verified],websiteEnrichment:{verified:1}})});

test("selects bounded Brazilian CRM batches and excludes existing sites and closed opportunities",()=>{
  assert.equal(eligibleForWebsiteReview(base),true);
  for(const patch of [{site},{stage:"ganho"},{stage:"perdido"},{stage:"proposta_rejeitada"},{phone:null},{location:"Lisboa"},{updatedAt:null}])assert.equal(eligibleForWebsiteReview({...base,...patch}),false);
  assert.equal(eligibleForWebsiteReview({...base,site:"https://instagram.com/padaria"}),true);
  const rows=[{...base,id:"b"},base,{...base,id:"c"}];
  assert.deepEqual(selectWebsiteReviewBatch(rows,{limit:1,offset:1}).batch.map(x=>x.id),["b"]);
  assert.throws(()=>selectWebsiteReviewBatch(rows,{limit:21}));
});
test("review does not mutate lead data and only proposes confirmed websites",async()=>{
  const original={...base};
  const report=await makeReport();
  assert.deepEqual(base,original);
  assert.equal(report.items[0].proposedSite,site);
  assert.equal(report.items[0].proposedScore,45);
  assert.equal(report.items[0].previousUpdatedAt,checkedAt);
  assert.equal(report.items[0].previousSite,null);
  assert.ok(!("phone" in report.items[0]));
  const partial=await reviewCrmWebsites([base],{enrich:async()=>({results:[{...verified,websiteEnrichment:{status:"access_restricted"}}],websiteEnrichment:{restricted:1}})});
  assert.equal(partial.items[0].proposedSite,null);
});
test("apply writes only website fields and reports conflicts",async()=>{
  const report=await makeReport();
  let writes=0;
  const outcome=await applyWebsiteReview(report,{compareAndSet:async(item,patch)=>{
    writes++;
    assert.equal(item.previousUpdatedAt,checkedAt);
    assert.deepEqual(patch,{site,weakSite:false});
    return false;
  }});
  assert.equal(writes,1);
  assert.deepEqual(outcome,[{id:"a",status:"conflict"}]);
});
test("apply refuses expired reports, duplicate leads and prohibited candidate URLs",async()=>{
  const report=await makeReport();
  const compareAndSet=async()=>assert.fail("must not write");
  await assert.rejects(applyWebsiteReview({...report,createdAt:new Date(now-REVIEW_MAX_AGE_MS-1000).toISOString()},{compareAndSet}));
  await assert.rejects(applyWebsiteReview({...report,items:[report.items[0],report.items[0]]},{compareAndSet}));
  await assert.rejects(applyWebsiteReview({...report,items:[{...report.items[0],proposedSite:"http://127.0.0.1"}]},{compareAndSet}));
});
test("apply ignores inconclusive records and keeps other items eligible after a write error",async()=>{
  const report=await makeReport();
  const items=[{...report.items[0],id:"x",status:"access_restricted"},report.items[0],{...report.items[0],id:"b"}];
  const result=await applyWebsiteReview({...report,items},{compareAndSet:async item=>{
    if(item.id==="a")throw Error("write failed");
    assert.equal(item.id,"b");return true;
  }});
  assert.deepEqual(result.map(x=>x.status),["ignored","write_error","updated"]);
});

test("legacy review reports cannot be applied even with fresh timestamps",async()=>{
  const report=await makeReport();
  assert.equal(report.version,4);
  const compareAndSet=async()=>assert.fail("legacy report must not write");
  for(const version of [1,2,3]) await assert.rejects(applyWebsiteReview({...report,version},{compareAndSet}),/versão anterior/);
  for(const verificationVersion of [1,2,3]) await assert.rejects(applyWebsiteReview({...report,items:[{...report.items[0],verificationVersion}]},{compareAndSet}),/Confirmação inválida/);
});
test("report generation and application reject unverified domain identity",async()=>{
  const unrelated="https://novoguia.com.br/padariaexemplo";
  const report=await reviewCrmWebsites([base],{enrich:async()=>({results:[{...verified,site:unrelated}],websiteEnrichment:{verified:1}})});
  assert.equal(report.items[0].status,"not_verified");
  assert.equal(report.items[0].proposedSite,null);
  const valid=await makeReport();
  for(const proposedSite of [unrelated,"https://guiafacil.com/site/padariaexemplo","https://padariaexemplo.com.br/diretorio/empresa"]){
    await assert.rejects(applyWebsiteReview({...valid,items:[{...valid.items[0],proposedSite}]},{compareAndSet:async()=>assert.fail("invalid domain must not write")}));
  }
});

test("affiliate match from a prior report cannot be applied under the current version",async()=>{
  const report=await makeReport();
  const item={...report.items[0],name:"Rocca CrossFit",proposedSite:"https://www.crossfit.com/gym/35737/rocca-crossfit"};
  const compareAndSet=async()=>assert.fail("affiliate must not write");
  await assert.rejects(applyWebsiteReview({...report,items:[item]},{compareAndSet}),/Confirmação inválida/);
  await assert.rejects(applyWebsiteReview({...report,version:2,items:[{...item,verificationVersion:2}]},{compareAndSet}),/versão anterior/);
});
