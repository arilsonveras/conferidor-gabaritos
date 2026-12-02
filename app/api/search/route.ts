import { NextRequest, NextResponse } from "next/server";

const BOARDS: Record<string,string> = {
 FGV:"conhecimento.fgv.br", CEBRASPE:"cebraspe.org.br", FCC:"concursosfcc.com.br",
 AOCP:"institutoaocp.org.br", CONSULPLAN:"consulplan.net", IBFC:"ibfc.org.br",
 VUNESP:"vunesp.com.br", IDECAN:"idecan.org.br", QUADRIX:"quadrix.org.br",
 FUNDATEC:"fundatec.org.br", IADES:"iades.com.br", FUMARC:"fumarc.com.br",
 LEGALLE:"legalleconcursos.com.br", ACCESS:"access.org.br"
};
function boardFor(host:string){return Object.entries(BOARDS).find(([,domain])=>host===domain||host.endsWith("."+domain));}
function decode(value:string){return value.replace(/&amp;/g,"&").replace(/&lt;/g,"<").replace(/&gt;/g,">").replace(/&quot;/g,'"').replace(/&#39;/g,"'").replace(/&#x([0-9a-f]+);/gi,(_,h:string)=>String.fromCharCode(parseInt(h,16)));}
function clean(value:string){return decode(value).replace(/<[^>]+>/g,"").replace(/\s+/g," ").trim();}
function resolveUrl(raw:string){
 try{
  const u=new URL(raw);
  if(u.hostname==="www.bing.com"||u.hostname==="bing.com"){
   const token=u.searchParams.get("u")||"";
   if(token.startsWith("a1")){const decoded=Buffer.from(token.slice(2),"base64").toString("utf8");if(/^https?:\/\//i.test(decoded))return decoded;}
  }
  return raw;
 }catch{return raw;}
}
function kind(title:string,description:string){
 const s=(title+" "+description).toLocaleLowerCase("pt-BR");
 if(/retifica[cç][aã]o|edital complementar|altera[cç][aã]o do edital/.test(s))return "Retificação";
 if(/rela[cç][aã]o de candidatos por vaga|demanda de candidatos|candidato por vaga/.test(s))return "Demanda de candidatos";
 if(/gabarito|resposta.*(preliminar|definitiv)|padr[aã]o de resposta/.test(s))return "Gabarito";
 if(/caderno|prova objetiva|prova discursiva/.test(s))return "Caderno de prova";
 if(/edital|abertura|conte[uú]do program[aá]tico/.test(s))return "Edital";
 return "Documento oficial";
}
function contestKey(title:string,board:string){
 const cleaned=title.toLocaleLowerCase("pt-BR").normalize("NFD").replace(/[\u0300-\u036f]/g,"")
 .replace(/\.(pdf|docx?)\b/g," ").replace(/\b(edital de abertura|edital|retifica[cç][aã]o|gabarito preliminar|gabarito definitivo|gabarito|caderno de prova|caderno|prova objetiva|prova|anexo|resultado)\b/g," ")
 .replace(/[^a-z0-9]+/g," ").replace(/\s+/g," ").trim();
 return board+":"+cleaned;
}

function normalizeSearchText(value:string){
 return value.toLocaleLowerCase("pt-BR").normalize("NFD").replace(/[\u0300-\u036f]/g,"");
}
function matchesSearch(query:string,title:string,description:string,board:string){
 const q=normalizeSearchText(query), hay=normalizeSearchText(title+" "+description);
 const ignored=new Set(["concurso","concursos","publico","publica","edital","prova","provas","gabarito","banca","2024","2025","2026","2027","fgv","cebraspe","fcc","aocp","ibfc","vunesp","idecan","quadrix","fundatec","iades","fumarc","legalle","access"]);
 const terms=q.split(/[^a-z0-9]+/).filter(t=>t.length>=3&&!ignored.has(t));
 if(!terms.length)return true;
 const matched=terms.filter(term=>{
  if(term==="seduc")return hay.includes("seduc")||(hay.includes("educacao")&&hay.includes("para"));
  if(term==="seplad")return hay.includes("seplad")||(hay.includes("planejamento")&&hay.includes("para"));
  return hay.includes(term);
 });
 return matched.length>=Math.max(1,Math.ceil(terms.length*0.6));
}

async function searchDomain(q:string,board:string,domain:string){
 const terms=q.split(/\s+/).filter(Boolean).join(" ");
 const queries=[\`site:\${domain} "\${terms}"\`,\`site:\${domain} \${terms} concurso edital\`,\`site:\${domain} \${terms}\`];
 const responses=await Promise.allSettled(queries.map(async query=>{
  const url="https://www.bing.com/search?format=rss&q="+encodeURIComponent(query);
  const response=await fetch(url,{headers:{"User-Agent":"Mozilla/5.0 (compatible; ConferidorDeGabaritos/1.0)"},cache:"no-store",signal:AbortSignal.timeout(7000)});
  if(!response.ok)return "";
  return response.text();
 }));
 const xml=responses.flatMap(r=>r.status==="fulfilled"?[r.value]:[]).join("\n");
 return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/gi)].flatMap(match=>{
  const item=match[1],title=clean(item.match(/<title>([\s\S]*?)<\/title>/i)?.[1]||"");
  const raw=clean(item.match(/<link>([\s\S]*?)<\/link>/i)?.[1]||"");
  const source_url=resolveUrl(raw),description=clean(item.match(/<description>([\s\S]*?)<\/description>/i)?.[1]||"");
  try{
   const parsed=new URL(source_url),actual=boardFor(parsed.hostname);
   if(!actual||actual[0]!==board||!title)return [];
   if(!matchesSearch(q,title,description,board))return [];
   const s=(title+" "+description).toLocaleLowerCase("pt-BR");
   if(/relação de candidatos por vaga|demanda de candidatos|candidato por vaga|gabarito extraoficial|resultado final dos aprovados/.test(s))return [];
   const docKind=kind(title,description);
   return [{title,source_url,board,description:description.slice(0,300),kind:docKind,contest_key:contestKey(title,board),eligible_as_opening_notice:docKind==="Edital"}];
  }catch{return [];}
 });
}
export async function GET(request:NextRequest){
 const q=(request.nextUrl.searchParams.get("q")||"concurso público 2026").trim();
 if(q.length<3||q.length>160)return NextResponse.json({results:[],error:"A pesquisa deve ter entre 3 e 160 caracteres."},{status:400});
 try{
  const batches=await Promise.allSettled(Object.entries(BOARDS).map(([board,domain])=>searchDomain(q,board,domain)));
  const docs=batches.flatMap(result=>result.status==="fulfilled"?result.value:[]);
  const unique=[...new Map(docs.map(doc=>[doc.source_url,doc])).values()];
  const groups=new Map<string,{contest_key:string;title:string;board:string;source_url:string;description:string;status:string;documents:typeof unique}>();
  for(const doc of unique){
   const found=groups.get(doc.contest_key);
   if(found){found.documents.push(doc);if(doc.eligible_as_opening_notice&&!found.documents.some(x=>x.eligible_as_opening_notice&&x.source_url!==doc.source_url)){found.title=doc.title;found.source_url=doc.source_url;found.description=doc.description;}}
   else groups.set(doc.contest_key,{contest_key:doc.contest_key,title:doc.title,board:doc.board,source_url:doc.source_url,description:doc.description,status:"Aguardando análise do edital oficial",documents:[doc]});
  }
  const results=[...groups.values()].map(group=>{
   const ordered=group.documents.sort((a,b)=>Number(b.eligible_as_opening_notice)-Number(a.eligible_as_opening_notice));
   const opening=ordered.find(doc=>doc.eligible_as_opening_notice);
   return {...group,source_url:opening?.source_url||group.source_url,documents:ordered};
  }).filter(group=>group.documents.some(doc=>doc.eligible_as_opening_notice)).slice(0,20);
  return NextResponse.json({results,count:results.length,source:"official-exam-board-domains",notice:results.length
   ?"Resultados localizados em domínios oficiais de bancas. A classificação do documento é preliminar; cargos, vagas, datas e gabaritos dependem de análise e validação administrativa."
   :"A busca não retornou edital nos domínios consultados. Tente o nome oficial do concurso ou selecione a banca; a ausência de resultados não confirma que o concurso não exista."});
 }catch(error){return NextResponse.json({results:[],error:error instanceof Error?error.message:"Falha na busca das bancas oficiais."},{status:503});}
}
