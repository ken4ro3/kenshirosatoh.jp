"use strict";
const fs=require("node:fs"),assert=require("node:assert/strict");
const {generateDiscovery}=require("./generate-discovery.js");
const {generateResearch}=require("./generate-research.js");
const {aggregateJobObservations}=require("./aggregate-job-observations.js");
const read=p=>JSON.parse(fs.readFileSync(p,"utf8"));
const manifest=read("_data/space_hr_seo.json"),config=read("times/seo-config.json"),supplements=read("_data/space_hr_research_supplements.json"),previous=read("_data/space_hr_research.json");
const tree=Object.fromEntries(Object.entries(manifest.sources).map(([p,x])=>[p,x.sha]));
const asOf=previous.revisedOn;
const {stories}=generateDiscovery({tree,changed:{},previous:manifest,config,asOf});
const args={stories,manifest,config,supplements,previous,asOf};
const result=generateResearch(args);
assert.equal(result.data.total.stories,manifest.stats.stories);
assert.equal(result.data.total.occurrences,manifest.stats.occurrences);
assert.equal(result.data.months.reduce((sum,m)=>sum+m.newStories,0),manifest.stats.stories);
assert.equal(result.data.months.reduce((sum,m)=>sum+m.region.domestic+m.region.overseas,0),manifest.stats.stories);
assert.deepEqual(generateResearch({...args,previous:result.data}).files,result.files);
assert.throws(()=>generateResearch({...args,stories:stories.slice(1)}));
for(const [path,html] of Object.entries(result.files)){
 if(!path.endsWith(".html"))continue;
 const canonical="https://kenshirosatoh.jp/"+path.replace(/index\.html$/,"");
 assert.ok(html.includes('rel="canonical" href="'+canonical+'"'));
 assert.equal(JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1])["@graph"][0].url,canonical);
 assert.ok(!/docs\.google\.com|drive\.google\.com|script\.google\.com|chatgpt\.com/.test(html));
 for(const x of html.matchAll(/(?:href|src)="(\/[^"]*)"/g)){const u=x[1].split(/[?#]/)[0],p=u.slice(1)+(u.endsWith("/")?"index.html":"");assert.ok(result.files[p]||fs.existsSync(p),"broken link "+u);}
}
const synthetic={asOf:"2026-12-30",panel:["A","B","C"],checks:[]};
const mk=(companyId,activeJobIds,explicitZero=false)=>({asOf:synthetic.asOf,companyId,activeJobIds,explicitZero,complete:true,companyVerified:true,evidenceVerified:true,collectionAndStoragePermitted:true,publishPermissionVerified:true});
assert.equal(aggregateJobObservations(synthetic).activeListings,null);
assert.equal(aggregateJobObservations({...synthetic,checks:[mk("A",[],true)]}).activeListings,0);
const c=aggregateJobObservations({...synthetic,checks:[mk("A",["a","a","b"]),mk("B",[],true),{...mk("C",["c"]),complete:false}]});
assert.equal(c.activeListings,2);assert.equal(c.estimatedVacancies,2);assert.equal(c.successfulCompanies,2);
assert.throws(()=>aggregateJobObservations({...synthetic,checks:[mk("A",[])]}));
assert.throws(()=>aggregateJobObservations({...synthetic,checks:[mk("A",["a"]),mk("B",["a"])]}));
assert.throws(()=>aggregateJobObservations({...synthetic,checks:[mk("A",["a"]),{...mk("A",["b"]),complete:false}]}));
assert.equal(aggregateJobObservations({...synthetic,checks:[{...mk("A",["a"]),publishPermissionVerified:false}]}).activeListings,null);
console.log("Research corpus, canonical/schema/links, idempotency and job aggregate checks passed.");
