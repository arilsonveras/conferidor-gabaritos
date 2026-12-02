import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { generateText } from "ai";
import { createHash } from "node:crypto";
import { isAdminRequest } from "@/lib/admin-auth";

export const runtime = "nodejs";
export const maxDuration = 60;

const BOARD_DOMAINS = ["conhecimento.fgv.br","cebraspe.org.br","concursosfcc.com.br","institutoaocp.org.br","consulplan.net","ibfc.org.br","vunesp.com.br","idecan.org.br","quadrix.org.br","fundatec.org.br","iades.com.br","fumarc.com.br","legalleconcursos.com.br","access.org.br"];

function official(value: string) {
  try { const u = new URL(value); return u.protocol === "https:" && BOARD_DOMAINS.some(d => u.hostname === d || u.hostname.endsWith("." + d)); }
  catch { return false; }
}
function db() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Configuração do Supabase incompleta.");
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}
async function downloadPdf(initialUrl: string) {
  if (!official(initialUrl)) throw new Error("Use somente URL HTTPS de uma banca oficial autorizada.");
  let url = initialUrl;
  let response: Response | null = null;
  for (let hop = 0; hop < 4; hop++) {
    response = await fetch(url, { redirect: "manual", cache: "no-store", headers: { "User-Agent": "Mozilla/5.0 (compatible; ConferidorDeGabaritos/1.0)" }, signal: AbortSignal.timeout(18000) });
    if ([301,302,303,307,308].includes(response.status)) {
      const location = response.headers.get("location");
      if (!location) throw new Error("Redirecionamento oficial inválido.");
      url = new URL(location, url).toString();
      if (!official(url)) throw new Error("O documento redireciona para domínio não autorizado.");
      continue;
    }
    break;
  }
  if (!response || !response.ok) throw new Error("Não foi possível baixar o PDF oficial (HTTP " + (response?.status || 0) + ").");
  if (!official(url)) throw new Error("A URL final não pertence a uma banca autorizada.");
  if (Number(response.headers.get("content-length") || 0) > 15 * 1024 * 1024) throw new Error("PDF excede o limite de 15 MB.");
  const bytes = Buffer.from(await response.arrayBuffer());
  if (!bytes.length || bytes.length > 15 * 1024 * 1024) throw new Error("PDF vazio ou maior que 15 MB.");
  if (bytes.subarray(0, 5).toString() !== "%PDF-") throw new Error("O endereço informado não retornou um arquivo PDF válido.");
  return { bytes, url };
}
function parseJson(value: string) {
  const cleaned = value.trim().replace(/^\x60\x60\x60(?:json)?\s*/i, "").replace(/\s*\x60\x60\x60$/, "");
  return JSON.parse(cleaned);
}

export async function POST(request: NextRequest) {
  if (!await isAdminRequest()) return NextResponse.json({ error: "Acesso não autorizado." }, { status: 401 });
  try {
    const body = await request.json();
    const exam_type_id = body.exam_type_id;
    const document_url = body.document_url;
    const document_type = body.document_type;
    const version_type = body.version_type;
    if (typeof exam_type_id !== "string" || typeof document_url !== "string" || !official(document_url))
      return NextResponse.json({ error: "Selecione um caderno e informe a URL HTTPS de um PDF hospedado na banca oficial." }, { status: 400 });
    if (!["booklet", "answer_key"].includes(document_type))
      return NextResponse.json({ error: "Tipo de documento inválido." }, { status: 400 });
    if (document_type === "answer_key" && !["preliminary", "final", "corrected"].includes(version_type))
      return NextResponse.json({ error: "Selecione a versão do gabarito." }, { status: 400 });

    const supabase = db();
    const { data: exam, error: examError } = await supabase.from("exam_types")
      .select("id,code,question_count,alternatives,position_id,positions(name,specialty,contests(title,organizer))")
      .eq("id", exam_type_id).single();
    if (examError || !exam) throw new Error("Caderno não encontrado.");
    const file = await downloadPdf(document_url);
    const hash = createHash("sha256").update(file.bytes).digest("hex");
    const prompt = document_type === "booklet"
      ? "Você extrai estrutura de provas objetivas com rigor. Analise o PDF. Concurso/cargo/caderno: " + JSON.stringify(exam) +
        ". Extraia APENAS os números das questões existentes e, quando explícita, a disciplina de cada uma. Não invente número nem disciplina. Responda somente JSON: {\"document_kind\":\"question_booklet\",\"complete\":true,\"questions\":[{\"question_number\":1,\"discipline\":\"Língua Portuguesa ou null\",\"module\":null}]}. A lista deve representar todas as questões do caderno, numeradas de 1 a " + exam.question_count + ". Se não conseguir confirmar todas, inclua apenas as confirmadas e informe complete=false. Não responda com gabarito."
      : "Você extrai gabaritos de concursos. Analise o PDF e identifique se é gabarito oficial preliminar, definitivo ou definitivo corrigido. Tipo esperado: " + version_type +
        ". Caderno: " + JSON.stringify(exam) + ". Extraia respostas somente quando legíveis e explícitas. Alternativas válidas: " + (exam.alternatives || []).join(", ") +
        ". Responda somente JSON: {\"document_kind\":\"answer_key\",\"version_type\":\"preliminary|final|corrected\",\"answers\":{\"1\":\"A\"},\"complete\":true,\"confidence\":0.0}. Use chaves numéricas em string. Não invente respostas. Se alguma questão estiver ilegível/ausente, complete=false e omita a resposta.";
    const result = await generateText({
      model: "google/gemini-2.5-flash",
      messages: [{ role: "user", content: [{ type: "text", text: prompt }, { type: "file", mediaType: "application/pdf", data: file.bytes }] }],
      temperature: 0, maxOutputTokens: 12000, abortSignal: AbortSignal.timeout(50000)
    });
    const extracted = parseJson(result.text || "");
    if (document_type === "booklet") {
      if (extracted.document_kind !== "question_booklet" || !Array.isArray(extracted.questions))
        throw new Error("O Gemini não confirmou que o PDF é um caderno de questões.");
      const rows = extracted.questions.filter((q: any) => Number.isInteger(q.question_number) && q.question_number >= 1 && q.question_number <= exam.question_count);
      const numbers = rows.map((q: any) => q.question_number);
      if (new Set(numbers).size !== numbers.length) throw new Error("A extração encontrou números de questões duplicados; nenhum dado foi salvo.");
      if (numbers.length !== exam.question_count || !Array.from({length: exam.question_count}, (_, i) => i + 1).every(n => numbers.includes(n))) {
        return NextResponse.json({ saved: false, complete: false, extracted_count: numbers.length, expected_count: exam.question_count, questions: rows, warning: "A extração não confirmou todas as questões. Nada foi gravado; revise o PDF ou tente uma cópia mais legível." });
      }
      const insertRows = rows.map((q: any) => ({
        exam_type_id, question_number: q.question_number,
        discipline: typeof q.discipline === "string" && q.discipline.trim() ? q.discipline.trim().slice(0, 120) : null,
        module: typeof q.module === "string" && q.module.trim() ? q.module.trim().slice(0, 120) : null,
        weight: 1, annulled: false
      }));
      const { error } = await supabase.from("questions").upsert(insertRows, { onConflict: "exam_type_id,question_number" });
      if (error) throw error;
      const { error: statusError } = await supabase.from("exam_types").update({ structure_status: "extracted_pending" }).eq("id", exam_type_id);
      if (statusError) throw statusError;
      return NextResponse.json({ saved: true, complete: true, document_type, source_url: file.url, extracted_count: insertRows.length, review_required: true, message: "Questões importadas como pendentes de revisão. Confira a numeração e as disciplinas antes de validar o caderno." });
    }

    if (extracted.document_kind !== "answer_key" || !extracted.answers || typeof extracted.answers !== "object" || Array.isArray(extracted.answers))
      throw new Error("O Gemini não identificou um gabarito válido neste PDF.");
    const answers = extracted.answers as Record<string, unknown>;
    const expected = Array.from({length: exam.question_count}, (_, i) => String(i + 1));
    const keys = Object.keys(answers);
    const alternatives = (exam.alternatives || []).map((a: string) => a.toUpperCase());
    const valid = extracted.complete === true && keys.length === exam.question_count &&
      expected.every(k => Object.prototype.hasOwnProperty.call(answers, k) && alternatives.includes(String(answers[k]).toUpperCase()));
    if (!valid) return NextResponse.json({ saved: false, complete: false, extracted_count: keys.length, expected_count: exam.question_count, answers, warning: "O gabarito está incompleto ou contém alternativa inválida. Nada foi gravado." });
    const { data, error } = await supabase.from("answer_key_versions").insert({
      exam_type_id, version_type, source_url: file.url, answers, is_current: false,
      verified_by_admin: false, verified_automatically: false,
      extraction_confidence: Number.isFinite(Number(extracted.confidence)) ? Math.max(0, Math.min(1, Number(extracted.confidence))) : null,
      source_hash: hash
    }).select("id,version_type,is_current,verified_by_admin,extraction_confidence").single();
    if (error) throw error;
    return NextResponse.json({ saved: true, complete: true, document_type, item: data, extracted_count: keys.length, source_url: file.url, review_required: true, message: "Gabarito importado como pendente. Ele não é usado na correção até a aprovação manual." });
  } catch (error) {
    console.error("Official PDF import failed:", error);
    return NextResponse.json({ error: error instanceof Error ? error.message : "Falha na importação do documento." }, { status: 500 });
  }
}
