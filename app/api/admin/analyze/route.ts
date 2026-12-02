import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { isAdminRequest } from "@/lib/admin-auth";

export const runtime = "nodejs";
export const maxDuration = 60;

const BOARD_DOMAINS = [
  "conhecimento.fgv.br", "cebraspe.org.br", "concursosfcc.com.br",
  "institutoaocp.org.br", "consulplan.net", "ibfc.org.br", "vunesp.com.br",
  "idecan.org.br", "quadrix.org.br", "fundatec.org.br", "iades.com.br",
  "fumarc.com.br", "legalleconcursos.com.br", "access.org.br"
];

function isOfficial(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && BOARD_DOMAINS.some(domain =>
      url.hostname === domain || url.hostname.endsWith("." + domain)
    );
  } catch { return false; }
}

function getDb() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Configuração do Supabase incompleta no Vercel.");
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

async function downloadDocument(url: string) {
  if (!isOfficial(url)) throw new Error("O documento não pertence a um domínio oficial autorizado da banca.");
  const response = await fetch(url, {
    headers: { "User-Agent": "Mozilla/5.0 (compatible; ConferidorDeGabaritos/1.0)" },
    redirect: "follow", cache: "no-store", signal: AbortSignal.timeout(18000)
  });
  if (!response.ok) throw new Error("A banca não permitiu baixar o documento (HTTP " + response.status + ").");
  const finalUrl = response.url;
  if (!isOfficial(finalUrl)) throw new Error("O endereço do documento redirecionou para um domínio não autorizado.");
  const type = (response.headers.get("content-type") || "").toLowerCase();
  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.length > 15 * 1024 * 1024) throw new Error("O documento excede o limite de 15 MB para análise automática.");
  if (!buffer.length) throw new Error("O documento oficial está vazio.");
  const isPdf = type.includes("pdf") || buffer.subarray(0, 5).toString() === "%PDF-";
  if (isPdf) return { kind: "pdf" as const, url: finalUrl, data: buffer.toString("base64") };

  const html = buffer.toString("utf8");
  const links = [...html.matchAll(/<a\\b[^>]*href=["']([^"'#]+)["'][^>]*>([\\s\\S]*?)<\\/a>/gi)]
    .map(match => {
      try {
        const target = new URL(match[1], finalUrl);
        const label = match[2].replace(/<[^>]+>/g, " ").replace(/\\s+/g, " ").trim();
        return { url: target.toString(), label };
      } catch { return null; }
    })
    .filter((item): item is {url:string;label:string} => !!item && isOfficial(item.url));
  const pdfLinks = links.filter(link => /\\.pdf(?:$|[?#])/i.test(link.url) || /edital|abertura|normas|anexo/i.test(link.label))
    .sort((a,b) => Number(/edital|abertura/i.test(b.label)) - Number(/edital|abertura/i.test(a.label)));
  const text = html
    .replace(/<(script|style|noscript)[\\s\\S]*?<\\/\\1>/gi, " ")
    .replace(/<br\\s*\\/?\\s*>|<\\/(p|div|li|tr|h[1-6])>/gi, "\\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/[ \\t]+/g, " ").replace(/\\n\\s*\\n+/g, "\\n").trim()
    .slice(0, 70000);
  if (pdfLinks.length) {
    const pdf = await downloadDocument(pdfLinks[0].url);
    if (pdf.kind === "pdf") return pdf;
  }
  if (text.length < 1200) throw new Error("A página oficial não contém texto suficiente nem foi possível localizar o PDF do edital.");
  return { kind: "text" as const, url: finalUrl, data: text };
}

async function analyzeWithGemini(document: Awaited<ReturnType<typeof downloadDocument>>, contestTitle: string) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error("Falta configurar GEMINI_API_KEY nas variáveis de ambiente do Vercel.");
  const prompt = `
Você é um extrator rigoroso de dados de editais de concursos públicos brasileiros.
Analise o documento fornecido e devolva APENAS JSON válido.
Concurso informado pelo administrador: ${contestTitle}

REGRAS OBRIGATÓRIAS:
- Identifique se é edital de abertura completo, retificação, convocação, resultado, demanda candidato/vaga, gabarito ou outro documento.
- Só considere elegível para cadastro automático um EDITAL DE ABERTURA ou documento oficial que claramente contenha o quadro completo de cargos e o conteúdo programático. Retificação isolada, lista de demanda, notícia, convocação e resultado NÃO são edital de abertura.
- Não invente campos. Use null quando não houver evidência. Use arrays vazios quando não houver dados.
- Extraia todos os cargos e cada especialidade separadamente, vagas apenas se explícitas.
- Extraia disciplinas e tópicos do conteúdo programático por cargo/especialidade, sem misturar conteúdo de cargos diferentes.
- Extraia quantidade de questões e tipos de caderno somente se expressos no documento.
- Data da prova em YYYY-MM-DD somente se confirmada.
- Se o documento não for o edital de abertura ou não tiver conteúdo programático confiável, elegible=false e explique em reason.
- Não confunda número de vagas com cadastro reserva. Não transforme títulos de seções ou palavras soltas em disciplinas.
Formato:
{
 "document_type":"opening_notice|amendment|candidate_demand|result|call|answer_key|other",
 "eligible":true,
 "reason":"...",
 "contest_title":"...",
 "institution":"...",
 "organizer":"...",
 "notice_number":"...",
 "exam_date":"YYYY-MM-DD ou null",
 "positions":[
  {"name":"...", "specialty":"... ou null", "vacancies":number|null,
   "exam_types":[{"code":"...", "question_count":number|null, "alternatives":["A","B","C","D","E"]}],
   "disciplines":[{"name":"...", "topics":["..."]}]}
 ]
}
Se não houver prova/caderno descrito, deixe exam_types vazio. Se conteúdo programático não estiver localizado de forma confiável, eligible=false.
`;
  const parts: any[] = [{ text: prompt }];
  if (document.kind === "pdf") parts.push({ inline_data: { mime_type: "application/pdf", data: document.data } });
  else parts.push({ text: "TEXTO EXTRAÍDO DA PÁGINA OFICIAL:\\n" + document.data });
  const response = await fetch("https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=" + encodeURIComponent(apiKey), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ role: "user", parts }],
      generationConfig: { temperature: 0.1, responseMimeType: "application/json" }
    }),
    signal: AbortSignal.timeout(45000)
  });
  const payload = await response.json();
  if (!response.ok) {
    const detail = payload?.error?.message || "Erro na API Gemini (" + response.status + ").";
    throw new Error(detail.slice(0, 500));
  }
  const output = payload?.candidates?.[0]?.content?.parts?.map((part: any) => part.text || "").join("");
  if (!output) throw new Error("O Gemini não retornou uma análise utilizável.");
  const clean = output.replace(/^```(?:json)?\\s*/i, "").replace(/\\s*```$/, "");
  try { return JSON.parse(clean); }
  catch { throw new Error("O Gemini retornou dados em formato inválido. Nenhum cadastro foi realizado."); }
}

export async function POST(request: NextRequest) {
  if (!await isAdminRequest()) return NextResponse.json({ error: "Acesso não autorizado." }, { status: 401 });
  try {
    const body = await request.json();
    if (typeof body.contest_id !== "string") return NextResponse.json({ error: "Selecione um concurso cadastrado." }, { status: 400 });
    const supabase = getDb();
    const { data: contest, error: contestError } = await supabase.from("contests")
      .select("id,title,institution,organizer,notice_number,official_url,exam_date")
      .eq("id", body.contest_id).single();
    if (contestError || !contest) throw new Error("Concurso não encontrado.");
    if (!contest.official_url || !isOfficial(contest.official_url)) throw new Error("Informe primeiro a URL HTTPS do edital em domínio oficial da banca.");
    const document = await downloadDocument(contest.official_url);
    const analysis = await analyzeWithGemini(document, contest.title);
    if (!analysis || typeof analysis !== "object") throw new Error("Análise do Gemini inválida.");
    const documentType = String(analysis.document_type || "other");
    const eligible = analysis.eligible === true && documentType === "opening_notice";
    if (!eligible) {
      return NextResponse.json({
        eligible: false, document_type: documentType,
        reason: String(analysis.reason || "O documento não foi confirmado como edital de abertura completo."),
        source_url: document.url, inserted_positions: 0, inserted_exam_types: 0
      });
    }
    if (!Array.isArray(analysis.positions) || analysis.positions.length === 0) {
      return NextResponse.json({ eligible: false, reason: "O edital não apresentou cargos identificáveis com segurança. Nenhum dado foi cadastrado.", source_url: document.url });
    }

    const updates: Record<string, any> = {};
    if (typeof analysis.contest_title === "string" && analysis.contest_title.trim()) updates.title = analysis.contest_title.trim();
    if (typeof analysis.institution === "string" && analysis.institution.trim()) updates.institution = analysis.institution.trim();
    if (typeof analysis.organizer === "string" && analysis.organizer.trim()) updates.organizer = analysis.organizer.trim();
    if (typeof analysis.notice_number === "string" && analysis.notice_number.trim()) updates.notice_number = analysis.notice_number.trim();
    if (typeof analysis.exam_date === "string" && /^\\d{4}-\\d{2}-\\d{2}$/.test(analysis.exam_date)) updates.exam_date = analysis.exam_date;
    updates.official_url = document.url;
    await supabase.from("contests").update(updates).eq("id", contest.id);

    let insertedPositions = 0;
    let insertedExamTypes = 0;
    const summary: any[] = [];
    for (const position of analysis.positions.slice(0, 100)) {
      if (typeof position?.name !== "string" || !position.name.trim()) continue;
      const name = position.name.trim();
      const specialty = typeof position.specialty === "string" && position.specialty.trim() ? position.specialty.trim() : null;
      const { data: existing } = await supabase.from("positions").select("id").eq("contest_id", contest.id).eq("name", name).eq("specialty", specialty).maybeSingle();
      let positionId = existing?.id;
      if (!positionId) {
        const { data, error } = await supabase.from("positions").insert({
          contest_id: contest.id, name, specialty,
          vacancies: Number.isInteger(position.vacancies) && position.vacancies >= 0 ? position.vacancies : null
        }).select("id").single();
        if (error) throw error;
        positionId = data.id; insertedPositions++;
      }
      const examTypes = Array.isArray(position.exam_types) ? position.exam_types : [];
      for (const exam of examTypes.slice(0, 20)) {
        if (!exam || typeof exam.code !== "string" || !exam.code.trim()) continue;
        const count = Number(exam.question_count);
        if (!Number.isInteger(count) || count < 1 || count > 300) continue;
        const { data: oldExam } = await supabase.from("exam_types").select("id").eq("position_id", positionId).eq("code", exam.code.trim()).maybeSingle();
        if (oldExam) continue;
        const alternatives = Array.isArray(exam.alternatives) ? exam.alternatives.filter((x: any) => typeof x === "string").map((x: string) => x.toUpperCase()).slice(0, 10) : ["A","B","C","D","E"];
        const { error } = await supabase.from("exam_types").insert({
          position_id: positionId, code: exam.code.trim(), question_count: count,
          alternatives: alternatives.length >= 2 ? alternatives : ["A","B","C","D","E"],
          structure_status: "candidate_supplied", rules_verified: false
        });
        if (error) throw error;
        insertedExamTypes++;
      }
      summary.push({
        name, specialty, vacancies: position.vacancies ?? null,
        disciplines: Array.isArray(position.disciplines) ? position.disciplines.filter((d: any) => typeof d?.name === "string").map((d: any) => ({ name: d.name, topics: Array.isArray(d.topics) ? d.topics.filter((t: any) => typeof t === "string").slice(0, 100) : [] })) : []
      });
    }
    return NextResponse.json({
      eligible: true, reason: String(analysis.reason || "Edital de abertura analisado."),
      source_url: document.url, inserted_positions: insertedPositions,
      inserted_exam_types: insertedExamTypes, positions: summary,
      note: "Cargos e cadernos foram cadastrados como rascunho. Questões e gabaritos dependem dos respectivos documentos oficiais; nada foi publicado automaticamente."
    });
  } catch (error) {
    console.error("Gemini edital analysis failed:", error);
    return NextResponse.json({ error: error instanceof Error ? error.message : "Falha na análise automática." }, { status: 500 });
  }
}
