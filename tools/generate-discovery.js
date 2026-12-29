/* SPACE HR Times: deterministic static discovery pages from published issue HTML.
 * Pure JS, no I/O. Invoke generateDiscovery({tree, changed, previous, config}).
 * tree contains all repository blob paths => current blob SHA. changed contains
 * freshly fetched issue HTML for new/changed blobs. previous is the last manifest.
 * The caller commits changedFiles and the manifest together with a compare-and-swap.
 */
"use strict";
const BASE = "https://kenshirosatoh.jp";
const MANIFEST = "_data/space_hr_seo.json";
const ISSUE_RE = /^times\/(?:weekly-)?\d{4}-\d{2}-\d{2}\.html$/;
const SAFE_ID = /^[a-z0-9][a-z0-9-]*$/;
const TOPICS = [
  {id:"launch",name:"ロケット・宇宙輸送",description:"ロケット開発、打ち上げ、射場、再使用、輸送サービスのニュース。",tag:/宇宙輸送|射場|再使用|打上|打ち上げ|推進/,title:/ロケット|打ち上げ|打上げ|射場|Starship|Ariane|Electron|LOXSAT/},
  {id:"satellites",name:"人工衛星・地球観測",description:"衛星開発・製造、地球観測、衛星データ、衛星通信・測位のニュース。",tag:/衛星|地球観測|測位|通信|半導体|量子技術|宇宙機部品|電子部品/,title:/衛星|地球観測|Galileo|地球局|光格子時計|宇宙用SSD/},
  {id:"business",name:"宇宙ビジネス・軌道上サービス",description:"宇宙企業の受注、提携、投資、軌道上サービス、低軌道利用や新事業のニュース。",tag:/ビジネス|事業|資本|産業連携|軌道上|低軌道|商業宇宙|大学発|スタートアップ|契約|有人宇宙/,title:/受注|契約|出資|提携|共同開発|事業交流|軌道上|商業宇宙|スタートアップ|低軌道|ISS/},
  {id:"policy",name:"宇宙政策・産業支援",description:"宇宙政策、予算、宇宙戦略基金、官民調達、地域の産業支援のニュース。",tag:/政策|産業基盤|産業振興|調達|基金|産業支援/,title:/宇宙戦略基金|国家安全保障戦略|政府|予算|助成|支援制度|採択|産業クラスター/},
  {id:"exploration",name:"月・惑星探査・宇宙科学",description:"月・惑星探査、有人探査、宇宙科学、天文観測、研究成果のニュース。",tag:/探査|科学|月面開発|有人宇宙|有人探査|月面|宇宙実験/,title:/SLIM|MMX|Artemis|Hera|Roman|月探査|月面|惑星|科学|論文|望遠鏡|ブラックホール|あらせ/},
  {id:"technology",name:"航空宇宙技術・研究開発",description:"航空宇宙分野の技術開発、実証試験、製造技術、電子部品や応用研究のニュース。",tag:/航空宇宙技術|宇宙機部品|電子部品|製造|量子技術|半導体|技術開発/,title:/実証|共同開発|研究開発|開発へ|試験|光格子時計|宇宙用SSD/},
  {id:"talent",name:"宇宙人材・組織",description:"宇宙人材育成、職種、組織や雇用に直接関連する公表ニュース。",tag:/人材|採用|雇用|組織|職業|教育/,title:/人材|採用|雇用|育成|キャリア|職種/,fact:/人材育成|採用計画|雇用創出|人材交流|人員体制/}
];
function assert(ok,msg){if(!ok)throw Error(msg);}
function esc(x){return String(x??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}
function decode(x){return String(x??"").replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi,(m,v)=>{
  if(v[0]==="#"){const n=v[1].toLowerCase()==="x"?parseInt(v.slice(2),16):parseInt(v.slice(1),10);return n>0&&n<=0x10ffff?String.fromCodePoint(n):m;}
  return {amp:"&",lt:"<",gt:">",quot:'"',apos:"'",nbsp:" "}[v.toLowerCase()]??m;
});}
function plain(x){return decode(String(x??"").replace(/<br\s*\/?\s*>/gi," ").replace(/<[^>]+>/g," ")).replace(/\s+/g," ").trim();}
function attr(s,name){const m=s.match(new RegExp("\\b"+name+"\\s*=\\s*(?:\"([^\"]*)\"|'([^']*)')","i"));return m?decode(m[1]??m[2]):"";}
function paragraphs(s){return Array.from(String(s).matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi),m=>plain(m[1])).filter(Boolean);}
function safeUrl(s){return /^https?:\/\/[^\s"'<>\\]+$/i.test(s)&&!/^https?:\/\/(?:docs\.google\.com|drive\.google\.com|chatgpt\.com)(?:[/:?#]|$)/i.test(s);}
function normUrl(s){
  const x=s.match(/^(https?):\/\/([^/?#]+)([^?#]*)(?:\?([^#]*))?(?:#.*)?$/i);if(!x)return "";
  const host=x[2].toLowerCase().replace(/^www\./,"");
  const path=x[3].replace(/\/+$/,"")||"/";
  const query=(x[4]||"").split("&").filter(Boolean).filter(q=>! /^(?:utm_[^=]*|ref|lang|hl|fbclid|gclid)\s*=/i.test(q)).sort().join("&");
  return host+path+(query?"?"+query:"");
}
function specific(url){const u=normUrl(url);return u&& !/\/(?:index(?:_[a-z]+)?\.(?:html?|php)|news|press|topics|releases|articles|information|ir|updates|)$/.test(u)&&u.split("/").length>=3;}
function compact(s,n){const a=Array.from(s);return a.length<=n?s:a.slice(0,n-1).join("")+"…";}
function parseIssue(path,html){
  assert(ISSUE_RE.test(path),"Not a public issue: "+path);
  const date=path.match(/\d{4}-\d{2}-\d{2}/)[0],edition=path.includes("/weekly-")?"weekly":"daily";
  const canonical=html.match(/<link\b[^>]*rel=["']canonical["'][^>]*>/i);
  assert(canonical&&attr(canonical[0],"href")===BASE+"/"+path,"Canonical mismatch: "+path);
  const out=[],seen=new Set();
  for(const m of html.matchAll(/<article\b([^>]*)>([\s\S]*?)<\/article>/gi)){
    if(!attr(m[1],"class").split(/\s+/).includes("story"))continue;
    const anchor=attr(m[1],"id");assert(SAFE_ID.test(anchor)&&!seen.has(anchor),"Bad story ID: "+path+"#"+anchor);seen.add(anchor);
    const body=m[2],tag=plain(body.match(/<div\b[^>]*class=["'][^"']*\btag\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i)?.[1]||"");
    const title=plain(body.match(/<h[23]\b[^>]*>([\s\S]*?)<\/h[23]>/i)?.[1]||"").replace(/^\d{1,2}[.．]\s*/,"");
    const impact=body.match(/<aside\b[^>]*class=["'][^"']*\bimpact\b[^"']*["'][^>]*>([\s\S]*?)<\/aside>/i);
    const source=body.match(/<div\b[^>]*class=["'][^"']*\bsource\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i);
    const fact=paragraphs(body.replace(impact?.[0]||"__NO_MATCH__","").replace(source?.[0]||"__NO_MATCH__",""));
    const insight=impact?paragraphs(impact[1]):[];
    const sources=Array.from((source?.[1]||"").matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi),a=>({url:attr(a[1],"href"),name:plain(a[2]).replace(/\s*↗$/,"").trim()})).filter(a=>safeUrl(a.url)&&a.name);
    assert(title&&tag&&fact.length&&sources.length,"Story missing title/tag/facts/public sources: "+path+"#"+anchor);
    const reg=tag.split("｜")[0];
    assert(reg==="国内"||reg==="海外","Unexpected region tag: "+path+"#"+anchor);
    out.push({key:path+"#"+anchor,path,anchor,date,edition,tag,title,fact,insight,sources});
  }
  // Refuse new or changed pages for which the publisher omitted the story markup.
  assert(out.length>0,"No public story blocks: "+path);
  return out;
}
function primaryId(x){return x.path.replace(/^times\//,"").replace(/\.html$/,"")+"-"+x.anchor;}
function compareStory(a,b){return a.date.localeCompare(b.date)||(a.edition==="daily"?0:1)-(b.edition==="daily"?0:1)||a.key.localeCompare(b.key,undefined,{numeric:true});}
function chooseTopics(variants){
  return TOPICS.filter(t=>variants.some(x=>t.tag.test(x.tag)||t.title.test(x.title)||(t.fact&&t.fact.test(x.fact.join(" "))))).map(t=>t.id);
}
function normalizeName(s){return s.normalize("NFKC").toLowerCase();}
function matchesEntity(e,s){
  const hay=normalizeName(s);
  return e.aliases.concat(e.name).some(alias=>{
    const needle=normalizeName(alias);
    if(/^[a-z0-9][a-z0-9 .&-]*$/i.test(needle)){
      const escaped=needle.replace(/[.*+?^\$\{\}()|[\]\\]/g,"\\$&");
      return new RegExp("(^|[^a-z0-9])"+escaped+"(?=$|[^a-z0-9])","i").test(hay);
    }
    return hay.includes(needle);
  });
}
function selectEntities(variants,entities,manual){
  const selected=new Set();
  for(const x of variants){
    const text=x.title+" "+x.sources.map(s=>s.name).join(" ");
    for(const e of entities)if(matchesEntity(e,text))selected.add(e.id);
    for(const id of manual[x.key]||[])if(entities.some(e=>e.id===id))selected.add(id);
  }
  return [...selected].sort();
}
function hash(s){
  // Non-cryptographic change detection; source authenticity is checked with Git blob SHAs by the caller.
  let h=2166136261,k=0x9e3779b9;
  for(let i=0;i<s.length;i++){const c=s.charCodeAt(i);h=Math.imul(h^c,16777619);k=Math.imul(k^c,2246822519);}
  return (h>>>0).toString(16).padStart(8,"0")+(k>>>0).toString(16).padStart(8,"0")+":"+s.length;
}

const EDITORIAL_PATH="/times/editorial-policy/";
const PUBLICATION_ID=BASE+"/times/#publication";
const EDITOR_ID=BASE+"/#editor";
const PUBLICATION={"@type":"Organization","@id":PUBLICATION_ID,name:"SPACE HR Times",url:BASE+"/times/"};
const EDITOR={"@type":"Person","@id":EDITOR_ID,name:"佐藤 剣士郎",alternateName:"Kenshiro Satoh",url:BASE+"/",sameAs:["https://www.linkedin.com/in/ken4ro3","https://x.com/ken4ro3","https://note.com/ken4ro3"]};
const DATE_ONLY=/^\d{4}-\d{2}-\d{2}$/;
const policyLink='<a href="'+EDITORIAL_PATH+'">編集方針・調査方法</a>';
const editorLine='<p class="entry-meta">記事制作：SPACE HR Times ｜ 編集責任者：<a href="/">佐藤 剣士郎</a> ｜ '+policyLink+'</p>';
function ldNode(node){return '<script type="application/ld+json">'+JSON.stringify({"@context":"https://schema.org",...node}).replace(/</g,"\\u003c").replace(/>/g,"\\u003e").replace(/&/g,"\\u0026")+'</script>';}
function maxDate(...dates){return dates.filter(d=>typeof d==="string"&&DATE_ONLY.test(d)).sort().pop();}
function citationList(variants){const m=new Map();for(const x of variants)for(const s of x.sources)if(safeUrl(s.url)&&!m.has(normUrl(s.url)))m.set(normUrl(s.url),{"@type":"CreativeWork",name:s.name,url:s.url});return [...m.values()];}
function articleData({url,title,description,published,modified,variants,kind="NewsArticle",author=PUBLICATION,section,about}){
  const canonical=BASE+url;return {"@type":kind,"@id":canonical+"#article",url:canonical,mainEntityOfPage:{"@type":"WebPage","@id":canonical},headline:title,description:compact(description,155),inLanguage:"ja",datePublished:published,dateModified:modified,author,editor:EDITOR,publisher:PUBLICATION,citation:citationList(variants),...(section?{articleSection:section}:{}),...(about?.length?{about:about.map(name=>({"@type":"Thing",name}))}:{})};
}
function pathCrumbs(path,title){
  const out=[["/times/","SPACE HR Times"]];
  const hubs={"/times/news/":"個別ニュース","/times/topics/":"分野別ニュース","/times/companies/":"企業・機関別ニュース"};
  for(const [url,label] of Object.entries(hubs))if(path.startsWith(url)&&path!==url){out.push([url,label]);break;}
  out.push([path,title]);return out;
}
function breadData(crumbs){return {"@type":"BreadcrumbList",itemListElement:crumbs.map(([url,name],i)=>({"@type":"ListItem",position:i+1,name,item:BASE+url}))};}
function breadHtml(crumbs){return '<nav class="crumbs" aria-label="パンくずリスト">'+crumbs.map(([url,name],i)=>i===crumbs.length-1?'<span aria-current="page">'+esc(name)+'</span>':'<a href="'+esc(url)+'">'+esc(name)+'</a>').join('<span aria-hidden="true">/</span>')+'</nav>';}
function collectionData(path,title,description,items){
  const canonical=BASE+path;return {"@type":"CollectionPage","@id":canonical,url:canonical,name:title,description:compact(description,155),inLanguage:"ja",publisher:PUBLICATION,...(items?.length?{mainEntity:{"@type":"ItemList",itemListElement:items.map(([url,name],i)=>({"@type":"ListItem",position:i+1,url:BASE+url,name}))}}:{})};
}
function storyDates(stories,previous,asOf){
  const result={};for(const s of stories){
    const fingerprint=hash(JSON.stringify(s.variants));
    const old=previous.storyVersions?.[s.id];
    const published=s.main.date, latest=maxDate(...s.variants.map(v=>v.date));
    const modified=old?(old.fingerprint===fingerprint?maxDate(old.modified,latest):maxDate(old.modified,latest,asOf)):latest;
    s.dates={published,modified};result[s.id]={fingerprint,published,modified};
  }return result;
}
function extractHead(html){
  const intro=html.match(/<div\b[^>]*class=["'][^"']*\bintro\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i);
  const title=plain((intro?.[1]||html).match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i)?.[1]||"");
  const meta=Array.from(html.matchAll(/<meta\b[^>]*>/gi),x=>x[0]).find(x=>attr(x,"name")==="description");
  return {title,description:meta?attr(meta,"content"):""};
}
function issueFingerprint(html){
  const main=html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i);assert(main,"Missing issue main");
  const body=main[1].replace(/<!-- SPACEHR_BYLINE_START -->[\s\S]*?<!-- SPACEHR_BYLINE_END -->/g,"").replace(/<!-- CAREER_CTA_START -->[\s\S]*?<!-- CAREER_CTA_END -->/g,"");
  const links=Array.from(body.matchAll(/<a\b([^>]*)>/gi),x=>attr(x[1],"href")).filter(safeUrl);
  return hash(JSON.stringify([plain(body),links]));
}
function decorateIssue(path,html,previous={},asOf){
  assert(ISSUE_RE.test(path),"Not a public issue "+path);
  assert(!asOf||DATE_ONLY.test(asOf),"Invalid observation date");
  const variants=parseIssue(path,html), date=variants[0].date, weekly=variants[0].edition==="weekly";
  const {title,description}=extractHead(html);assert(title&&description,"Missing issue metadata "+path);
  const prior=previous.sources?.[path]?.entries, old=previous.issueVersions?.[path];
  const fingerprint=issueFingerprint(html);
  const modified=old?(old.fingerprint===fingerprint?maxDate(old.modified,date):maxDate(old.modified,date,asOf)):prior&&hash(JSON.stringify(prior))!==hash(JSON.stringify(variants))?maxDate(date,asOf):date;
  const url="/"+path, author=weekly&&/執筆・編集[：:]佐藤\s*剣士郎/.test(html)?EDITOR:PUBLICATION;
  const schema=articleData({url,title,description,published:date,modified,variants,kind:"Article",author,section:weekly?"Weekly Review":"Daily Brief"});
  const crumbs=[["/times/","SPACE HR Times"],[weekly?"/times/weekly/":"/times/daily/",weekly?"Weekly Review":"Daily Brief"],[url,title]];
  const schemaBlock='<!-- SPACEHR_SEO_START -->'+ldNode({"@graph":[schema,breadData(crumbs)]})+'<meta property="article:published_time" content="'+date+'"><meta property="article:modified_time" content="'+modified+'"><!-- SPACEHR_SEO_END -->';
  let out=html.replace(/<!-- SPACEHR_SEO_START -->[\s\S]*?<!-- SPACEHR_SEO_END -->/g,"");
  out=out.replace(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi,(m,s)=>{
    let v;try{v=JSON.parse(s)}catch(e){throw Error("Invalid existing JSON-LD: "+path)}
    if(["Article","NewsArticle","BlogPosting"].includes(v["@type"]))return "";
    return m;
  }).replace(/<meta\b[^>]*property=["']article:(?:published_time|modified_time)["'][^>]*>/gi,"");
  assert(out.split("</head>").length===2,"Missing head boundary: "+path);
  out=out.replace("</head>",schemaBlock+"</head>");
  out=out.replace(/<!-- SPACEHR_BYLINE_START -->[\s\S]*?<!-- SPACEHR_BYLINE_END -->/g,"");
  const bodyLine='<!-- SPACEHR_BYLINE_START --><p class="meta">'+(author===EDITOR?'発行：SPACE HR Times ｜ 編集責任者：<a href="/">佐藤 剣士郎</a>':'記事制作：SPACE HR Times ｜ 編集責任者：<a href="/">佐藤 剣士郎</a>')+' ｜ '+policyLink+(modified!==date?' ｜ 内容更新：<time datetime="'+modified+'">'+modified+'</time>':'')+'</p><!-- SPACEHR_BYLINE_END -->';
  // Insert after the issue's visible intro headline, not the masthead brand.
  assert(/(<div\b[^>]*class=["'][^"']*\bintro\b[^"']*["'][^>]*>[\s\S]*?<h1\b[^>]*>[\s\S]*?<\/h1>)/i.test(out),"Missing issue intro h1 "+path);
  out=out.replace(/(<div\b[^>]*class=["'][^"']*\bintro\b[^"']*["'][^>]*>[\s\S]*?<h1\b[^>]*>[\s\S]*?<\/h1>)/i,"$1"+bodyLine);
  return {html:out,version:{fingerprint,modified},schema};
}
function addEditorialLink(html){
  if(html.includes('href="'+EDITORIAL_PATH+'"'))return html;
  assert(html.split("</footer>").length===2,"Missing footer boundary");
  return html.replace(/(<footer\b[^>]*>[\s\S]*?)(<\/div><\/footer>)/i,(m,a,b)=>a+' '+policyLink+b);
}

const css = `.discovery a{overflow-wrap:anywhere}.discovery .entry-list{display:grid;gap:12px;list-style:none;margin:18px 0;padding:0}.discovery .entry{background:#fff;border:1px solid var(--line,#dce3db);border-radius:10px;padding:14px 18px}.discovery .entry h2{font-size:1.15rem;margin:6px 0 3px;line-height:1.45}.discovery .entry p{margin:8px 0 0}.discovery .entry-meta{color:var(--muted,#52605b);font-size:.85rem}.discovery .directory{display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:12px;padding:0;list-style:none}.discovery .directory li a{display:block;border:1px solid var(--line,#dce3db);background:#fff;padding:12px;border-radius:8px}.discovery .discovery-links{display:flex;gap:8px;flex-wrap:wrap;margin:18px 0;padding:0;list-style:none}.discovery .discovery-links a{display:inline-block;border:1px solid var(--line,#dce3db);border-radius:20px;padding:6px 12px}.discovery .source-list{padding-left:24px;overflow-wrap:anywhere}.discovery .source-list li{padding:4px 0}.discovery h1{font-size:clamp(24px,5vw,37px);line-height:1.4}.discovery .pagination{display:flex;flex-wrap:wrap;gap:12px;align-items:center;margin:24px 0}.discovery .pagination a{font-weight:bold}.discovery .intro{margin-bottom:20px}.discovery .section-label{font-size:.86rem;color:var(--moss,#40533d);font-weight:700}.discovery .subsection{margin:25px 0}.discovery .source-note{font-size:.88rem;color:var(--muted,#52605b)}.discovery .impact{margin:18px 0}.discovery .source-list a{word-break:break-word}.discovery .entry a,.discovery .directory a,.discovery .discovery-links a,.discovery .source-list a{text-decoration:underline;text-underline-offset:3px}`;
const hubLinks=[["/times/news/","個別ニュース"],["/times/topics/","分野別ニュース"],["/times/companies/","企業・機関別ニュース"]];
function links(items,cls="discovery-links"){return "<ul class=\""+cls+"\">"+items.map(([url,label])=>"<li><a href=\""+esc(url)+"\">"+esc(label)+"</a></li>").join("")+"</ul>";}
function page({path,title,description,body,noindex=false,article=false,schema=null,items=[]}){
  const canonical=BASE+path, fullTitle=title+" | SPACE HR Times",crumbs=pathCrumbs(path,title);
  const structured=ldNode({"@graph":[schema||collectionData(path,title,description,items),breadData(crumbs)]});
  return "<!doctype html>\n<html lang=\"ja\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\"><title>"+esc(fullTitle)+"</title><meta name=\"description\" content=\""+esc(compact(description,155))+"\"><link rel=\"canonical\" href=\""+esc(canonical)+"\">"+(noindex?'<meta name="robots" content="noindex,follow">':"")+'<meta property="og:title" content="'+esc(fullTitle)+'"><meta property="og:description" content="'+esc(compact(description,155))+'"><meta property="og:url" content="'+esc(canonical)+'"><meta property="og:type" content="'+(article?"article":"website")+'"><meta property="og:image" content="'+BASE+'/times/ogp.png"><meta property="og:site_name" content="SPACE HR Times"><meta name="twitter:card" content="summary_large_image"><link rel="stylesheet" href="/times/style.css"><style>'+css+'</style>'+structured+(article&&schema?'<meta property="article:published_time" content="'+schema.datePublished+'"><meta property="article:modified_time" content="'+schema.dateModified+'">':'')+'</head><body><nav class="bar" aria-label="サイト内ナビゲーション"><div class="wrap times-nav"><a class="profile-nav" href="/">佐藤 剣士郎｜公式サイト</a><div class="times-nav-links"><a href="/times/">Times Top</a><a href="/times/daily/">Daily Brief</a><a href="/times/weekly/">Weekly Review</a></div></div></nav><header class="masthead"><div class="wrap"><div class="times-brand"><a href="/times/">SPACE HR Times</a></div><p>宇宙産業の動きを、技術・事業・人材の視点から。</p></div></header><main class="wrap main discovery">'+breadHtml(crumbs)+'<nav aria-label="ニュースの探し方">'+links(hubLinks)+'</nav>'+body+'</main><footer class="footer"><div class="wrap"><p>SPACE HR Times｜佐藤剣士郎の個人メディア</p><a href="/">公式プロフィール</a><a href="/times/editorial-policy/">編集方針・調査方法</a><a href="https://www.linkedin.com/in/ken4ro3" rel="noopener noreferrer">お問い合わせ・訂正のご連絡</a></div></footer></body></html>\n';
}
function entry(s){
  return '<li class="entry"><div class="entry-meta"><time datetime="'+esc(s.main.date)+'">'+esc(s.main.date)+'</time> 公開号 ｜ '+esc(s.main.tag)+'</div><h2><a href="'+esc(s.url)+'">'+esc(s.main.title)+'</a></h2><p>'+esc(compact(s.main.fact.join(" "),125))+'</p></li>';
}
function renderStory(s,entities){
  const x=s.main;
  const src=new Map();for(const v of s.variants)for(const p of v.sources){const key=normUrl(p.url);if(!src.has(key))src.set(key,p);}
  const topics=s.topics.map(id=>{const t=TOPICS.find(x=>x.id===id);return ["/times/topics/"+id+"/",t.name];});
  const companies=s.entities.map(id=>{const e=entities.find(x=>x.id===id);return ["/times/companies/"+id+"/",e.name];});
  const editions=s.variants.map(v=>["/"+v.path+"#"+v.anchor,(v.edition==="weekly"?"Weekly Review":"Daily Brief")+" "+v.date+"｜"+v.title]);
  const b='<p class="section-label">'+esc(x.tag)+'</p><article><h1>'+esc(x.title)+'</h1><p class="entry-meta">初出（掲載号）：<time datetime="'+esc(s.dates.published)+'">'+esc(s.dates.published)+'</time> ｜ 掲載情報更新：<time datetime="'+esc(s.dates.modified)+'">'+esc(s.dates.modified)+'</time></p>'+editorLine+'<section class="subsection"><h2>ニュースの概要</h2>'+x.fact.map(p=>"<p>"+esc(p)+"</p>").join("")+'</section>'+(x.insight.length?'<aside class="impact"><h2>SPACE HRの視点</h2>'+x.insight.map(p=>"<p>"+esc(p)+"</p>").join("")+'</aside>':"")+'<section class="subsection"><h2>参照元</h2><ul class="source-list">'+[...src.values()].map(p=>'<li><a href="'+esc(p.url)+'" target="_blank" rel="noopener noreferrer">'+esc(p.name)+'</a></li>').join("")+'</ul><p class="source-note">既に公開された号の独自記事を個別に閲覧できるようにしたページです。掲載号の日付と原典の公表日は異なる場合があります。</p></section></article><section class="subsection"><h2>掲載号の全文・関連掲載</h2>'+links(editions,"source-list")+'</section>'+(topics.length?'<section class="subsection"><h2>関連分野</h2>'+links(topics)+'</section>':"")+(companies.length?'<section class="subsection"><h2>関連企業・機関</h2>'+links(companies)+'</section>':"")+'<a class="back" href="/times/news/">← 個別ニュース一覧へ</a>';
  const schema=articleData({url:s.url,title:x.title,description:x.fact[0],published:s.dates.published,modified:s.dates.modified,variants:s.variants,section:x.tag,about:[...topics.map(t=>t[1]),...companies.map(c=>c[1])]});
  return page({path:s.url,title:x.title,description:x.fact[0],body:b,article:true,schema});
}
function renderList({url,title,description,stories,extra="",noindex=false,put}){
  const per=45,pages=Math.max(1,Math.ceil(stories.length/per));
  for(let i=1;i<=pages;i++){
    const path=i===1?url:url+"page/"+i+"/";
    const nav=pages>1?'<nav class="pagination" aria-label="ページ切替">'+(i>1?'<a href="'+esc(i===2?url:url+"page/"+(i-1)+"/")+'">前へ</a>':"")+'<span>'+i+' / '+pages+'</span>'+(i<pages?'<a href="'+esc(url+"page/"+(i+1)+"/")+'">次へ</a>':"")+'</nav>':"";
    const chunk=stories.slice((i-1)*per,i*per);
    const b='<div class="intro"><h1>'+esc(title)+(i>1?'（'+i+'ページ）':"")+'</h1><p>'+esc(description)+'</p><p class="entry-meta">'+stories.length+'件の公開ニュース</p></div>'+extra+(chunk.length?'<ul class="entry-list">'+chunk.map(entry).join("")+'</ul>':'<p>現在、この分類の個別ニュースはまだありません。</p>')+nav;
    put(path,page({path,title:title+(i>1?"（"+i+"ページ）":""),description,body:b,noindex,items:chunk.map(s=>[s.url,s.main.title])}),!noindex);
  }
}
function generateDiscovery({tree,changed,previous={},config,asOf}){
  assert(!asOf||DATE_ONLY.test(asOf),"Invalid observation date");
  assert(tree&&changed&&config&&Array.isArray(config.entities),"Missing generator input");
  const entities=config.entities, manual=config.storyEntities||{}, overrides=config.duplicates||{};
  const eid=new Set();for(const e of entities){assert(SAFE_ID.test(e.id)&&e.name&&Array.isArray(e.aliases)&&!eid.has(e.id),"Invalid entity "+e.id);eid.add(e.id);}
  const sourcePaths=Object.keys(tree).filter(p=>ISSUE_RE.test(p)).sort();
  assert(sourcePaths.length,"No public issue files");
  const sources={};
  for(const p of sourcePaths){
    const sha=tree[p];assert(/^[a-f0-9]{40}$/.test(sha),"Invalid blob SHA: "+p);
    if(previous.sources?.[p]?.sha===sha&&!Object.prototype.hasOwnProperty.call(changed,p)){
      const entries=previous.sources[p].entries;assert(Array.isArray(entries)&&entries.length,"Missing cached source "+p);sources[p]={sha,entries};
    }else{
      assert(typeof changed[p]==="string","Changed issue not fetched: "+p);
      sources[p]={sha,entries:parseIssue(p,changed[p])};
    }
  }
  const all=Object.values(sources).flatMap(x=>x.entries).sort(compareStory), keys=new Set(all.map(x=>x.key));
  assert(keys.size===all.length,"Duplicate occurrence key");
  const groups=new Map(), occurrenceIds={}, sourceGroups=new Map();
  for(const x of all){
    let old=previous.occurrences?.[x.key],dest=keys.has(overrides[x.key])?occurrenceIds[overrides[x.key]]:null;
    if(old)assert(SAFE_ID.test(old),"Invalid old ID");
    let id=old||dest;
    if(!id&&!old&&!dest&&!/続報|更新|訂正/.test(x.title)){
      // Same specific source and a close publication window, different issues.
      // Distinct previously published IDs are never collapsed automatically.
      const found=new Set();for(const s of x.sources)if(specific(s.url)){
        for(const candidate of sourceGroups.get(normUrl(s.url))||[]){
          if(candidate.path===x.path)continue;
          const days=Math.abs(Date.parse(x.date)-Date.parse(candidate.date))/86400000;
          if(days<=14&&!/続報|更新|訂正/.test(candidate.title))found.add(candidate.id);
        }
      }
      if(found.size===1)id=[...found][0];
    }
    id=id||primaryId(x);assert(SAFE_ID.test(id),"Invalid generated id "+id);
    occurrenceIds[x.key]=id;if(!groups.has(id))groups.set(id,[]);groups.get(id).push(x);
    for(const s of x.sources)if(specific(s.url)){const u=normUrl(s.url);if(!sourceGroups.has(u))sourceGroups.set(u,[]);sourceGroups.get(u).push({id,path:x.path,date:x.date,title:x.title});}
  }
  const stories=[...groups.entries()].map(([id,variants])=>({id,url:"/times/news/"+id+"/",main:variants[0],variants,topics:chooseTopics(variants),entities:selectEntities(variants,entities,manual)})).sort((a,b)=>compareStory(b.main,a.main));
  const versions=storyDates(stories,previous,asOf);
  const issueVersions={};for(const p of sourcePaths){const date=sources[p].entries[0].date,old=previous.issueVersions?.[p],fingerprint=typeof changed[p]==="string"?issueFingerprint(changed[p]):old?.fingerprint;assert(fingerprint,"Issue fingerprint missing; refetch "+p);issueVersions[p]={fingerprint,modified:old?(old.fingerprint===fingerprint?maxDate(old.modified,date):maxDate(old.modified,date,asOf)):previous.sources?.[p]&&hash(JSON.stringify(previous.sources[p].entries))!==hash(JSON.stringify(sources[p].entries))?maxDate(date,asOf):date};}
  const rendered={},indexable=[],fileHashes={};
  function put(url,html,index=true){
    assert(/^\/times\/(?:news|topics|companies)\/(?:[a-z0-9-]+\/)*$/.test(url),"Invalid output URL "+url);
    const p=url.slice(1)+"index.html";assert(!rendered[p],"Output collision "+p);rendered[p]=html;fileHashes[p]=hash(html);if(index)indexable.push(url);
  }
  for(const s of stories)put(s.url,renderStory(s,entities));
  renderList({url:"/times/news/",title:"最新宇宙ニュース一覧",description:"SPACE HR Timesが日刊・週刊で公開した宇宙ニュースを個別に読む。ロケット、衛星、ビジネス、政策、探査、人材。",stories,put});
  const topicCounts={};for(const t of TOPICS){
    const members=stories.filter(s=>s.topics.includes(t.id));topicCounts[t.id]=members.length;
    renderList({url:"/times/topics/"+t.id+"/",title:t.name+"のニュース",description:t.description,stories:members,noindex:members.length<2,put});
  }
  put("/times/topics/",page({path:"/times/topics/",title:"分野別の宇宙ニュース",description:"宇宙産業のニュースを技術、事業、政策、人材などの分野から探せます。",body:'<h1>分野別の宇宙ニュース</h1><p>一つの記事に複数の分野が関係する場合があります。</p>'+links(TOPICS.map(t=>["/times/topics/"+t.id+"/",t.name+"（"+topicCounts[t.id]+"件）"]),"directory")}));
  const entityCounts={};for(const e of entities){
    const members=stories.filter(s=>s.entities.includes(e.id));if(!members.length)continue;entityCounts[e.id]=members.length;
    renderList({url:"/times/companies/"+e.id+"/",title:e.name+"の宇宙ニュース",description:e.name+"が発表主体または主な当事者となった、SPACE HR Timesの公開ニュース一覧。",stories:members,noindex:members.length<2,put});
  }
  const entityLinks=kind=>entities.filter(e=>entityCounts[e.id]&&e.kind===kind).sort((a,b)=>a.name.localeCompare(b.name,"ja")).map(e=>["/times/companies/"+e.id+"/",e.name+"（"+entityCounts[e.id]+"件）"]);
  put("/times/companies/",page({path:"/times/companies/",title:"宇宙企業・機関別ニュース",description:"宇宙産業の主要な企業・機関別に、公開済みの関連ニュースを探せます。",body:'<h1>宇宙企業・機関別ニュース</h1><p>発表主体・主要な当事者として関連する記事のみを一覧化しています。掲載は網羅的な企業名鑑や提携の表明ではありません。</p><h2>企業</h2>'+links(entityLinks("company"),"directory")+'<h2>研究・行政・その他の機関</h2>'+links(entityLinks("organization"),"directory")}));
  const manifest={version:2,sources,occurrences:occurrenceIds,storyVersions:versions,issueVersions,indexable:indexable.sort(),fileHashes,stats:{issues:sourcePaths.length,occurrences:all.length,stories:stories.length,topics:topicCounts,entities:entityCounts,generated:Object.keys(rendered).length,indexable:indexable.length}};
  const changedFiles={};for(const [p,c] of Object.entries(rendered)){if(previous.fileHashes?.[p]!==fileHashes[p]||!tree[p])changedFiles[p]=c;}
  const obsolete=Object.keys(previous.fileHashes||{}).filter(p=>!rendered[p]&&/^times\/(?:news|topics|companies)\/(?:[a-z0-9-]+\/)*index\.html$/.test(p));
  const previousString=JSON.stringify(previous),manifestString=JSON.stringify(manifest);
  if(previousString!==manifestString||!tree[MANIFEST])changedFiles[MANIFEST]=JSON.stringify(manifest,null,2)+"\n";
  return {changedFiles,obsolete,manifest,rendered,stories};
}
if(typeof module!=="undefined"&&module.exports)module.exports={generateDiscovery,parseIssue,normUrl,decorateIssue,addEditorialLink};
