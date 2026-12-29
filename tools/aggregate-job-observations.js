"use strict";
// Normalize only evidence-reviewed whitepaper observations into this input. Never treats missing or partial observations as zero.
function aggregateJobObservations({asOf,panel,checks}){
const validDate=x=>typeof x==="string"&&/^\d{4}-\d\d-\d\d$/.test(x)&&!isNaN(Date.parse(x))&&new Date(x+"T00:00:00Z").toISOString().slice(0,10)===x;
const fail=(ok,msg)=>{if(!ok)throw Error(msg)};
fail(validDate(asOf)&&Array.isArray(panel)&&panel.length&&panel.every(x=>typeof x==="string"&&x.trim())&&new Set(panel).size===panel.length&&Array.isArray(checks),"invalid panel/check input");
const members=new Set(panel),eligible=new Map(),skipped=new Set(),allJobIds=new Map();
for(const c of checks){
if(c.asOf!==asOf)continue;
fail(members.has(c.companyId),"out-of-panel target: "+c.companyId);
if(c.complete!==true||c.companyVerified!==true||c.evidenceVerified!==true||c.collectionAndStoragePermitted!==true||c.publishPermissionVerified!==true){skipped.add(c.companyId);continue}
fail(!eligible.has(c.companyId),"duplicate company check: "+c.companyId);
fail(Array.isArray(c.activeJobIds)&&c.activeJobIds.every(x=>typeof x==="string"&&x.trim()),"missing active IDs");
const unique=[...new Set(c.activeJobIds)];
fail(unique.length>0||c.explicitZero===true,"empty partial list is not a confirmed zero");
fail(!(c.explicitZero===true&&unique.length>0),"contradictory zero");
for(const jobId of unique){fail(!allJobIds.has(jobId)||allJobIds.get(jobId)===c.companyId,"job ID linked to multiple companies");allJobIds.set(jobId,c.companyId)}
eligible.set(c.companyId,unique.length);
}
for(const companyId of skipped)fail(!eligible.has(companyId),"contradictory checks for "+companyId);
const successfulCompanies=eligible.size,activeListings=successfulCompanies?allJobIds.size:null;
return {asOf,publication:"REVIEW_REQUIRED",targetCompanies:panel.length,successfulCompanies,missingCompanies:panel.length-successfulCompanies,activeListings,estimatedVacancies:activeListings,coverage:successfulCompanies/panel.length,notes:"Research candidate only. Publication approval, scope and public evidence are separate."};
}
if(typeof module!=="undefined"&&module.exports)module.exports={aggregateJobObservations};
