import test from "node:test";
import assert from "node:assert/strict";
import {candidateUrl,emailDomainCandidate,verifyWebsite,enrichPlaceResults} from "../src/services/places/websiteEnrichment.js";
import {normalizePlaceLead} from "../src/services/places/googlePlaces.js";

const filters={country:"BR",city:"Dois Irmãos",state:"RS",category:"Padaria"};
const lead=normalizePlaceLead({externalId:"a",name:"Padaria Estrela",phone:"(51) 99999-8888",site:"https://instagram.com/padariaestrela",rating:4.8,reviews:120},filters);
const page={url:"https://padariaestrela.com.br/",title:"Padaria Estrela | Início",text:"Dois Irmãos, RS — (51) 99999-8888"};
const result={filters,results:[lead],count:1};
const options={key:"test",search:async()=>[page.url],read:async()=>page};

test("rejects non-web URLs, private literal addresses, and known directories or social networks",()=>{
  for(const url of ["file:///etc/passwd","http://127.0.0.1","http://[::1]","https://a.internal","https://facebook.com/foo","https://tripadvisor.com.br/foo","https://user:pass@example.com","https://example.com:8080"])assert.equal(candidateUrl(url),null,url);
});
test("requires name, locality and matching phone on the candidate page",()=>{
  assert.equal(verifyWebsite(lead,page)?.site,page.url);
  for(const change of [{title:"Padaria Outra"},{text:"Porto Alegre (51) 99999-8888"},{text:"Dois Irmãos (51) 99999-0000"},{url:"https://guiamais.com.br/padaria"}])assert.equal(verifyWebsite(lead,{...page,...change}),null);
});
test("verified site changes presence, offer and score without losing Instagram or original identifiers",async()=>{
  const out=await enrichPlaceResults(result,options);
  const item=out.results[0];
  assert.equal(item.site,page.url);
  assert.equal(item.hasOwnSite,true);
  assert.equal(item.weakSite,false);
  assert.equal(item.presenceType,"Site próprio");
  assert.equal(item.instagram,lead.instagram);
  assert.equal(item.placeId,lead.placeId);
  assert.equal(item.offer,"Auditoria e reformulação de site");
  assert.equal(out.websiteEnrichment.verified,1);
  assert.equal(lead.hasOwnSite,false);
});
test("failure or missing configuration preserves original data",async()=>{
  for(const opts of [{...options,key:""},{...options,read:async()=>{throw Error("unavailable")}},{...options,search:async()=>[]}]) {
    const out=await enrichPlaceResults(result,opts);
    assert.equal(out.results[0].site,lead.site);
    assert.equal(out.results[0].hasOwnSite,false);
    assert.equal(out.websiteEnrichment.verified,0);
  }
});
test("existing sites are not queried; missing identity is not guessed",async()=>{
  const existing={...lead,hasOwnSite:true,site:page.url};
  const unknown={...lead,phone:null};
  const out=await enrichPlaceResults({...result,results:[existing,unknown]}, {...options,search:async()=>{throw Error("must not query")}});
  assert.equal(out.results[0],existing);
  assert.equal(out.results[1].websiteEnrichment.status,"insufficient_identity");
  assert.equal(out.websiteEnrichment.skipped,1);
});

test("unavailable browser prevents paid searches",async()=>{
  const out=await enrichPlaceResults(result,{...options,check:async()=>{throw Error("missing binary")},search:async()=>{assert.fail("must not query")}});
  assert.equal(out.websiteEnrichment.status,"browser_unavailable");
  assert.equal(out.results[0].site,lead.site);
});

test("business email candidate works without an external search key",async()=>{
  assert.equal(emailDomainCandidate("contato@padariaestrela.com.br"),page.url);
  for(const email of ["x@gmail.com","x@outlook.com","x@localhost","bad","x@facebook.com"])assert.equal(emailDomainCandidate(email),null);
  const out=await enrichPlaceResults({...result,results:[{...lead,email:"contato@padariaestrela.com.br"}]},{...options,key:"",search:async()=>assert.fail("must not query")});
  assert.equal(out.results[0].site,page.url);
  assert.equal(out.websiteEnrichment.verified,1);
  assert.equal(out.websiteEnrichment.webSearchConfigured,false);
});
test("successful email domain verification does not consume search credits",async()=>{
  const out=await enrichPlaceResults({...result,results:[{...lead,email:"contato@padariaestrela.com.br"}]},{...options,search:async()=>assert.fail("must not query")});
  assert.equal(out.websiteEnrichment.verified,1);
});
