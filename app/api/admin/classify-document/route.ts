import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { generateText } from "ai";
import { isAdminRequest } from "@/lib/admin-auth";

export const runtime = "nodejs";
export const maxDuration = 60;

const DOMAINS = ["conhecimento.fgv.br","cebraspe.org.br","concursosfcc.com.br","institutoaocp.org.br","consulplan.net","ibfc.org.br","vunesp.com.br","idecan.org.br","quadrix.org.br","fundatec.org.br","iades.com.br","fumarc.com.br","legalleconcursos.com.br","access.org.br"];
function official(value: unknown) {
  if (typeof value !== "string") return false;
  try { const u = new URL(value); return u.protocol === "https:" && DOMAINS.some(d => u.hostname === d || u.hostname.endsWith("." + d)); } catch { return false; }
}
function db() {
  const url=process.env.NEXT_PUBLIC_SUPABASE_URL, key=process.env.SUPABASE_SERVICE_ROLE_KEY;
  if(!url||!key) throw new Error("Configuração do Supabase incompleta.");
  return createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}});
}
async function fetchPdf(initial: string) {
  if(!official(initial)) throw new Error("O documento precisa estar hospedado em domínio HTTPS oficial autorizado.");
  let url=initial, response:Response|null=null;
  for(let i=0;i<4;i++){
    response=await fetch(url,{redirect:"manual",cache:"no-store",headers:{"User-Agent":"Mozilla/5.0 (compatible; ConferidorDeGabaritos/1.0)"},signal:AbortSignal.timeout(18000)});
    if([301,302,303,307,308].includes(response.status)){
      const loc=response.headers.get("location"); if(!loc) throw new Error("Redirecionamento inválido.");
      url=new URL(loc,url).toString(); if(!official(url)) throw new Error("Redirecionamento para domínio não autorizado."); continue;
    }
    break;
  }
  if(!response?.ok) throw new Error("Não foi possível acessar o documento oficial (HTTP "+(response?.status||0)+").");
  if(Number(response.headers.get("content-length")||0)>15*1024*1024) throw new Error("PDF excede 15 MB.");
  const bytes=Buffer.from(await response.arrayBuffer());
  if(!bytes.length||bytes.length>15*1024*1024||bytes.subarray(0,5).toString()!=="%PDF-") throw new Error("O endereço não retornou um PDF válido de até 15 MB.");
  return bytes;
}
export async function POST(request:NextRequest){
  if(!await isAdminRequest()) return NextResponse.json({error:"Acesso não autorizado."},{status:401});
  try{
    const body=await request.json();
    if(typeof body.contest_id!=="string"||!official(body.document_url)) return NextResponse.json({error:"Concurso ou URL oficial inválidos."},{status:400});
    const supabase=db();
    const {data:contest,error}=await supabase.from("contests").select("id,title,institution,organizer,notice_number,positions(id,name,specialty,exam_types(id,code,question_count,alternatives))").eq("id",body.contest_id).single();
    if(error||!contest) throw new Error("Concurso não encontrado.");
    const candidates=(contest.positions||[]).flatMap((p:any)=>(p.exam_types||[]).map((e:any)=>({exam_type_id:e.id,position_id:p.id,position:p.name,specialty:p.specialty,booklet_code:e.code,question_count:e.question_count,alternatives:e.alternatives})));
    if(!candidates.length) return NextResponse.json({matched:false,reason:"Este concurso ainda não possui cargos e tipos de caderno cadastrados.",candidates:[]});
    const bytes=await fetchPdf(body.document_url);
    const prompt = `Você é um classificador rigoroso de documentos oficiais de concursos. Examine o PDF e compare com os dados do concurso e os cadernos cadastrados.
CONCURSO: ${JSON.stringify({title:contest.title,institution:contest.institution,organizer:contest.organizer,notice_number:contest.notice_number})}
CADERNOS CANDIDATOS (use somente os IDs abaixo): ${JSON.stringify(candidates)}
Identifique se o PDF é caderno de questões ou gabarito. Leia capa, cabeçalho, cargo/especialidade, código/cor/tipo do caderno e quantidade de questões.
Responda SOMENTE JSON neste formato: {"document_kind":"booklet|answer_key|other","version_type":"preliminary|final|corrected|null","matched_exam_type_id":"ID exato ou null","detected_position":"texto ou null","detected_specialty":"texto ou null","detected_booklet_code":"texto ou null","detected_question_count":0,"confidence":0.0,"reason":"justificativa curta"}.
Regras: jamais invente. Só informe matched_exam_type_id se o PDF identificar inequivocamente o mesmo concurso, cargo/especialidade e tipo/código de caderno. Quantidade de questões deve ser compatível. Se houver ambiguidade, documento de outro concurso, edital, retificação, lista de demanda ou informação insuficiente, use null. Confidence entre 0 e 1. `;
    const result=await generateText({model:"google/gemini-2.5-flash",messages:[{role:"user",content:[{type:"text",text:prompt},{type:"file",mediaType:"application/pdf",data:bytes}]}],temperature:0,maxOutputTokens:1800,abortSignal:AbortSignal.timeout(50000)});
    const parsed=JSON.parse((result.text||"").trim().replace(/^```(?:json)?\s*/i,"").replace(/\s*```$/,""));
    const candidate=candidates.find((x:any)=>x.exam_type_id===parsed.matched_exam_type_id);
    const confidence=Number(parsed.confidence);
    const matched=!!candidate&&confidence>=0.85&&["booklet","answer_key"].includes(parsed.document_kind)&&Number(parsed.detected_question_count)===Number(candidate.question_count);
    return NextResponse.json({matched,exam_type_id:matched?candidate.exam_type_id:null,position:parsed.detected_position||null,specialty:parsed.detected_specialty||null,booklet_code:parsed.detected_booklet_code||null,document_type:parsed.document_kind==="answer_key"?"answer_key":"booklet",version_type:["preliminary","final","corrected"].includes(parsed.version_type)?parsed.version_type:"final",confidence:Number.isFinite(confidence)?Math.max(0,Math.min(1,confidence)):null,reason:typeof parsed.reason==="string"?parsed.reason.slice(0,500):"Identificação não conclusiva.",source_url:body.document_url});
  }catch(e){
    console.error("Official document classification failed:",e);
    return NextResponse.json({error:e instanceof Error?e.message:"Falha ao identificar o documento."},{status:500});
  }
}
