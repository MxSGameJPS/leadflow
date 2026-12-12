import assert from 'node:assert/strict';import {uniquePlaces,filterPlaceResults} from '../src/services/places/searchResults.js';const items=uniquePlaces([{placeId:'a',name:'Clínica',score:10,hasOwnSite:false},{placeId:'a',name:'duplicate'},{externalId:'b',name:'Bar',score:20,phone:'123',hasOwnSite:true},{name:'missing'}]);assert.equal(items.length,2);assert.equal(items[1].placeId,'b');assert.equal(filterPlaceResults(items,{query:'clinica'})[0].placeId,'a');assert.equal(filterPlaceResults(items,{presence:'no-site'}).length,1);assert.equal(filterPlaceResults(items,{presence:'phone'})[0].placeId,'b');assert.equal(filterPlaceResults(items)[0].placeId,'b');assert.equal(items[0].placeId,'a');console.log('Search results passed: duplicate IDs, accent search, filters and immutable sorting.');

// Exercise the actual UI handler and streaming transport with controlled bindings.
import { readPlaceSearchStream, mergePlaceUpdate } from "../src/services/places/searchStreamClient.js";
import { createPlaceSearchStream } from "../src/services/places/progressiveSearch.js";
const fs = await import("node:fs/promises");
const source = await fs.readFile(new URL("../src/components/LeadList/LeadList.jsx", import.meta.url), "utf8");
const handler = source.slice(source.indexOf("  async function runPlacesSearch(event) {"), source.indexOf("  function togglePlace")).trim();
const base = { results: [{placeId:"new",name:"New",hasOwnSite:false}],count:1,query:"Restaurante em Ivoti" };
const verified = { ...base.results[0], site:"https://example.com",hasOwnSite:true,websiteEnrichment:{status:"verified"} };
const final = {...base,results:[verified],websiteEnrichment:{eligible:1,verified:1,notVerified:0,failed:0,skipped:0,restricted:0}};
async function runHandler(mode="success") {
  let captured,resultContext,notice,selectionResets=0,searchingState=false,enrichingState=false;
  let resultPlaces=[{placeId:"old"}],progress={total:0,completed:0};
  const activeSearch={current:null};
  const filters={city:"Ivoti",category:"Restaurante"};
  const setters={
    setSearching:value=>searchingState=value,setEnriching:value=>enrichingState=value,
    setPlacesNotice:value=>notice=value,setSelected:()=>selectionResets++,
    setPlaces:value=>resultPlaces=typeof value==="function"?value(resultPlaces):value,
    setProgress:value=>progress=typeof value==="function"?value(progress):value,
    setResultFilters:value=>resultContext=value,setHasSearched:()=>{},setResultQuery:()=>{},setResultPresence:()=>{},
  };
  let release;
  const gate=new Promise(resolve=>release=resolve);
  const args={filters,searching:false,enriching:false,activeSearch,addingIds:new Set(),places:resultPlaces,uniquePlaces,mergePlaceUpdate,
    readPlaceSearchStream:async(input,{onEvent})=>{
      captured=input;filters.city="Outra";
      if(mode==="base_error") throw Error("provider failed");
      onEvent({type:"base",result:base});
      assert.equal(resultPlaces[0].websiteEnrichment.status,"pending");
      assert.equal(searchingState,false);
      assert.equal(enrichingState,true);
      if(mode==="cancel") await gate;
      if(mode==="enrichment_error") throw Error("stream failed");
      onEvent({type:"lead",item:verified});
      onEvent({type:"done",result:final});
    },...setters};
  const api=Function(...Object.keys(args),handler+";return {runPlacesSearch,cancelEnrichment};")(...Object.values(args));
  const pending=api.runPlacesSearch({preventDefault(){}});
  if(mode==="cancel") {
    // Simulate cancellation from the next React render where enriching is true.
    const cancel=Function(...Object.keys({...args,enriching:true}),handler+";return cancelEnrichment;")(...Object.values({...args,enriching:true}));
    cancel(); release();
  }
  await pending;
  assert.equal(captured.city,"Ivoti");
  assert.equal(searchingState,false);
  assert.equal(enrichingState,false);
  if(mode==="base_error"){assert.equal(resultPlaces[0].placeId,"old");assert.match(notice,/preservados/);return;}
  assert.equal(resultContext.city,"Ivoti");assert.equal(resultPlaces[0].placeId,"new");assert.equal(selectionResets,1);
  if(mode==="success"){assert.equal(resultPlaces[0].hasOwnSite,true);assert.equal(progress.completed,1);}
  if(mode==="enrichment_error")assert.equal(resultPlaces[0].websiteEnrichment.status,"interrupted");
  if(mode==="cancel")assert.equal(resultPlaces[0].websiteEnrichment.status,"cancelled");
}
for(const mode of ["success","base_error","enrichment_error","cancel"])await runHandler(mode);
console.log("Actual search handler passed: base-first rendering, selection preservation, cancellation and failure isolation.");

let releaseEnrichment;
const gate=new Promise(resolve=>releaseEnrichment=resolve);
const events=[];
const controller=new AbortController();
const stream=createPlaceSearchStream({},{
  signal:controller.signal,baseSearch:async()=>base,
  enrich:async(_base,{onProgress})=>{await gate;onProgress(verified);return final;},
});
await readPlaceSearchStream({},{
  signal:controller.signal,fetchImpl:async()=>new Response(stream),
  onEvent:event=>{events.push(event.type);if(event.type==="base")releaseEnrichment();},
});
assert.deepEqual(events,["base","lead","done"]);

const incomplete=new ReadableStream({start(c){c.enqueue(new TextEncoder().encode(JSON.stringify({type:"base",result:base})+"\n"));c.close();}});
await assert.rejects(readPlaceSearchStream({},{fetchImpl:async()=>new Response(incomplete),onEvent:()=>{}}),/antes da conclusão/);
const bytes=new TextEncoder().encode(JSON.stringify({type:"base",result:{...base,query:"São Leopoldo"}})+"\n"+JSON.stringify({type:"done",result:final})+"\n");
const chunks=new ReadableStream({start(c){for(const byte of bytes)c.enqueue(Uint8Array.of(byte));c.close();}});
let decoded;
await readPlaceSearchStream({},{fetchImpl:async()=>new Response(chunks),onEvent:event=>{if(event.type==="base")decoded=event.result.query;}});
assert.equal(decoded,"São Leopoldo");
console.log("Progressive transport passed: base before enrichment, incremental events, truncated streams and split UTF-8.");
