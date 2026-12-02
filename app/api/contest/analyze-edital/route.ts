import { NextRequest, NextResponse } from "next/server";
import { generateText } from "ai";

export const runtime = "nodejs";
export const maxDuration = 60;

const DOMAINS = ["conhecimento.fgv.br","cebraspe.org.br","concursosfcc.com.br","institutoaocp.org.br","consulplan.net","ibfc.org.br","vunesp.com.br","idecan.org.br","quadrix.org.br","fundatec.org.br","iades.com.br","fumarc.com.br","legalleconcursos.com.br","access.org.br"];
function isOfficial(value: string) {
  try { const u = new URL(value); return u.protocol === "https:" && DOMAINS.some(d => u.hostname === d || u.hostname.endsWith("." + d)); } catch { return false; }
}
export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const title = typeof body.title === "string" ? body.title.slice(0, 180) : "";
    const sourceUrl = typeof body.source_url === "string" ? body.source_url : "";
    if (!title || !isOfficial(sourceUrl)) return NextResponse.json({ error: "Concurso ou endereço oficial inválido." }, { status: 400 });
    let url = sourceUrl;
    let response: Response | null = null;
    for (let i = 0; i < 4; i++) {
      response = await fetch(url, { redirect: "manual", cache: "no-store", headers: { "User-Agent": "Mozilla/5.0 (compatible; ConferidorDeGabaritos/1.0)" }, signal: AbortSignal.timeout(15000) });
      if ([301,302,303,307,308].includes(response.status)) {
        const location = response.headers.get("location");
        if (!location) break;
        url = new URL(location, url).toString();
        if (!isOfficial(url)) return NextResponse.json({ error: "O edital redireciona para um domínio não autorizado." }, { status: 400 });
        continue;
      }
      break;
    }
    if (!response?.ok) return NextResponse.json({ error: "Não foi possível abrir o documento da banca." }, { status: 422 });
    const bytes = Buffer.from(await response.arrayBuffer());
    if (!bytes.length || bytes.length > 15 * 1024 * 1024 || bytes.subarray(0,5).toString() !== "%PDF-") {
      return NextResponse.json({ error: "O resultado encontrado não é um PDF direto do edital de abertura. Localize o edital completo em PDF na página oficial da banca." }, { status: 422 });
    }
    const prompt = `Analise este PDF como edital de abertura de concurso público. Concurso pesquisado: ${title}.
Extraia exclusivamente informações que estejam expressamente no edital de abertura e seus anexos incorporados:
- lista de cargos e especialidades (uma entrada por combinação cargo/especialidade);
- vagas, se houver;
- disciplinas/conteúdo programático por cargo, se identificável;
- data da prova objetiva, se houver.
Não confunda retificação, convocação, demanda de candidatos por vaga, resultado ou comunicado com edital de abertura. Se o documento não for o edital de abertura, informe document_type como outro e não invente cargos.
Responda SOMENTE JSON:
{"document_type":"edital_abertura|retificacao|demanda|resultado|outro","contest_title":"título oficial ou null","positions":[{"name":"cargo","specialty":"especialidade ou null","vacancies":null,"subjects":["disciplina"]}],"exam_date":"YYYY-MM-DD ou null","confidence":0.0,"notes":"limitações curtas"}
Se não houver informação, use lista vazia ou null. `;
    const result = await generateText({ model: "google/gemini-2.5-flash", messages: [{ role: "user", content: [{ type: "text", text: prompt }, { type: "file", mediaType: "application/pdf", data: bytes }] }], temperature: 0, maxOutputTokens: 5000, abortSignal: AbortSignal.timeout(50000) });
    const parsed = JSON.parse((result.text || "").trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, ""));
    const confidence = Number(parsed.confidence);
    if (parsed.document_type !== "edital_abertura") return NextResponse.json({ ok: false, title, source_url: url, document_type: parsed.document_type || "outro", positions: [], confidence: Number.isFinite(confidence) ? confidence : 0, notes: parsed.notes || "O documento não foi identificado como edital de abertura. Não é possível extrair cargos com segurança." });
    const positions = Array.isArray(parsed.positions) ? parsed.positions.filter((p: any) => typeof p.name === "string" && p.name.trim()).map((p: any) => ({ name: p.name.trim().slice(0,180), specialty: typeof p.specialty === "string" ? p.specialty.slice(0,180) : null, vacancies: Number.isInteger(p.vacancies) && p.vacancies >= 0 ? p.vacancies : null, subjects: Array.isArray(p.subjects) ? p.subjects.filter((s: any) => typeof s === "string").slice(0,50) : [] })) : [];
    return NextResponse.json({ ok: positions.length > 0 && confidence >= 0.75, title: parsed.contest_title || title, source_url: url, document_type: parsed.document_type, positions, exam_date: /^\d{4}-\d{2}-\d{2}$/.test(parsed.exam_date || "") ? parsed.exam_date : null, confidence: Number.isFinite(confidence) ? Math.max(0, Math.min(1, confidence)) : 0, notes: parsed.notes || null, requires_admin_validation: true });
  } catch (error) {
    console.error("Public contest edital analysis failed:", error);
    return NextResponse.json({ error: error instanceof Error ? error.message : "Falha ao analisar o edital." }, { status: 500 });
  }
}
