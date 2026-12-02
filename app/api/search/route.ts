import { NextRequest, NextResponse } from "next/server";

const BOARDS: Record<string, string[]> = {
  FGV: ["conhecimento.fgv.br"], CEBRASPE: ["cebraspe.org.br"], FCC: ["concursosfcc.com.br"],
  AOCP: ["institutoaocp.org.br"], CONSULPLAN: ["consulplan.net"], IBFC: ["ibfc.org.br"],
  VUNESP: ["vunesp.com.br"], IDECAN: ["idecan.org.br"], QUADRIX: ["quadrix.org.br"],
  FUNDATEC: ["fundatec.org.br"], IADES: ["iades.com.br"], FUMARC: ["fumarc.com.br"],
  LEGALLE: ["legalleconcursos.com.br"], ACCESS: ["access.org.br"]
};
function officialBoard(host: string) {
  return Object.entries(BOARDS).find(([, domains]) => domains.some(domain => host === domain || host.endsWith("." + domain)));
}
function decodeXml(value: string) {
  return value.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
}
function clean(value: string) { return decodeXml(value).replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim(); }
function documentKind(title: string, description: string) {
  const s = (title + " " + description).toLocaleLowerCase("pt-BR");
  if (/retifica[cç][aã]o|edital complementar|altera[cç][aã]o do edital/.test(s)) return "Retificação";
  if (/rela[cç][aã]o de candidatos por vaga|demanda de candidatos|candidato por vaga/.test(s)) return "Demanda de candidatos";
  if (/gabarito|resposta.*(preliminar|definitiv)|padr[aã]o de resposta/.test(s)) return "Gabarito";
  if (/prova|caderno|quest[oõ]es|tipo\s*[0-9]/.test(s)) return "Caderno de prova";
  if (/edital|abertura|anexo|conte[uú]do program[aá]tico/.test(s)) return "Edital";
  return "Documento oficial";
}
function isLikelyRelevant(title: string, description: string) {
  const s = (title + " " + description).toLocaleLowerCase("pt-BR");
  if (/rela[cç][aã]o de candidatos por vaga|demanda de candidatos|candidato por vaga|resultado de isen[cç][aã]o|convoca[cç][aã]o para|homologa[cç][aã]o do resultado|resultado final dos aprovados|gabarito extraoficial|grupo de whatsapp/.test(s)) return false;
  return /(concurso|processo seletivo|edital|prova|gabarito)/i.test(s);
}
function contestKey(title: string, board: string) {
  let identity = title.toLocaleLowerCase("pt-BR").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/\.(pdf|docx?)\b/g, " ")
    .replace(/\b(edital de abertura|edital|retificacao|gabarito preliminar|gabarito definitivo|gabarito|caderno de prova|caderno|prova objetiva|prova|anexo|resultado)\b/g, " ")
    .replace(/\b(publicacao|atualizado|disponivel|download)\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim();
  if (identity.split(" ").length < 2) identity = title.toLocaleLowerCase("pt-BR").replace(/[^a-z0-9]+/g, " ").trim();
  return board + ":" + identity;
}
export async function GET(request: NextRequest) {
  const q = (request.nextUrl.searchParams.get("q") || "").trim();
  if (q.length < 3) return NextResponse.json({ results: [], error: "Digite pelo menos três caracteres." }, { status: 400 });
  if (q.length > 160) return NextResponse.json({ results: [], error: "Pesquisa muito longa." }, { status: 400 });
  const domainQuery = Object.values(BOARDS).flat().map(domain => "site:" + domain).join(" OR ");
  const url = "https://www.bing.com/search?format=rss&q=" + encodeURIComponent(q + " (edital OR prova OR gabarito) (" + domainQuery + ")");
  try {
    const response = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0 (compatible; ConferidorDeGabaritos/1.0)" }, cache: "no-store", signal: AbortSignal.timeout(12000) });
    if (!response.ok) throw new Error("Serviço de pesquisa indisponível.");
    const xml = await response.text();
    const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/gi)].map(match => match[1]);
    const documents = items.flatMap(item => {
      const title = clean(item.match(/<title>([\s\S]*?)<\/title>/i)?.[1] || "");
      const source_url = clean(item.match(/<link>([\s\S]*?)<\/link>/i)?.[1] || "");
      const description = clean(item.match(/<description>([\s\S]*?)<\/description>/i)?.[1] || "");
      try {
        const board = officialBoard(new URL(source_url).hostname);
        if (!board || !title || !source_url || !isLikelyRelevant(title, description)) return [];
        const kind = documentKind(title, description);
        return [{ title, source_url, board: board[0], description: description.slice(0, 320), kind, contest_key: contestKey(title, board[0]), eligible_as_opening_notice: kind === "Edital" }];
      } catch { return []; }
    });
    const uniqueDocuments = [...new Map(documents.map(doc => [doc.source_url, doc])).values()];
    const grouped = new Map<string, { contest_key: string; title: string; board: string; source_url: string; description: string; status: string; documents: typeof uniqueDocuments }>();
    for (const doc of uniqueDocuments) {
      const existing = grouped.get(doc.contest_key);
      if (existing) {
        existing.documents.push(doc);
        if (doc.eligible_as_opening_notice && existing.documents.every(d => !d.eligible_as_opening_notice || d.source_url === doc.source_url)) {
          existing.title = doc.title; existing.source_url = doc.source_url; existing.description = doc.description;
        }
      } else grouped.set(doc.contest_key, { contest_key: doc.contest_key, title: doc.title, board: doc.board, source_url: doc.source_url, description: doc.description, status: "Aguardando análise do edital oficial", documents: [doc] });
    }
    const results = [...grouped.values()].map(group => ({ ...group, documents: group.documents.sort((a,b) => Number(b.eligible_as_opening_notice) - Number(a.eligible_as_opening_notice)) })).slice(0, 12);
    return NextResponse.json({ results, source: "official-exam-board-domains", unique_by: "normalized_contest_identity", notice: "Resultados agrupados por identidade provável. A busca não confirma edital de abertura completo. Retificações, listas de demanda e documentos isolados não validam cargos, vagas ou provas." });
  } catch (error) {
    return NextResponse.json({ results: [], error: error instanceof Error ? error.message : "Não foi possível concluir a pesquisa." }, { status: 503 });
  }
}
