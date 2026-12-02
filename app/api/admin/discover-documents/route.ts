import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { isAdminRequest } from "@/lib/admin-auth";

export const runtime = "nodejs";
export const maxDuration = 60;

const DOMAINS = ["conhecimento.fgv.br","cebraspe.org.br","concursosfcc.com.br","institutoaocp.org.br","consulplan.net","ibfc.org.br","vunesp.com.br","idecan.org.br","quadrix.org.br","fundatec.org.br","iades.org.br","fumarc.com.br","legalleconcursos.com.br","access.org.br"];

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
    response=await fetch(url,{redirect:"manual",cache:"no-store",headers:{"User-Agent":"Mozilla/5.0 (compatible; ConferidorDeGabaritos/1.0)"},signal:AbortSignal.timeout(12000)});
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
function linksFrom(html:string,base:string) {
  const found:{url:string;label:string}[]=[];
  for(const m of html.matchAll(/<a\b[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi)){
    try{
      const url=new URL(decodeEntities(m[1]),base).toString();
      const label=decodeEntities(m[2].replace(/<[^>]+>/g," ").replace(/\s+/g," ").trim()).slice(0,180);
      if(isOfficial(url)) found.push({url,label});
    }catch{}
  }
  return found;
}
function kind(text:string,url:string) {
  const s=(text+" "+url).toLowerCase();
  if(/gabarito|resposta.*(preliminar|definitiv)|padr[aã]o de resposta/.test(s)) return "Gabarito";
  if(/prova|caderno|quest[oõ]es|tipo.?[0-9]/.test(s)) return "Caderno de prova";
  if(/edital|abertura|anexo|conte[uú]do program[aá]tico/.test(s)) return "Edital / anexo";
  return "Documento oficial";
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
    const queries=[query+" edital PDF banca",query+" prova caderno PDF gabarito banca"];
    const candidates=new Map<string,{url:string;label:string;kind:string;found_on:string}>();
    const searchErrors:string[]=[];
    for(const q of queries){
      try{
        const searchUrl="https://www.bing.com/search?q="+encodeURIComponent(q)+"&count=20";
        const r=await fetch(searchUrl,{headers:{"User-Agent":"Mozilla/5.0"},cache:"no-store",signal:AbortSignal.timeout(15000)});
        if(!r.ok) throw new Error("Busca indisponível ("+r.status+").");
        const html=(await r.text()).slice(0,350000);
        const raw=[...html.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)];
        for(const m of raw){
          let target=decodeEntities(m[1]);
          try{
            const parsed=new URL(target);
            if(parsed.hostname.endsWith("bing.com")){
              const encoded=parsed.searchParams.get("u")||"";
              if(encoded.startsWith("a1")) target=Buffer.from(encoded.slice(2),"base64").toString("utf8");
            }
          }catch{}
          if(!isOfficial(target)) continue;
          const label=decodeEntities(m[2].replace(/<[^>]+>/g," ").replace(/\s+/g," ").trim()).slice(0,180);
          candidates.set(target,{url:target,label:label||target,kind:kind(label,target),found_on:"Pesquisa na web"});
        }
      }catch(e){searchErrors.push(e instanceof Error?e.message:"Falha na pesquisa");}
    }
    if(contest.official_url&&isOfficial(contest.official_url)) candidates.set(contest.official_url,{url:contest.official_url,label:"URL oficial já cadastrada",kind:kind("edital",contest.official_url),found_on:"Cadastro do concurso"});
    const first=[...candidates.values()].slice(0,12);
    const expanded=[...first];
    for(const item of first.slice(0,8)){
      if(/\.pdf(?:$|[?#])/i.test(item.url)) continue;
      try{
        const page=await safeGet(item.url);
        if(page.pdf){item.kind=kind(item.label,item.url);continue;}
        const found=linksFrom(page.html,page.url);
        for(const link of found){
          const label=link.label||link.url;
          const k=kind(label,link.url);
          if(/\.pdf(?:$|[?#])/i.test(link.url)||k!=="Documento oficial"){
            if(!candidates.has(link.url)) expanded.push({url:link.url,label:label||"PDF localizado na página oficial",kind:k,found_on:page.url});
            candidates.set(link.url,{url:link.url,label:label||"PDF localizado na página oficial",kind:k,found_on:page.url});
          }
        }
      }catch{}
    }
    const results=[...new Map(expanded.concat([...candidates.values()]).map(x=>[x.url,x])).values()].slice(0,30);
    return NextResponse.json({contest:contest.title,query,results,checked_official_domains:DOMAINS.length,search_warnings:searchErrors,notice:"Resultados filtrados para domínios oficiais autorizados. Confirme o documento antes de importar; a pesquisa não valida seu conteúdo."});
  }catch(e){
    console.error("Official document discovery failed:",e);
    return NextResponse.json({error:e instanceof Error?e.message:"Falha ao localizar documentos oficiais."},{status:500});
  }
}
