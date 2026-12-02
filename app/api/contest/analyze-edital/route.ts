import { NextRequest, NextResponse } from "next/server";
import { generateText } from "ai";

export const runtime = "nodejs";
export const maxDuration = 60;

const DOMAINS = ["conhecimento.fgv.br","cebraspe.org.br","concursosfcc.com.br","institutoaocp.org.br","consulplan.net","ibfc.org.br","vunesp.com.br","idecan.org.br","quadrix.org.br","fundatec.org.br","iades.com.br","fumarc.com.br","legalleconcursos.com.br","access.org.br"];
function isOfficial(value: string) {
  try { const u = new URL(value); return u.protocol === "https:" && DOMAINS.some(d => u.hostname === d || u.hostname.endsWith("." + d)); } catch { return false; }
}
async function fetchOfficial(url: string) {
  let current = url;
  for (let i = 0; i < 4; i++) {
    if (!isOfficial(current)) throw new Error("Link fora dos domínios oficiais permitidos.");
    const response = await fetch(current, { redirect: "manual", cache: "no-store", headers: { "User-Agent": "Mozilla/5.0 (compatible; ConferidorDeGabaritos/1.0)" }, signal: AbortSignal.timeout(12000) });
    if ([301,302,303,307,308].includes(response.status)) {
      const location = response.headers.get("location");
      if (!location) throw new Error("Redirecionamento sem destino.");
      current = new URL(location, current).toString();
      continue;
    }
    if (!response.ok) throw new Error("Documento indisponível na banca.");
    const bytes = Buffer.from(await response.arrayBuffer());
    if (!bytes.length || bytes.length > 15 * 1024 * 1024) throw new Error("Documento vazio ou maior que 15 MB.");
    if (bytes.subarray(0,5).toString() === "%PDF-") return { url: current, bytes };
    const html = bytes.toString("utf8");
    const links = [...html.matchAll(/href\s*=\s*["']([^"']+\.pdf(?:\?[^"']*)?)["']/gi)].map(m => { try { return new URL(m[1].replace(/&amp;/g,"&"), current).toString(); } catch { return ""; } }).filter(link => link && isOfficial(link));
    return { url: current, pdfLinks: [...new Set(links)].slice(0,8) };
  }
  throw new Error("Muitos redirecionamentos.");
}
export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const title = typeof body.title === "string" ? body.title.slice(0,180) : "";
    const supplied = Array.isArray(body.source_urls) ? body.source_urls : [body.source_url];
    const candidates: string[] = Array.from(new Set<string>(supplied.filter((u: unknown): u is string => typeof u === "string" && isOfficial(u)))).slice(0,8);
    if (!title || !candidates.length) return NextResponse.json({ error: "Concurso ou fontes oficiais inválidas." }, { status: 400 });
    const pdfs: Array<{url:string;bytes:Buffer}> = [];
    const errors: string[] = [];
    for (const candidate of candidates) {
      if (pdfs.length >= 3) break;
      try {
        const found = await fetchOfficial(candidate);
        if (found.bytes instanceof Buffer) pdfs.push({ url: found.url, bytes: found.bytes });
        else for (const link of found.pdfLinks || []) {
          if (pdfs.length >= 3) break;
          try { const pdf = await fetchOfficial(link); if (pdf.bytes instanceof Buffer) pdfs.push({ url: pdf.url, bytes: pdf.bytes }); } catch {}
        }
      } catch (e) { errors.push(e instanceof Error ? e.message : "Falha ao abrir fonte."); }
    }
    if (!pdfs.length) return NextResponse.json({ error: "Não encontrei um PDF direto do edital nos links fornecidos pela banca. A pesquisa encontrou páginas ou documentos que não são o edital completo. Tente novamente quando o edital de abertura estiver disponível.", details: errors.slice(0,3) }, { status: 422 });
    let lastNotes = "Os PDFs encontrados não foram identificados como edital de abertura.";
    for (const pdf of pdfs) {
      const prompt = `Analise este PDF como edital de abertura de concurso público. Concurso pesquisado: ${title}.
Extraia exclusivamente informações expressas no edital de abertura e anexos incorporados: cargos e especialidades (uma entrada por combinação), vagas, disciplinas/conteúdo programático por cargo e data da prova objetiva.
Não confunda retificação, convocação, demanda de candidatos por vaga, resultado, comunicado ou gabarito com edital de abertura.
Responda SOMENTE JSON:
{"document_type":"edital_abertura|retificacao|demanda|resultado|outro","contest_title":"título oficial ou null","positions":[{"name":"cargo","specialty":"especialidade ou null","vacancies":null,"subjects":["disciplina"]}],"exam_date":"YYYY-MM-DD ou null","confidence":0.0,"notes":"limitações curtas"}
Use lista vazia ou null quando não houver informação. `;
      const result = await generateText({ model: "google/gemini-2.5-flash", messages: [{ role: "user", content: [{ type: "text", text: prompt }, { type: "file", mediaType: "application/pdf", data: pdf.bytes }] }], temperature: 0, maxOutputTokens: 5000, abortSignal: AbortSignal.timeout(45000) });
      const parsed = JSON.parse((result.text || "").trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, ""));
      const confidence = Number(parsed.confidence);
      if (parsed.document_type !== "edital_abertura") { lastNotes = parsed.notes || "Este documento não é o edital de abertura."; continue; }
      const positions = Array.isArray(parsed.positions) ? parsed.positions.filter((p: any) => typeof p.name === "string" && p.name.trim()).map((p: any) => ({ name: p.name.trim().slice(0,180), specialty: typeof p.specialty === "string" ? p.specialty.slice(0,180) : null, vacancies: Number.isInteger(p.vacancies) && p.vacancies >= 0 ? p.vacancies : null, subjects: Array.isArray(p.subjects) ? p.subjects.filter((s: any) => typeof s === "string").slice(0,50) : [] })) : [];
      return NextResponse.json({ ok: positions.length > 0 && confidence >= 0.75, title: parsed.contest_title || title, source_url: pdf.url, document_type: parsed.document_type, positions, exam_date: /^\d{4}-\d{2}-\d{2}$/.test(parsed.exam_date || "") ? parsed.exam_date : null, confidence: Number.isFinite(confidence) ? Math.max(0, Math.min(1, confidence)) : 0, notes: parsed.notes || null, requires_admin_validation: true });
    }
    return NextResponse.json({ ok:false, title, positions:[], confidence:0, notes:lastNotes+" Nenhum cargo foi inventado." });
  } catch (error) {
    console.error("Public contest edital analysis failed:", error);
    return NextResponse.json({ error: error instanceof Error ? error.message : "Falha ao analisar o edital." }, { status: 500 });
  }
}
