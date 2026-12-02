import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { isAdminRequest } from "@/lib/admin-auth";

export const runtime = "nodejs";
export const maxDuration = 60;

const DOMAINS = ["conhecimento.fgv.br","netstorage.fgv.br","cebraspe.org.br","concursosfcc.com.br","institutoaocp.org.br","consulplan.net","ibfc.org.br","vunesp.com.br","idecan.org.br","quadrix.org.br","fundatec.org.br","iades.com.br","fumarc.com.br","legalleconcursos.com.br","access.org.br"];

function isOfficial(value: string) {
  try { const u = new URL(value); return u.protocol === "https:" && DOMAINS.some(d => u.hostname === d || u.hostname.endsWith("." + d)); }
  catch { return false; }
}
function decodeEntities(s: string) {
  return s.replace(/&amp;/g,"&").replace(/&quot;/g,'"').replace(/&#39;/g,"'").replace(/&lt;/g,"<").replace(/&gt;/g,">");
}
function db() {
  const url=process.env.NEXT_PUBLIC_SUPABASE_URL, key=process.env.SUPABASE_SERVICE_ROLE_KEY;
  if(!url||!key) throw new Error("Configuração do Supabase incompleta.");
  return createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}});
}
async function safeGet(start: string) {
  if(!isOfficial(start)) throw new Error("Domínio não autorizado.");
  let url=start, response:Response|null=null;
  for(let i=0;i<4;i++){
    response=await fetch(url,{redirect:"manual",cache:"no-store",headers:{"User-Agent":"Mozilla/5.0 (compatible; ConferidorDeGabaritos/1.0)"},signal:AbortSignal.timeout(8000)});
    if([301,302,303,307,308].includes(response.status)){
      const loc=response.headers.get("location"); if(!loc) break;
      url=new URL(loc,url).toString(); if(!isOfficial(url)) throw new Error("Redirecionamento para domínio externo bloqueado."); continue;
    }
    break;
  }
  if(!response?.ok) throw new Error("Página indisponível.");
  const type=(response.headers.get("content-type")||"").toLowerCase();
  if(type.includes("pdf")||url.toLowerCase().includes(".pdf")) return {url,html:"",pdf:true};
  const html=await response.text();
  return {url,html:html.slice(0,150000),pdf:false};
}
function kind(text:string,url:string) {
  const s=(text+" "+url).toLocaleLowerCase("pt-BR");
  if(/demanda|candidato[s]?-por-vaga|rela[cç][aã]o.*vaga/.test(s)) return "Demanda";
  if(/retifica[cç][aã]o|altera[cç][aã]o do edital/.test(s) && !/edital.{0,35}retificado/.test(s)) return "Retificação";
  if(/resultado|homologa[cç][aã]o|convoca[cç][aã]o|classifica[cç][aã]o/.test(s)) return "Resultado / convocação";
  if(/gabarito|resposta.*(preliminar|definitiv)|padr[aã]o de resposta/.test(s)) return "Gabarito";
  if(/prova|caderno|quest[oõ]es|tipo.?[0-9]/.test(s)) return "Caderno de prova";
  if(/edital|abertura|anexo|conte[uú]do program[aá]tico/.test(s)) return "Edital / anexo";
  return "Documento oficial";
}
function score(item:{url:string;label:string;kind:string}) {
  const s=(item.label+" "+item.url).toLocaleLowerCase("pt-BR");
  if(["Retificação","Demanda","Resultado / convocação","Gabarito","Caderno de prova"].includes(item.kind)) return -20;
  let n=0;
  if(/edital.{0,20}(001|01)[/._-]?202[0-9]|edital.?n[ºo°.]?\s*001/.test(s)) n+=12;
  if(/edital de abertura|edital.*abertura/.test(s)) n+=10;
  if(/edital/.test(s)) n+=5;
  // Landing pages are crawled before PDFs of gabaritos/provas: they contain
  // the official document inventory, including links hosted by FGV storage.
  if(/conhecimento\.fgv\.br\/concursos\//.test(item.url)) n+=30;
  if(/netstorage\.fgv\.br/.test(item.url)) n+=8;
  if(/concursos\//.test(s)) n+=3;
  if(/\.pdf(?:$|[?#])/.test(s)) n+=2;
  return n;
}
function linksFrom(html:string,base:string) {
  const found:{url:string;label:string}[]=[];
  for(const pattern of [/<a\b[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi,/(?:href|src|data-href|data-url|data-file)=["']([^"']+)["']/gi]){
    for(const m of html.matchAll(pattern)){
      try{
        const url=new URL(m[1].replace(/&amp;/g,"&"),base).toString();
        const label=decodeEntities((m[2]||"").replace(/<[^>]+>/g," ").replace(/\s+/g," ").trim()).slice(0,180);
        if(isOfficial(url)) found.push({url,label});
      }catch{}
    }
  }
  return [...new Map(found.map(x=>[x.url,x])).values()];
}
export async function POST(request:NextRequest){
  if(!await isAdminRequest()) return NextResponse.json({error:"Acesso não autorizado."},{status:401});
  try{
    const body=await request.json();
    if(typeof body.contest_id!=="string") return NextResponse.json({error:"Selecione um concurso."},{status:400});
    const supabase=db();
    const {data:contest,error}=await supabase.from("contests").select("id,title,institution,organizer,notice_number,official_url").eq("id",body.contest_id).single();
    if(error||!contest) throw new Error("Concurso não encontrado.");
    const query=[contest.title,contest.institution,contest.organizer,contest.notice_number].filter(Boolean).join(" ");
    const fgv=contest.organizer?.toLocaleLowerCase("pt-BR").includes("fgv") || contest.official_url?.includes("conhecimento.fgv.br");
    const domains=fgv?["conhecimento.fgv.br"]:DOMAINS;
    const queries=[
      '"'+query+'" "edital de abertura" PDF',
      '"'+query+'" edital 001 PDF',
      '"'+query+'" edital completo cargos conteúdo programático',
      ...(fgv?[
        'site:conhecimento.fgv.br/concursos/ "'+contest.institution+'"',
        'site:conhecimento.fgv.br/concursos/ "'+contest.title+'"',
        'site:conhecimento.fgv.br/concursos/ "'+contest.notice_number+'"'
      ]:[]),
      ...domains.map(domain=>'site:'+domain+' "'+contest.institution+'" edital abertura'),
      ...domains.map(domain=>'site:'+domain+'/concursos/ "'+contest.institution+'" edital')
    ];
    const candidates=new Map<string,{url:string;label:string;kind:string;found_on:string}>();
    const searchErrors:string[]=[];
    const searchResults=await Promise.allSettled(queries.map(async q=>{
      const searchUrl="https://www.bing.com/search?q="+encodeURIComponent(q)+"&count=30";
      const r=await fetch(searchUrl,{headers:{"User-Agent":"Mozilla/5.0"},cache:"no-store",signal:AbortSignal.timeout(15000)});
      if(!r.ok) throw new Error("Busca indisponível ("+r.status+").");
      return (await r.text()).slice(0,450000);
    }));
    for(const result of searchResults){
      if(result.status==="rejected"){searchErrors.push(result.reason instanceof Error?result.reason.message:"Falha na pesquisa");continue;}
      const raw=[...result.value.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)];
      for(const m of raw){
        let target=decodeEntities(m[1]);
        try{
          const parsed=new URL(target);
          if(parsed.hostname.endsWith("bing.com")){
            const encoded=parsed.searchParams.get("u")||"";
            if(encoded.startsWith("a1")) target=Buffer.from(encoded.slice(2),"base64").toString("utf8");
          }
          const parsedTarget=new URL(target); parsedTarget.hash=""; target=parsedTarget.toString();
        }catch{}
        if(!isOfficial(target)) continue;
        const label=decodeEntities(m[2].replace(/<[^>]+>/g," ").replace(/\s+/g," ").trim()).slice(0,180);
        const item={url:target,label:label||target,kind:kind(label,target),found_on:"Pesquisa direcionada à banca"};
        const previous=candidates.get(target);
        if(!previous||score(item)>score(previous)) candidates.set(target,item);
      }
    }
    if(contest.official_url&&isOfficial(contest.official_url)) candidates.set(contest.official_url,{url:contest.official_url,label:"Página oficial do concurso cadastrada",kind:"Página do concurso",found_on:"Cadastro do concurso"});
    // Abre primeiro páginas oficiais do concurso e documentos com maior probabilidade de serem o edital inicial.
    const first=[...candidates.values()].sort((a,b)=>score(b)-score(a)).slice(0,20);
    const expanded=[...first];
    for(const item of first.slice(0,fgv?12:5)){
      if(/\.pdf(?:$|[?#])/i.test(item.url)) continue;
      try{
        const page=await safeGet(item.url);
        if(page.pdf) continue;
        for(const link of linksFrom(page.html,page.url)){
          const label=link.label||link.url;
          const k=kind(label,link.url);
          const found={url:link.url,label,kind:k,found_on:page.url};
          const previous=candidates.get(link.url);
          if(!previous||score(found)>score(previous)) candidates.set(link.url,found);
          if(!expanded.some(x=>x.url===link.url)) expanded.push(found);
        }
      }catch{}
    }
    const results=[...new Map(expanded.concat([...candidates.values()]).map(x=>[x.url,x])).values()]
      .sort((a,b)=>score(b)-score(a)).slice(0,40);
    return NextResponse.json({contest:contest.title,query,results,checked_official_domains:DOMAINS.length,search_warnings:searchErrors,notice:"Busca direcionada à página oficial da banca e aos PDFs vinculados. Editais de abertura são priorizados; retificações, demandas, resultados, gabaritos e provas ficam identificados separadamente."});
  }catch(e){
    console.error("Official document discovery failed:",e);
    return NextResponse.json({error:e instanceof Error?e.message:"Falha ao localizar documentos oficiais."},{status:500});
  }
}
