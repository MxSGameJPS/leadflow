import test from "node:test";
import assert from "node:assert/strict";
import {candidateUrl,emailDomainCandidate,verifyWebsite,enrichPlaceResults,websiteSearchProvider,classifyEnrichmentError,selectWebsiteCandidates,hasBusinessDomainIdentity,evaluateWebsiteEvidence,WEBSITE_VERIFICATION_VERSION} from "../src/services/places/websiteEnrichment.js";
import {extractExaResultUrls,searchExaWebsiteUrls,WEBSITE_SEARCH_OBJECTIVE} from "../src/services/places/exaWebsiteSearch.js";
import {normalizePlaceLead,classifyWebsite} from "../src/services/places/googlePlaces.js";

const filters={country:"BR",city:"Dois Irmãos",state:"RS",category:"Padaria"};
const lead=normalizePlaceLead({externalId:"a",name:"Padaria Estrela",phone:"(51) 99999-8888",site:"https://instagram.com/padariaestrela",rating:4.8,reviews:120},filters);
const page={url:"https://padariaestrela.com.br/",title:"Padaria Estrela | Início",text:"Dois Irmãos, RS — (51) 99999-8888"};
const result={filters,results:[lead],count:1};
const options={provider:"brave",key:"test",search:async()=>[page.url],read:async()=>page};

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

test("provider selection is explicit for Exa and preserves existing Brave behavior",()=>{
  assert.equal(websiteSearchProvider("auto","test"),"brave");
  assert.equal(websiteSearchProvider("auto",""),"none");
  assert.equal(websiteSearchProvider("exa",""),"exa");
  assert.equal(websiteSearchProvider("none","test"),"none");
});
test("Exa parser supports structured results and MCP text blocks",()=>{
  assert.deepEqual(extractExaResultUrls(JSON.stringify({results:[{url:page.url},{url:page.url}]})),[page.url]);
  assert.deepEqual(extractExaResultUrls(JSON.stringify({content:[{type:"text",text:"Title: Padaria Estrela\nURL: "+page.url+"\nText: example"}]})),[page.url]);
  assert.throws(()=>extractExaResultUrls(JSON.stringify({isError:true,content:[{type:"text",text:"Failure"}]})));
  assert.deepEqual(extractExaResultUrls("Text: visit "+page.url),[]);
});
test("Exa adapter uses MCPorter with sanitized query and bounded result count",async()=>{
  const urls=await searchExaWebsiteUrls({...lead,name:"Padaria & Estrela"},{run:async(command,args,opts)=>{
    assert.equal(command,"mcporter");
    assert.deepEqual(args,["call","exa.web_search_exa","query=Padaria Estrela Dois Irmãos RS site oficial","numResults=5","objective="+WEBSITE_SEARCH_OBJECTIVE,"--output","json"]);
    assert.equal(opts.timeoutMs,45000);
    return {stdout:JSON.stringify({results:[{url:page.url}]})};
  }});
  assert.deepEqual(urls,[page.url]);
});
test("Exa discovers a website without a corporate email or Brave key",async()=>{
  const out=await enrichPlaceResults(result,{...options,provider:"exa",key:"",exaSearch:async()=>["https://instagram.com/foo","http://127.0.0.1",page.url],read:async url=>{assert.equal(url,page.url);return page;}});
  assert.equal(out.results[0].site,page.url);
  assert.equal(out.websiteEnrichment.searchProvider,"exa");
  assert.equal(out.websiteEnrichment.searchRequests,1);
  assert.equal(out.websiteEnrichment.verified,1);
});
test("Exa does not overwrite a lead with a mismatched website",async()=>{
  const out=await enrichPlaceResults(result,{...options,provider:"exa",key:"",exaSearch:async()=>[page.url],read:async()=>({...page,title:"Outra empresa"})});
  assert.equal(out.results[0].site,lead.site);
  assert.equal(out.websiteEnrichment.verified,0);
});
test("Exa errors stop additional queries and preserve leads",async()=>{
  const out=await enrichPlaceResults({...result,results:Array.from({length:5},(_,i)=>({...lead,placeId:String(i)}))},{...options,provider:"exa",key:"",exaSearch:async()=>{throw Error("unavailable")}});
  assert.ok(out.websiteEnrichment.searchRequests<=2);
  assert.equal(out.websiteEnrichment.verified,0);
  assert.equal(out.websiteEnrichment.failed+out.websiteEnrichment.skipped,5);
});
test("Exa search budget is bounded per search",async()=>{
  const out=await enrichPlaceResults({...result,results:Array.from({length:25},(_,i)=>({...lead,placeId:String(i)}))},{...options,provider:"exa",key:"",exaSearch:async()=>[page.url]});
  assert.equal(out.websiteEnrichment.searchRequests,20);
  assert.equal(out.websiteEnrichment.verified,20);
  assert.equal(out.websiteEnrichment.skipped,5);
});

test("Exa errors in nested JSON cannot become candidate URLs",()=>{
  const error={isError:true,content:[{type:"text",text:"URL: "+page.url}]};
  assert.throws(()=>extractExaResultUrls(JSON.stringify(error)),/falha de pesquisa/);
  assert.throws(()=>extractExaResultUrls(JSON.stringify({content:[{type:"text",text:JSON.stringify(error)}]})),/falha de pesquisa/);
  assert.throws(()=>extractExaResultUrls(JSON.stringify({results:[{url:page.url}],error:"quota"})),/falha de pesquisa/);
});

test("Exa search distinguishes protocol errors and missing candidate URLs",async()=>{
  await assert.rejects(searchExaWebsiteUrls(lead,{run:async()=>({stdout:JSON.stringify({isError:true})})}),{code:"EXA_PROTOCOL_ERROR"});
  await assert.rejects(searchExaWebsiteUrls(lead,{run:async()=>({stdout:JSON.stringify({results:[]})})}),{code:"EXA_NO_URLS"});
});

test("Exa JSON output preserves multiline search results without treating embedded references as results",async()=>{
  const output={content:[{type:"text",text:["Title: example.com (Q306656)","URL: https://www.wikidata.org/wiki/Q306656","Highlights:","https://www.iana.org/domains/reserved","official website","https://example.com","","---","","Title: Example.com","URL: https://en.wikipedia.org/wiki/Example.com","Highlights:","...","","---","","Title: Example.com","URL: https://r.jina.ai/https:/example.com","Highlights:","URL Source: https://example.com/"].join("\n"),_meta:{searchTime:87.4}}]};
  const expected=["https://www.wikidata.org/wiki/Q306656","https://en.wikipedia.org/wiki/Example.com","https://r.jina.ai/https:/example.com"];
  assert.deepEqual(extractExaResultUrls(JSON.stringify(output)),expected);
  assert.deepEqual(extractExaResultUrls(output.content[0].text),expected);
  assert.deepEqual(extractExaResultUrls(JSON.stringify(output.content[0].text)),expected);
  for(const url of expected) assert.equal(candidateUrl(url),null);
  const urls=await searchExaWebsiteUrls(lead,{run:async(_command,args)=>{assert.deepEqual(args.slice(-2),["--output","json"]);return {stdout:JSON.stringify(output)};}});
  assert.deepEqual(urls,expected);
});

test("enrichment diagnostics distinguish search failures from navigation failures and skipped leads",async()=>{
  const unavailable=Object.assign(new Error("private diagnostic"),{code:"COMMAND_TIMEOUT"});
  const out=await enrichPlaceResults({...result,results:[lead,{...lead,phone:null}]},{...options,provider:"exa",key:"",exaSearch:async()=>{throw unavailable}});
  assert.equal(out.websiteEnrichment.statusCounts.search_error,1);
  assert.equal(out.websiteEnrichment.statusCounts.insufficient_identity,1);
  assert.equal(out.websiteEnrichment.errorCounts["search:COMMAND_TIMEOUT"],1);
  assert.equal(out.websiteEnrichment.candidatePages,0);
  assert.ok(!JSON.stringify(out.websiteEnrichment).includes("private diagnostic"));
  const nav=await enrichPlaceResults(result,{...options,read:async()=>{throw Object.assign(new Error("private diagnostic"),{code:"ENOENT"})}});
  assert.equal(nav.websiteEnrichment.statusCounts.verification_error,1);
  assert.equal(nav.websiteEnrichment.errorCounts["navigation:ENOENT"],1);
  assert.equal(nav.websiteEnrichment.candidatePages,1);
});

test("browser error classification preserves exit codes without leaking subprocess details",()=>{
  assert.equal(classifyEnrichmentError({code:1,stderr:"private path"},"navigation"),"BROWSER_EXIT_1");
  assert.equal(classifyEnrichmentError({code:1,stderr:"robots.txt denied access"},"navigation"),"ROBOTS_RESTRICTED");
  assert.equal(classifyEnrichmentError({code:1,stderr:"HTTP status 403"},"navigation"),"HTTP_403");
  assert.equal(classifyEnrichmentError({code:1,stderr:"TLS handshake failed"},"navigation"),"TLS_ERROR");
  assert.equal(classifyEnrichmentError({code:1,stderr:"failed to resolve host"},"navigation"),"DNS_ERROR");
  assert.equal(classifyEnrichmentError({code:1,stderr:"navigation timed out"},"navigation"),"TIMEOUT");
  assert.equal(classifyEnrichmentError({killed:true,signal:"SIGTERM"},"navigation"),"TIMEOUT");
  assert.equal(classifyEnrichmentError({name:"AbortError",code:"ABORT_ERR",killed:true},"navigation"),"ABORT_ERR");
  assert.equal(classifyEnrichmentError(new SyntaxError("private response"),"navigation"),"INVALID_JSON");
  assert.equal(classifyEnrichmentError({code:"SECRET_CONTENT",stderr:"private"},"navigation"),"UNKNOWN");
});
test("navigation diagnostics count successful reads separately from attempted visits",async()=>{
  const out=await enrichPlaceResults(result,{...options,search:async()=>["https://failed.example.com",page.url],read:async url=>{
    if(url!==page.url) throw Object.assign(new Error("private"),{code:1,stderr:"HTTP 403"});
    return page;
  }});
  assert.equal(out.websiteEnrichment.candidatePages,2);
  assert.equal(out.websiteEnrichment.readablePages,1);
  assert.equal(out.websiteEnrichment.errorCounts["navigation:HTTP_403"],1);
  assert.equal(out.websiteEnrichment.verified,1);
  assert.equal(out.websiteEnrichment.failed,0);
});
test("invalid browser response shape is reported as a navigation error",async()=>{
  const out=await enrichPlaceResults(result,{...options,read:async()=>({unexpected:true})});
  assert.equal(out.websiteEnrichment.readablePages,0);
  assert.equal(out.websiteEnrichment.failed,1);
  assert.equal(out.websiteEnrichment.errorCounts["navigation:INVALID_JSON"],1);
});

test("candidate selection prefers distinct hosts and removes normalized duplicate URLs",()=>{
  assert.deepEqual(selectWebsiteCandidates(["https://a.com/#one","https://a.com/#two","https://a.com/contact","https://www.a.com/","https://b.com/","https://c.com/","https://instagram.com/foo"]),["https://a.com/","https://b.com/","https://c.com/"]);
  assert.deepEqual(selectWebsiteCandidates(["https://a.com/#one","https://a.com/contact","https://b.com/"],["https://a.com/"]),["https://b.com/","https://a.com/contact"]);
});
test("robots restrictions are inconclusive and not counted as technical failures",async()=>{
  const blocked=Object.assign(new Error("restricted"),{code:1,stderr:"robots.txt denied access"});
  const out=await enrichPlaceResults(result,{...options,read:async()=>{throw blocked}});
  assert.equal(out.websiteEnrichment.restricted,1);
  assert.equal(out.websiteEnrichment.failed,0);
  assert.equal(out.websiteEnrichment.notVerified,0);
  assert.equal(out.websiteEnrichment.status,"partial");
  assert.equal(out.results[0].websiteEnrichment.status,"access_restricted");
  assert.equal(out.results[0].site,lead.site);
});
test("technical errors remain failures when a different candidate is restricted",async()=>{
  const out=await enrichPlaceResults(result,{...options,search:async()=>["https://a.com/",page.url],read:async url=>{
    throw Object.assign(new Error("unavailable"),{code:1,stderr:url===page.url?"DNS resolution failed":"robots.txt denied access"});
  }});
  assert.equal(out.websiteEnrichment.failed,1);
  assert.equal(out.websiteEnrichment.restricted,0);
  assert.equal(out.websiteEnrichment.errorCounts["navigation:ROBOTS_RESTRICTED"],1);
  assert.equal(out.websiteEnrichment.errorCounts["navigation:DNS_ERROR"],1);
});
test("a verified website takes precedence over a restricted candidate",async()=>{
  const out=await enrichPlaceResults(result,{...options,search:async()=>["https://a.com/",page.url],read:async url=>{
    if(url===page.url)return page;
    throw Object.assign(new Error("restricted"),{code:1,stderr:"robots.txt denied access"});
  }});
  assert.equal(out.websiteEnrichment.verified,1);
  assert.equal(out.websiteEnrichment.restricted,0);
  assert.equal(out.websiteEnrichment.failed,0);
});

test("progress emits one terminal update for every eligible lead",async()=>{
  const missing={...lead,placeId:"missing",phone:null};
  const existing={...lead,placeId:"existing",hasOwnSite:true};
  const events=[];
  const out=await enrichPlaceResults({...result,results:[lead,missing,existing]},{...options,onProgress:item=>events.push(item)});
  assert.equal(events.length,2);
  assert.deepEqual(events.map(item=>item.websiteEnrichment.status).sort(),["insufficient_identity","verified"]);
  assert.equal(out.results[2],existing);
});
test("cancelled enrichment stops new searches and preserves original lead data",async()=>{
  const controller=new AbortController();
  controller.abort();
  const events=[];
  const out=await enrichPlaceResults(result,{...options,signal:controller.signal,onProgress:item=>events.push(item),search:async()=>assert.fail("must not query"),read:async()=>assert.fail("must not navigate")});
  assert.equal(out.websiteEnrichment.skipped,1);
  assert.equal(out.results[0].websiteEnrichment.status,"cancelled");
  assert.equal(out.results[0].site,lead.site);
  assert.equal(events.length,1);
});

test("real CRM false positives are rejected even with matching title, locality and phone",()=>{
  const cases=[
    ["Coe - Centro de Odontologia Estética Andrei Sbroglio","Dois Irmãos","https://guiafacil.com/site/coe-centro-de-odontologia-estetica-andrei-sbroglio/dois-irmaos/rs/85802484"],
    ["Radio X Radiologia Odontológica","Dois Irmãos","https://www.superplano.com.br/outros-estabelecimentos/radio-x-radiologia-odontologica-7840055"],
    ["Fe Correia Clinic","Ivoti","https://portalmicropigmentacao.com.br/clinicas/fe-correia-clinic/"],
  ];
  for(const [name,city,url] of cases){
    const business={name,city,phone:lead.phone};
    assert.equal(candidateUrl(url),null);
    assert.equal(classifyWebsite(url).hasOwnSite,false);
    assert.equal(verifyWebsite(business,{url,title:name,text:city+" "+lead.phone}),null);
  }
});
test("unknown third-party domains cannot verify a business merely by repeating its contact details",()=>{
  for(const url of ["https://novoguia.com.br/empresas/padariaestrela","https://padariaestrela.novoguia.com.br/","https://novoguia.com.br/padariaestrela","https://padariaestrela.com.br/diretorio/empresa","https://padariaestrela.com.br/%64iretorio/empresa"]){
    assert.equal(verifyWebsite(lead,{...page,url}),null,url);
  }
});
test("domain identity accepts a compatible brand on an explicit supported domain and rejects weak matches",()=>{
  assert.equal(hasBusinessDomainIdentity("Padaria Estrela","https://www.padaria-estrela.com.br/"),true);
  assert.equal(hasBusinessDomainIdentity("Fe Correia Clinic","https://fecorreia.com.br/"),true);
  assert.equal(hasBusinessDomainIdentity("Padaria Estrela","https://padaria.com.br/"),false);
  assert.equal(hasBusinessDomainIdentity("Padaria Estrela","https://padariaestrela-portal.com.br/"),false);
  assert.equal(verifyWebsite(lead,page).verificationVersion,WEBSITE_VERIFICATION_VERSION);
});
test("unknown directory matches do not change CRM search opportunity scoring",async()=>{
  const out=await enrichPlaceResults(result,{...options,search:async()=>["https://novoguia.com.br/padariaestrela"],read:async()=>({...page,url:"https://novoguia.com.br/padariaestrela"})});
  assert.equal(out.results[0].site,lead.site);
  assert.equal(out.results[0].score,lead.score);
  assert.equal(out.results[0].hasOwnSite,false);
  assert.equal(out.websiteEnrichment.verified,0);
});

test("Rocca CrossFit affiliate profile is not a locally owned website",()=>{
  const business={name:"Rocca CrossFit",city:"Dois Irmãos",phone:lead.phone};
  const url="https://www.crossfit.com/gym/35737/rocca-crossfit";
  assert.equal(classifyWebsite(url).hasOwnSite,false);
  assert.equal(candidateUrl(url),null);
  assert.equal(hasBusinessDomainIdentity(business.name,url),false);
  assert.equal(verifyWebsite(business,{url,title:business.name,text:business.city+" "+business.phone}),null);
  assert.equal(hasBusinessDomainIdentity(business.name,"https://roccacrossfit.com.br/"),true);
  assert.equal(hasBusinessDomainIdentity(business.name,"https://rocca.com.br/"),true);
});
test("a shared brand or surname alone cannot establish a multiword local identity",()=>{
  for(const [name,url] of [
    ["Rocca CrossFit","https://crossfit.com.br/"],
    ["Estrela Rede Exemplo","https://redeexemplo.com.br/"],
    ["Fe Correia Clinic","https://correia.com.br/"],
    ["Aurora Rede Exemplo","https://exemplo.com.br/"],
    ["Aurora Rede Exemplo","https://aurora.com.br/"],
  ]) assert.equal(hasBusinessDomainIdentity(name,url),false,name+" "+url);
  assert.equal(hasBusinessDomainIdentity("Fe Correia Clinic","https://fecorreia.com.br/"),true);
  assert.equal(hasBusinessDomainIdentity("Aurora Rede Exemplo","https://auroraredeexemplo.com.br/"),true);
});
test("affiliate and numbered branch listing paths cannot establish local website ownership",()=>{
  for(const pathname of ["/affiliate/123","/franquias/estrela","/gym/123/estrela","/lojas/123/estrela","/locations/123/estrela","/%61ffiliates/123"]) {
    const url=page.url.replace(/\/$/,"")+pathname;
    assert.equal(hasBusinessDomainIdentity(lead.name,url),false,url);
    assert.equal(verifyWebsite(lead,{...page,url}),null);
  }
  assert.equal(verifyWebsite(lead,{...page,url:page.url+"contato"}).site,page.url+"contato");
});

test("professional descriptors permit full personal identities without accepting partial names",()=>{
  for(const [name,url] of [
    ["Psicóloga Simone Rohr","https://simonerohr.com.br/"],
    ["Psicóloga Daiana Berlitz","https://psicodaianaberlitz.com.br/"],
    ["Psicóloga Mariana Rosa","https://marianarosapsicologa.com/"],
  ]) assert.equal(hasBusinessDomainIdentity(name,url),true);
  for(const url of ["https://psico.com.br/","https://rohr.com.br/","https://psicosimone.com.br/","https://simonerohr.portal.com.br/"])
    assert.equal(hasBusinessDomainIdentity("Psicóloga Simone Rohr",url),false);
});
test("professional title can be omitted but the full identity and contact checks remain mandatory",()=>{
  const business={name:"Psicóloga Simone Rohr",city:"Dois Irmãos",phone:lead.phone};
  const candidate={url:"https://simonerohr.com.br/",title:"Simone Rohr | Psicologia",text:business.city+" "+business.phone};
  assert.ok(verifyWebsite(business,candidate));
  assert.equal(verifyWebsite(business,{...candidate,title:"Simone"}),null);
  const evidence=evaluateWebsiteEvidence(business,{...candidate,text:"Outra cidade (51) 99999-0000"});
  assert.deepEqual(evidence,{eligibleUrl:true,domainIdentity:true,titleMatches:true,cityMatches:false,phoneMatches:false});
});
