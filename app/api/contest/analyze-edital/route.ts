import { NextRequest, NextResponse } from "next/server";
import { generateGeminiText } from "@/lib/gemini";

export const runtime = "nodejs";
export const maxDuration = 60;

const DOMAINS = ["conhecimento.fgv.br","netstorage.fgv.br","cebraspe.org.br","concursosfcc.com.br","institutoaocp.org.br","consulplan.net","ibfc.org.br","vunesp.com.br","idecan.org.br","quadrix.org.br","fundatec.org.br","iades.com.br","fumarc.com.br","legalleconcursos.com.br","access.org.br"];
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
    const links = [...html.matchAll(/<a\b[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi)].flatMap(m => {
      try {
        const linkUrl = new URL(m[1].replace(/&amp;/g,"&"), current).toString();
        const label = m[2].replace(/<[^>]+>/g," ").replace(/&nbsp;/g," ").replace(/&amp;/g,"&").replace(/\s+/g," ").trim();
        return isOfficial(linkUrl) && (/\.pdf(?:$|[?#])/i.test(linkUrl) || /edital|abertura|anexo|vers[aã]o acess[ií]vel/i.test(label))
          ? [{url:linkUrl,label}] : [];
      } catch { return []; }
    });
    const uniqueLinks = [...new Map(links.map(link => [link.url,link])).values()];
    uniqueLinks.sort((a,b) => {
      const rank = (label:string) => /gabarito|caderno|prova|demanda|resultado|retifica[cç][aã]o|convoca[cç][aã]o/i.test(label) ? -10
        : /edital.{0,30}(abertura|concurso)|abertura|edital/i.test(label) ? 10 : 0;
      return rank(b.label)-rank(a.label);
    });
    return { url: current, pdfLinks: uniqueLinks.slice(0,20) };
  }
  throw new Error("Muitos redirecionamentos.");
}
function parseJson(value: string) {
  const cleaned = value.trim().replace(/^\u0060\u0060\u0060(?:json)?\s*/i, "").replace(/\s*\u0060\u0060\u0060$/, "");
  return JSON.parse(cleaned);
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const title = typeof body.title === "string" ? body.title.slice(0,180) : "";
    const supplied = Array.isArray(body.source_urls) ? body.source_urls : [body.source_url];
    const candidates: string[] = Array.from(new Set<string>(supplied.filter((u: unknown): u is string => typeof u === "string" && isOfficial(u))))
      .sort((a, b) => {
        const rank = (value: string) => {
          const path = new URL(value).pathname.toLocaleLowerCase("pt-BR");
          if (/gabarito|caderno|prova|demanda|resultado|retifica|convoca|classifica/.test(path)) return -10;
          if (/edital.?de.?abertura|edital.?0?01|edital.?inicial/.test(path)) return 20;
          if (/edital/.test(path)) return 10;
          if (path.includes("/concursos/")) return 5;
          return 0;
        };
        return rank(b) - rank(a);
      }).slice(0,8);
    if (!title || !candidates.length) return NextResponse.json({ error: "Concurso ou fontes oficiais inválidas." }, { status: 400 });

    const pdfs: Array<{url:string;bytes:Buffer}> = [];
    const errors: string[] = [];
    for (const candidate of candidates) {
      if (pdfs.length >= 8) break;
      try {
        const found = await fetchOfficial(candidate);
        if (found.bytes instanceof Buffer) pdfs.push({ url: found.url, bytes: found.bytes });
        else for (const link of found.pdfLinks || []) {
          if (pdfs.length >= 8) break;
          try { const pdf = await fetchOfficial(link.url); if (pdf.bytes instanceof Buffer) pdfs.push({ url: pdf.url, bytes: pdf.bytes }); } catch {}
        }
      } catch (e) { errors.push(e instanceof Error ? e.message : "Falha ao abrir fonte."); }
    }
    if (!pdfs.length) return NextResponse.json({ error: "Não encontrei um PDF direto do edital nos links fornecidos pela banca. A pesquisa encontrou páginas ou documentos que não são o edital completo. Tente novamente quando o edital de abertura estiver disponível.", details: errors.slice(0,3) }, { status: 422 });

    const rejected: string[] = [];
    for (const pdf of pdfs) {
      // Fase 1: classificar o documento sem extrair cargos ou disciplinas.
      const classificationPrompt = `Você é um classificador documental rigoroso para concursos públicos.
Analise o PDF inteiro e classifique o TIPO REAL do documento. NÃO extraia cargos, especialidades, vagas ou disciplinas nesta etapa.
Concurso pesquisado: ${title}.

Um documento só pode ser classificado como "edital_abertura" se houver evidência textual explícita de que é o instrumento convocatório inicial do concurso (por exemplo, título/capa "EDITAL DE ABERTURA" ou "EDITAL DE CONCURSO PÚBLICO", identificação do órgão e regras gerais de abertura/inscrição). A presença isolada de cargo, conteúdo programático, número de edital ou logotipo NÃO basta.
Classifique como "caderno_prova" se contiver questões numeradas, alternativas de resposta, instruções ao candidato durante a prova, folha de respostas ou questões discursivas.
Classifique como "gabarito" se apresentar respostas/alternativas corretas. Retificação, convocação, demanda, resultado, comunicado e anexos isolados devem ser classificados separadamente ou como "outro".
Se houver dúvida, use "indeterminado", nunca "edital_abertura".
Responda SOMENTE JSON:
{"document_type":"edital_abertura|retificacao|demanda|resultado|caderno_prova|gabarito|anexo_isolado|outro|indeterminado","has_explicit_opening_notice_title":false,"has_opening_rules":false,"evidence":["trechos literais curtos que comprovem a classificação"],"confidence":0.0,"notes":"justificativa curta"} `;

      const classificationText = await generateGeminiText({ prompt: classificationPrompt, pdf: pdf.bytes, maxOutputTokens: 1800 });
      const classification = parseJson(classificationText);
      const evidence = Array.isArray(classification.evidence) ? classification.evidence.filter((v: unknown) => typeof v === "string" && v.trim()).slice(0,5) : [];
      const isOpeningNotice =
        classification.document_type === "edital_abertura" &&
        classification.has_explicit_opening_notice_title === true &&
        classification.has_opening_rules === true &&
        Number(classification.confidence) >= 0.90 &&
        evidence.length >= 1;

      if (!isOpeningNotice) {
        rejected.push(classification.notes || `Documento classificado como ${classification.document_type || "indeterminado"}; não é possível confirmar edital de abertura.`);
        continue;
      }

      // Fase 2: somente após classificação positiva, extrair dados do edital.
      const extractionPrompt = `O documento foi previamente classificado como edital de abertura com evidências explícitas.
Concurso pesquisado: ${title}.
Extraia exclusivamente informações expressas no edital de abertura e nos anexos que integrem o próprio edital: cargos e especialidades (uma entrada por combinação), vagas, disciplinas/conteúdo programático por cargo e data da prova objetiva.
NÃO use informações de caderno de prova, cabeçalho de prova, gabarito ou conhecimento externo. Não deduza cargos nem disciplinas. Se o conteúdo programático ou os cargos não estiverem no documento/anexos fornecidos, retorne listas vazias.
Antes de retornar, confirme que os trechos citados pertencem ao edital de abertura e não a um documento posterior.
Responda SOMENTE JSON:
{"document_type":"edital_abertura","contest_title":"título oficial ou null","positions":[{"name":"cargo exatamente como publicado","specialty":"especialidade ou null","vacancies":null,"subjects":["disciplina exatamente identificada"]}],"exam_date":"YYYY-MM-DD ou null","confidence":0.0,"evidence":["trechos literais curtos que sustentam cargos e conteúdo programático"],"notes":"limitações curtas"} `;

      const result = await generateGeminiText({ prompt: extractionPrompt, pdf: pdf.bytes, maxOutputTokens: 5000 });
      const parsed = parseJson(result);
      const confidence = Number(parsed.confidence);
      const extractionEvidence = Array.isArray(parsed.evidence) ? parsed.evidence.filter((v: unknown) => typeof v === "string" && v.trim()).slice(0,10) : [];
      if (parsed.document_type !== "edital_abertura" || !Number.isFinite(confidence) || confidence < 0.90 || extractionEvidence.length === 0) {
        rejected.push("A extração não apresentou evidências suficientes do edital de abertura.");
        continue;
      }
      const positions = Array.isArray(parsed.positions) ? parsed.positions.filter((p: any) => typeof p.name === "string" && p.name.trim()).map((p: any) => ({
        name: p.name.trim().slice(0,180),
        specialty: typeof p.specialty === "string" ? p.specialty.slice(0,180) : null,
        vacancies: Number.isInteger(p.vacancies) && p.vacancies >= 0 ? p.vacancies : null,
        subjects: Array.isArray(p.subjects) ? p.subjects.filter((s: any) => typeof s === "string" && s.trim()).slice(0,50) : []
      })) : [];
      if (!positions.length) {
        rejected.push("O edital foi identificado, mas não foi possível confirmar cargos e conteúdo programático.");
        continue;
      }
      return NextResponse.json({
        ok: true,
        title: parsed.contest_title || title,
        source_url: pdf.url,
        document_type: "edital_abertura",
        positions,
        exam_date: /^\d{4}-\d{2}-\d{2}$/.test(parsed.exam_date || "") ? parsed.exam_date : null,
        confidence: Math.min(1, confidence),
        evidence: extractionEvidence,
        notes: parsed.notes || null,
        requires_admin_validation: true
      });
    }
    return NextResponse.json({
      ok: false,
      title,
      positions: [],
      confidence: 0,
      document_type: "nao_confirmado",
      notes: "Nenhum edital de abertura foi confirmado entre os documentos analisados. Cadernos de prova, gabaritos, retificações e outros documentos não serão usados para cadastrar cargos ou disciplinas. " + rejected.slice(0,3).join(" ")
    });
  } catch (error) {
    console.error("Public contest edital analysis failed:", error);
    return NextResponse.json({ error: error instanceof Error ? error.message : "Falha ao analisar o edital." }, { status: 500 });
  }
}
