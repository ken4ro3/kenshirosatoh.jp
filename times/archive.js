(()=>{
"use strict";
const $=id=>document.getElementById(id);
const box=$("archive-search"),query=$("issue-query"),scope=$("search-scope"),status=$("search-status"),results=$("search-results"),list=$("search-result-list"),more=$("search-more"),empty=$("search-empty"),clear=$("search-clear"),issues=$("issues"),editions=$("edition-grid");
if(!box||!query||!status||!results||!list||!empty||!more||!clear)return;
const allowed=/^\/times\/(?:weekly-)?\d{4}-\d{2}-\d{2}\.html$/;
const space=s=>String(s||"").replace(/\s+/g," ").trim();
const norm=s=>space(s).normalize("NFKC").toLowerCase().replace(/(\d{4})[年./-](\d{1,2})(?:[月./-](\d{1,2})日?)?/g,(_,y,m,d)=>y+"-"+m.padStart(2,"0")+(d?"-"+d.padStart(2,"0"):""));
const node=(tag,cls,content)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(content!==undefined)e.textContent=content;return e;};
const doc=html=>new DOMParser().parseFromString(html,"text/html");
const get=async(path,json=false)=>{const res=await fetch(path,{cache:"no-cache",credentials:"same-origin"});if(!res.ok)throw Error("HTTP "+res.status);return json?res.json():res.text();};
const extractIssues=(d,edition)=>{
 const out=[];
 for(const card of d.querySelectorAll("#issues .issue-card")){
  const a=card.querySelector("h2 a"),date=card.dataset.date;
  if(!a||!date)continue;
  const u=new URL(a.getAttribute("href"),location.origin+"/times/"+edition+"/");
  if(u.origin!==location.origin||!allowed.test(u.pathname))continue;
  out.push({path:u.pathname,date,edition,title:space(a.textContent),summary:space(card.querySelector("p")?.textContent)});
 }
 return out;
};
const extractRecords=d=>{
 const out=[];
 for(const e of d.querySelectorAll("main article.story[id], main section.weekly-section[id]")){
  const story=e.matches("article.story"),anchor=e.id;
  if(!story&&["news","references"].includes(anchor))continue;
  const h=e.querySelector(story?"h2,h3":"h2");
  if(!h||!anchor)continue;
  const c=e.cloneNode(true);c.querySelector("h2,h3")?.remove();
  c.querySelectorAll("script,style").forEach(x=>x.remove());
  out.push({anchor,title:space(h.textContent),tag:story?space(e.querySelector(".tag")?.textContent):"週刊分析",body:space(Array.from(c.children).map(x=>x.textContent).join(" ")),kind:story?"news":"analysis"});
 }
 return out;
};
const validRecords=rows=>Array.isArray(rows)&&rows.length>0&&rows.every(r=>r&&typeof r.anchor==="string"&&r.anchor.length&&typeof r.title==="string"&&typeof r.body==="string"&&["news","analysis"].includes(r.kind));
let cache=null,loading=null,timer=null,revision=0,shown=30,found=[];
async function load(){
 if(cache)return cache;
 if(loading)return loading;
 loading=(async()=>{
  const pageScope=box.dataset.scope;
  const categories=pageScope==="all"?["daily","weekly"]:[pageScope];
  const failures=[];
  const [sets,raw]=await Promise.all([
   Promise.all(categories.map(async ed=>{try{return extractIssues(pageScope===ed?document:doc(await get("/times/"+ed+"/")),ed);}catch(err){failures.push(ed);return [];}})),
   get("/times/search-index.json",true).catch(()=>null)
  ]);
  const all=sets.flat().sort((a,b)=>b.date.localeCompare(a.date)||a.edition.localeCompare(b.edition));
  const indexed=raw?.version===1&&raw.issues&&typeof raw.issues==="object"?raw.issues:{};
  const records=new Map(),missing=[];
  for(const issue of all){const row=indexed[issue.path];if(validRecords(row))records.set(issue.path,row);else missing.push(issue);}
  // New public issues become searchable immediately even before the cached index is refreshed.
  let next=0;
  await Promise.all(Array.from({length:Math.min(5,missing.length)},async()=>{
   while(next<missing.length){
    const item=missing[next++];
    try{const parts=extractRecords(doc(await get(item.path)));if(!parts.length)throw Error("No article sections");records.set(item.path,parts);}
    catch(err){failures.push(item.path);records.set(item.path,[]);}
   }
  }));
  cache={all,records,failures};return cache;
 })().finally(()=>{loading=null;});
 return loading;
}
function snippet(body,words){
 const t=space(body);if(!t)return "";
 const low=norm(t);
 const positions=words.map(w=>low.indexOf(w)).filter(i=>i>=0);
 const at=positions.length?Math.min(...positions):0;
 const start=Math.max(0,at-45),end=Math.min(t.length,start+155);
 return (start?"…":"")+t.slice(start,end)+(end<t.length?"…":"");
}
function show(){
 list.replaceChildren();
 const q=norm(query.value).split(/\s+/).filter(Boolean);
 for(const r of found.slice(0,shown)){
  const card=node("article","search-result");
  const label=r.issue.edition==="daily"?"Daily Brief":"Weekly Review";
  const tag=r.part?.tag||"号全体";
  card.append(node("div","meta",r.issue.date+" ｜ "+label+" ｜ "+tag));
  const h=node("h2"),a=node("a","",r.part?.title||r.issue.title);
  a.href=r.issue.path+(r.part?"#"+encodeURIComponent(r.part.anchor):"");
  h.append(a);card.append(h,node("p","",snippet(r.part?.body||r.issue.summary,q)));
  list.append(card);
 }
 more.hidden=found.length<=shown;
 empty.hidden=found.length>0||Boolean(cache?.failures.length);
 const failures=cache?.failures.length||0;
 status.textContent=found.length+"件"+(found.length>shown?"（"+shown+"件表示）":"")+"の検索結果"+(failures?"。一部の号を取得できませんでした。":"");
}
async function search(){
 const id=++revision,words=norm(query.value).split(/\s+/).filter(Boolean);
 shown=30;clear.hidden=!words.length;
 if(!words.length){
  results.hidden=true;if(issues)issues.hidden=false;if(editions)editions.hidden=false;
  status.textContent=issues?"全"+issues.querySelectorAll(".issue-card").length+"号":"";
  return;
 }
 if(issues)issues.hidden=true;if(editions)editions.hidden=true;
 results.hidden=false;list.replaceChildren();empty.hidden=true;more.hidden=true;status.textContent="公開記事を検索しています…";
 try{
  const data=await load();if(id!==revision)return;
  const selected=scope?.value||box.dataset.scope;
  found=[];
  for(const issue of data.all){
   if(selected!=="all"&&selected!==issue.edition)continue;
   const parts=data.records.get(issue.path)||[];
   const matches=parts.filter(part=>{
    const hay=norm([part.title,part.tag,part.body,issue.date].join(" "));
    return words.every(w=>hay.includes(w));
   });
   for(const part of matches)found.push({issue,part});
   if(!matches.length&&words.every(w=>norm([issue.title,issue.summary,issue.date].join(" ")).includes(w)))found.push({issue,part:null});
  }
  show();
 }catch(err){if(id!==revision)return;status.textContent="検索データを取得できませんでした。再読み込みしてお試しください。";}
}
function schedule(){clearTimeout(timer);revision++;timer=setTimeout(search,160);}
query.addEventListener("input",schedule);
query.addEventListener("compositionend",schedule);
scope?.addEventListener("change",schedule);
clear.addEventListener("click",()=>{query.value="";clearTimeout(timer);search();query.focus();});
more.addEventListener("click",()=>{shown+=30;show();});
box.hidden=false;search();
})();
