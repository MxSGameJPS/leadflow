import test from "node:test";
import assert from "node:assert/strict";
import {selectWebsiteControls,runWebsiteControl} from "../src/services/places/websiteControl.js";

const lead={id:"a",name:"Padaria Estrela",city:"Dois Irmãos",location:"RS",phone:"(51) 99999-8888",site:"https://www.padariaestrela.com.br/",email:"contato@padariaestrela.com.br",instagram:"https://instagram.com/padariaestrela",notes:"private",stage:"novo",updatedAt:new Date().toISOString()};
const page={url:"https://padariaestrela.com.br/",title:lead.name,text:lead.city+" "+lead.phone};
const read=async()=>page;
test("selects at most five distinct eligible reference domains",()=>{
  const rows=[lead,{...lead,id:"b",site:page.url},{...lead,id:"c",site:"https://instagram.com/estrela"},{...lead,id:"d",site:"https://crossfit.com/gym/123"},{...lead,id:"e",site:"https://outra.com.br",name:"Outra"}];
  assert.deepEqual(selectWebsiteControls(rows,{limit:5}).map(x=>x.id),["a","e"]);
  assert.deepEqual(selectWebsiteControls(rows,{name:"outra"}).map(x=>x.id),["e"]);
  assert.throws(()=>selectWebsiteControls(rows,{limit:6}));
});
test("blind control hides reference domain, email and other private fields from discovery",async()=>{
  const calls=[];
  const result=await runWebsiteControl(lead,{search:async input=>{
    calls.push("search");
    assert.equal(input.site,null);
    for(const field of ["email","instagram","notes"])assert.equal(input[field],undefined);
    return [page.url];
  },read:async url=>{calls.push(url);return page;}});
  assert.equal(calls[0],"search");
  assert.equal(result.searchReturnedReference,true);
  assert.equal(result.attemptedReference,true);
  assert.equal(result.readReferenceDuringDiscovery,true);
  assert.equal(result.referenceStatus,"verified");
  assert.equal(result.matchesReference,true);
  assert.equal(lead.site,"https://www.padariaestrela.com.br/");
});
test("control distinguishes discovery omission from a working known reference",async()=>{
  const result=await runWebsiteControl(lead,{search:async()=>[],read});
  assert.equal(result.searchReturnedReference,false);
  assert.equal(result.matchesReference,false);
  assert.equal(result.referenceStatus,"verified");
  assert.equal(result.discoveryStatus,"not_verified");
});
test("control distinguishes navigation restriction from missing search result",async()=>{
  const result=await runWebsiteControl(lead,{search:async()=>[page.url],read:async()=>{throw Object.assign(new Error("blocked"),{code:1,stderr:"robots.txt denied access"});}});
  assert.equal(result.searchReturnedReference,true);
  assert.equal(result.attemptedReference,true);
  assert.equal(result.readReferenceDuringDiscovery,false);
  assert.equal(result.referenceStatus,"access_restricted");
  assert.equal(result.discoveryStatus,"access_restricted");
});
test("control never counts a different domain as rediscovery",async()=>{
  const other="https://estrela.com.br/";
  const result=await runWebsiteControl(lead,{search:async()=>[other],read:async url=>({...page,url})});
  assert.equal(result.discoveredSite,other);
  assert.equal(result.matchesReference,false);
  assert.equal(result.referenceStatus,"verified");
});

test("reference diagnostics expose boolean evidence without page contents or phone numbers",async()=>{
  const out=await runWebsiteControl(lead,{search:async()=>[page.url],read:async()=>({...page,text:"Outro município"})});
  assert.equal(out.referenceStatus,"not_verified");
  assert.deepEqual(out.referenceEvidence,{eligibleUrl:true,domainIdentity:true,titleMatches:true,cityMatches:false,phoneMatches:false});
  assert.equal(JSON.stringify(out).includes(lead.phone),false);
});
