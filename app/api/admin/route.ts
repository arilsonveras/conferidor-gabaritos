import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { isAdminRequest } from "@/lib/admin-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const BOARD_DOMAINS = ["conhecimento.fgv.br","cebraspe.org.br","concursosfcc.com.br","institutoaocp.org.br","consulplan.net","ibfc.org.br","vunesp.com.br","idecan.org.br","quadrix.org.br","fundatec.org.br","iades.com.br","fumarc.com.br","legalleconcursos.com.br","access.org.br"];

function officialUrl(value: unknown) {
  if (typeof value !== "string") return false;
  try {
    const u = new URL(value);
    return u.protocol === "https:" && BOARD_DOMAINS.some(d => u.hostname === d || u.hostname.endsWith("." + d));
  } catch { return false; }
}

function db() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Configure NEXT_PUBLIC_SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY no Vercel.");
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

export async function GET() {
  if (!await isAdminRequest()) return NextResponse.json({ error: "Acesso não autorizado." }, { status: 401 });
  try {
    const supabase = db();
    const { data, error } = await supabase.from("contests").select(`
      id,title,institution,organizer,notice_number,official_url,exam_date,status,
      positions(id,name,specialty,vacancies,exam_types(id,code,question_count,alternatives,structure_status,rules_verified,questions(id,question_number,discipline,module,weight,annulled),answer_key_versions(id,version_type,source_url,answers,is_current,verified_by_admin,verified_automatically,extraction_confidence)))
    `).order("created_at", { ascending: false }).limit(100);
    if (error) throw error;
    return NextResponse.json({ contests: data || [] });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Falha ao consultar banco." }, { status: 503 });
  }
}

export async function POST(request: NextRequest) {
  if (!await isAdminRequest()) return NextResponse.json({ error: "Acesso não autorizado." }, { status: 401 });
  try {
    const body = await request.json();
    const supabase = db();

    if (body.action === "create_contest") {
      if (typeof body.title !== "string" || !body.title.trim()) return NextResponse.json({ error: "Informe o nome do concurso." }, { status: 400 });
      if (body.official_url && !officialUrl(body.official_url)) return NextResponse.json({ error: "O edital deve apontar para HTTPS de uma banca oficial reconhecida." }, { status: 400 });
      const { data, error } = await supabase.from("contests").insert({
        title: body.title.trim(), institution: body.institution || null, organizer: body.organizer || null,
        notice_number: body.notice_number || null, official_url: body.official_url || null,
        exam_date: body.exam_date || null, status: "draft"
      }).select("id,title,status").single();
      if (error) throw error;
      return NextResponse.json({ item: data });
    }

    if (body.action === "create_position") {
      if (!body.contest_id || typeof body.name !== "string" || !body.name.trim()) return NextResponse.json({ error: "Selecione concurso e informe cargo." }, { status: 400 });
      const { data, error } = await supabase.from("positions").insert({
        contest_id: body.contest_id, name: body.name.trim(), specialty: body.specialty || null,
        vacancies: body.vacancies === "" || body.vacancies == null ? null : Number(body.vacancies)
      }).select("id,name").single();
      if (error) throw error;
      return NextResponse.json({ item: data });
    }

    if (body.action === "create_exam_type") {
      if (!body.position_id || typeof body.code !== "string" || !body.code.trim()) return NextResponse.json({ error: "Selecione cargo e informe o código do caderno." }, { status: 400 });
      const count = Number(body.question_count);
      if (!Number.isInteger(count) || count < 1 || count > 300) return NextResponse.json({ error: "Quantidade de questões inválida." }, { status: 400 });
      const alternatives = typeof body.alternatives === "string" ? body.alternatives.split(",").map((x: string) => x.trim().toUpperCase()).filter(Boolean) : ["A","B","C","D","E"];
      if (alternatives.length < 2 || alternatives.length > 10 || new Set(alternatives).size !== alternatives.length) return NextResponse.json({ error: "Alternativas inválidas." }, { status: 400 });
      const { data, error } = await supabase.from("exam_types").insert({
        position_id: body.position_id, code: body.code.trim(), question_count: count, alternatives,
        structure_status: "candidate_supplied", rules_verified: false
      }).select("id,code").single();
      if (error) throw error;
      return NextResponse.json({ item: data });
    }

    if (body.action === "import_questions") {
      if (!body.exam_type_id || !Array.isArray(body.questions) || body.questions.length < 1 || body.questions.length > 300) return NextResponse.json({ error: "Envie uma lista de questões válida." }, { status: 400 });
      const rows = body.questions.map((q: any) => ({
        exam_type_id: body.exam_type_id, question_number: Number(q.question_number),
        discipline: typeof q.discipline === "string" ? q.discipline.trim() || null : null,
        module: typeof q.module === "string" ? q.module.trim() || null : null,
        weight: Number.isFinite(Number(q.weight)) && Number(q.weight) > 0 ? Number(q.weight) : 1,
        annulled: q.annulled === true
      }));
      const nums = rows.map((q: any) => q.question_number);
      if (rows.some((q: any) => !Number.isInteger(q.question_number) || q.question_number < 1) || new Set(nums).size !== nums.length) return NextResponse.json({ error: "Números de questões inválidos ou duplicados." }, { status: 400 });
      const { data: exam, error: examError } = await supabase.from("exam_types").select("question_count").eq("id", body.exam_type_id).single();
      if (examError) throw examError;
      if (rows.length !== exam.question_count || nums.sort((a: number,b: number) => a-b).some((n: number,i: number) => n !== i+1)) return NextResponse.json({ error: "A lista deve conter exatamente todas as questões, em sequência, conforme o caderno." }, { status: 400 });
      const { error } = await supabase.from("questions").upsert(rows, { onConflict: "exam_type_id,question_number" });
      if (error) throw error;
      return NextResponse.json({ imported: rows.length });
    }

    if (body.action === "create_answer_key") {
      if (!body.exam_type_id || !["preliminary","final","corrected"].includes(body.version_type) || !officialUrl(body.source_url)) return NextResponse.json({ error: "Tipo ou URL de gabarito inválidos. Use endereço HTTPS oficial da banca." }, { status: 400 });
      const answers = body.answers;
      if (!answers || typeof answers !== "object" || Array.isArray(answers)) return NextResponse.json({ error: "Informe o gabarito como objeto JSON, por exemplo: { \"1\": \"A\" }." }, { status: 400 });
      const { data: exam, error: examError } = await supabase.from("exam_types").select("question_count,alternatives").eq("id", body.exam_type_id).single();
      if (examError) throw examError;
      const keys = Object.keys(answers);
      const valid = keys.length === exam.question_count && Array.from({length: exam.question_count},(_,i)=>String(i+1)).every(k => Object.prototype.hasOwnProperty.call(answers,k) && (exam.alternatives as string[]).includes(String(answers[k]).toUpperCase()));
      if (!valid) return NextResponse.json({ error: "O gabarito precisa conter todas as questões, sem lacunas, com alternativas válidas." }, { status: 400 });
      const { error: clearError } = await supabase.from("answer_key_versions").update({is_current:false}).eq("exam_type_id",body.exam_type_id);
      if (clearError) throw clearError;
      const { data, error } = await supabase.from("answer_key_versions").insert({
        exam_type_id: body.exam_type_id, version_type: body.version_type, source_url: body.source_url,
        answers, is_current: true, verified_by_admin: true, verified_automatically: false
      }).select("id,version_type,is_current,verified_by_admin").single();
      if (error) throw error;
      return NextResponse.json({ item: data });
    }

    if (body.action === "approve_extracted_key") {
      if (typeof body.answer_key_id !== "string") return NextResponse.json({ error: "Gabarito pendente não identificado." }, { status: 400 });
      const { data: pending, error: pendingError } = await supabase.from("answer_key_versions")
        .select("id,exam_type_id,source_url,answers,version_type,verified_by_admin")
        .eq("id", body.answer_key_id).single();
      if (pendingError || !pending) throw new Error("Gabarito pendente não encontrado.");
      if (pending.verified_by_admin || !officialUrl(pending.source_url)) return NextResponse.json({ error: "Este gabarito já foi validado ou a origem não é oficial." }, { status: 409 });
      const { data: exam, error: examError } = await supabase.from("exam_types").select("question_count,alternatives").eq("id", pending.exam_type_id).single();
      if (examError) throw examError;
      const answers = pending.answers as Record<string, unknown>;
      const keys = Object.keys(answers || {});
      const expected = Array.from({length: exam.question_count}, (_, i) => String(i + 1));
      const alternatives = (exam.alternatives as string[]).map((x: string) => x.toUpperCase());
      const complete = keys.length === exam.question_count && expected.every(k => Object.prototype.hasOwnProperty.call(answers, k) && alternatives.includes(String(answers[k]).toUpperCase()));
      if (!complete) return NextResponse.json({ error: "O gabarito pendente não contém todas as questões ou possui alternativas inválidas." }, { status: 409 });
      const { error: clearError } = await supabase.from("answer_key_versions").update({is_current:false}).eq("exam_type_id", pending.exam_type_id);
      if (clearError) throw clearError;
      const { error } = await supabase.from("answer_key_versions").update({is_current:true,verified_by_admin:true,verified_automatically:false}).eq("id", pending.id);
      if (error) throw error;
      return NextResponse.json({ approved: true });
    }

    if (body.action === "set_exam_verified") {
      const { data: exam, error: examError } = await supabase.from("exam_types").select("id,question_count,questions(id,question_number),answer_key_versions(id,source_url,answers,is_current,verified_by_admin)").eq("id",body.exam_type_id).single();
      if (examError) throw examError;
      const questions = exam.questions || [];
      const keys = exam.answer_key_versions || [];
      const current = keys.find((k: any) => k.is_current && k.verified_by_admin && officialUrl(k.source_url));
      const completeQuestions = questions.length === exam.question_count && new Set(questions.map((q: any)=>q.question_number)).size === exam.question_count;
      if (!completeQuestions || !current) return NextResponse.json({ error: "Não é possível validar: confira todas as questões e um gabarito oficial completo." }, { status: 409 });
      const { error } = await supabase.from("exam_types").update({structure_status:"verified"}).eq("id",body.exam_type_id);
      if (error) throw error;
      return NextResponse.json({ verified: true });
    }

    if (body.action === "set_contest_status") {
      if (!["draft","published","archived"].includes(body.status)) return NextResponse.json({ error: "Situação inválida." }, { status: 400 });
      if (body.status === "published") {
        const { data, error } = await supabase.from("positions").select("id,exam_types(id,structure_status,answer_key_versions(id,is_current,verified_by_admin,source_url))").eq("contest_id",body.contest_id);
        if (error) throw error;
        const ready = (data || []).some((p: any) => (p.exam_types || []).some((e: any) => e.structure_status === "verified" && (e.answer_key_versions || []).some((k: any) => k.is_current && k.verified_by_admin && officialUrl(k.source_url))));
        if (!ready) return NextResponse.json({ error: "O concurso só pode ser publicado quando tiver ao menos um caderno completo e gabarito oficial validado." }, { status: 409 });
      }
      const { error } = await supabase.from("contests").update({status:body.status,updated_at:new Date().toISOString()}).eq("id",body.contest_id);
      if (error) throw error;
      return NextResponse.json({ updated: true });
    }

    return NextResponse.json({ error: "Ação administrativa desconhecida." }, { status: 400 });
  } catch (error) {
    console.error("Admin action failed:", error);
    return NextResponse.json({ error: error instanceof Error ? error.message : "Falha ao executar operação." }, { status: 500 });
  }
}
