import {NextResponse} from "next/server";
import {createClient} from "@supabase/supabase-js";
export const dynamic="force-dynamic";
const DOMAINS=["conhecimento.fgv.br","cebraspe.org.br","concursosfcc.com.br","institutoaocp.org.br","consulplan.net","ibfc.org.br","vunesp.com.br","idecan.org.br","quadrix.org.br","fundatec.org.br","iades.com.br","fumarc.com.br","legalleconcursos.com.br","access.org.br"];
function official(v:string|null){if(!v)return false;try{const u=new URL(v);return u.protocol==="https:"&&DOMAINS.some(d=>u.hostname===d||u.hostname.endsWith("."+d));}catch{return false;}}
export async function GET(){
 const url=process.env.NEXT_PUBLIC_SUPABASE_URL,key=process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
 if(!url||!key)return NextResponse.json({results:[],error:"Catálogo temporariamente indisponível."},{status:503});
 const db=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}});
 const {data,error}=await db.from("contests").select(`id,title,institution,organizer,notice_number,official_url,exam_date,created_at,positions(id,name,specialty,vacancies,exam_types(id,code,question_count,alternatives,rules_verified,structure_status,answer_key_versions(id,version_type,source_url,is_current,verified_by_admin,verified_automatically,answers)))`).eq("status","published").order("exam_date",{ascending:false,nullsFirst:false}).order("created_at",{ascending:false});
 if(error){console.error("Catalog query failed:",error.message);return NextResponse.json({results:[],error:"Não foi possível carregar o catálogo oficial."},{status:503});}
 const results=(data||[]).filter(c=>official(c.official_url)).map(c=>({...c,positions:(c.positions||[]).map(p=>({...p,exam_types:(p.exam_types||[]).flatMap(e=>{const keys=(e.answer_key_versions||[]).filter(k=>k.is_current===true&&k.verified_by_admin===true&&k.verified_automatically!==true&&official(k.source_url));if(e.structure_status!=="verified"||!keys.length)return [];return [{id:e.id,code:e.code,question_count:e.question_count,alternatives:e.alternatives||[],rules_verified:e.rules_verified===true,structure_status:e.structure_status,answer_key:{id:keys[0].id,version_type:keys[0].version_type,source_url:keys[0].source_url,is_current:true,verified_by_admin:true}}];})})).filter(p=>p.exam_types.length)})).filter(c=>c.positions.length);
 return NextResponse.json({results,count:results.length,unique_by:"contest_id",sort:"exam_date_desc"});
}