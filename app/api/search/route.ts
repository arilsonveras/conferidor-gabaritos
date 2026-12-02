import { NextRequest, NextResponse } from "next/server";

const BOARDS: Record<string, string[]> = {
  FGV: ["conhecimento.fgv.br"],
  CEBRASPE: ["cebraspe.org.br"],
  FCC: ["concursosfcc.com.br"],
  AOCP: ["institutoaocp.org.br"],
  CONSULPLAN: ["consulplan.net"],
  IBFC: ["ibfc.org.br"],
  VUNESP: ["vunesp.com.br"],
  IDECAN: ["idecan.org.br"],
  QUADRIX: ["quadrix.org.br"],
  FUNDATEC: ["fundatec.org.br"],
  IADES: ["iades.com.br"],
  FUMARC: ["fumarc.com.br"],
  LEGALLE: ["legalleconcursos.com.br"],
  ACCESS: ["access.org.br"]
};

function officialBoard(host: string) {
  return Object.entries(BOARDS).find(([, domains]) =>
    domains.some(domain => host === domain || host.endsWith("." + domain))
  );
}

function decodeXml(value: string) {
  return value
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
}

function clean(value: string) {
  return decodeXml(value).replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
}

function isLikelyRelevant(title: string, description: string) {
  const text = (title + " " + description).toLocaleLowerCase("pt-BR");
  const excluded = [
    "relação de candidatos por vaga", "demanda de candidatos", "candidato por vaga",
    "resultado de isenção", "convocação para", "homologação do resultado",
    "resultado final dos aprovados", "gabarito extraoficial", "grupo de whatsapp"
  ];
  if (excluded.some(term => text.includes(term))) return false;
  return /(concurso|processo seletivo|edital|prova|gabarito)/i.test(text);
}

export async function GET(request: NextRequest) {
  const q = (request.nextUrl.searchParams.get("q") || "").trim();
  if (q.length < 3) {
    return NextResponse.json({ results: [], error: "Digite pelo menos três caracteres." }, { status: 400 });
  }
  if (q.length > 160) {
    return NextResponse.json({ results: [], error: "Pesquisa muito longa." }, { status: 400 });
  }

  const domainQuery = Object.values(BOARDS).flat().map(domain => "site:" + domain).join(" OR ");
  const searchQuery = encodeURIComponent(q + " (edital OR prova OR gabarito) (" + domainQuery + ")");
  const url = "https://www.bing.com/search?format=rss&q=" + searchQuery;

  try {
    const response = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (compatible; ConferidorDeGabaritos/1.0)" },
      cache: "no-store",
      signal: AbortSignal.timeout(12000)
    });
    if (!response.ok) throw new Error("Serviço de pesquisa indisponível.");

    const xml = await response.text();
    const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/gi)].map(match => match[1]);
    const results = items.flatMap(item => {
      const title = clean(item.match(/<title>([\s\S]*?)<\/title>/i)?.[1] || "");
      const sourceUrl = clean(item.match(/<link>([\s\S]*?)<\/link>/i)?.[1] || "");
      const description = clean(item.match(/<description>([\s\S]*?)<\/description>/i)?.[1] || "");
      try {
        const parsed = new URL(sourceUrl);
        const board = officialBoard(parsed.hostname);
        if (!board || !title || !sourceUrl || !isLikelyRelevant(title, description)) return [];
        return [{
          title,
          source_url: sourceUrl,
          board: board[0],
          description: description.slice(0, 360),
          status: "Fonte oficial da banca — documento ainda não validado"
        }];
      } catch {
        return [];
      }
    });

    const unique = [...new Map(results.map(result => [result.source_url, result])).values()].slice(0, 12);
    return NextResponse.json({
      results: unique,
      source: "official-exam-board-domains",
      notice: "A presença de uma página oficial não confirma que ela seja o edital completo nem que contenha cargos, provas ou gabaritos."
    });
  } catch (error) {
    return NextResponse.json({
      results: [],
      error: error instanceof Error ? error.message : "Não foi possível concluir a pesquisa."
    }, { status: 503 });
  }
}
