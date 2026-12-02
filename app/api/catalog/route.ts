import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

export const dynamic = "force-dynamic";

const OFFICIAL_BOARD_DOMAINS = [
  "conhecimento.fgv.br", "cebraspe.org.br", "concursosfcc.com.br",
  "institutoaocp.org.br", "consulplan.net", "ibfc.org.br", "vunesp.com.br",
  "idecan.org.br", "quadrix.org.br", "fundatec.org.br", "iades.com.br",
  "fumarc.com.br", "legalleconcursos.com.br", "access.org.br"
];

function isOfficialBoardUrl(value: string | null) {
  if (!value) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && OFFICIAL_BOARD_DOMAINS.some(
      domain => url.hostname === domain || url.hostname.endsWith("." + domain)
    );
  } catch {
    return false;
  }
}

export async function GET() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!url || !key) {
    return NextResponse.json(
      { results: [], error: "Catálogo temporariamente indisponível: configuração do banco ausente." },
      { status: 503 }
    );
  }

  const supabase = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false }
  });

  const { data, error } = await supabase
    .from("contests")
    .select(`
      id, title, institution, organizer, notice_number, official_url, exam_date,
      positions (
        id, name, specialty, vacancies,
        exam_types (
          id, code, question_count, alternatives, rules_verified, structure_status,
          answer_key_versions (
            id, version_type, source_url, is_current, verified_by_admin
          )
        )
      )
    `)
    .eq("status", "published")
    .order("title", { ascending: true });

  if (error) {
    console.error("Catalog query failed:", error.message);
    return NextResponse.json(
      { results: [], error: "Não foi possível carregar o catálogo oficial." },
      { status: 503 }
    );
  }

  const results = (data || []).map(contest => ({
    ...contest,
    positions: (contest.positions || []).map(position => ({
      ...position,
      exam_types: (position.exam_types || []).flatMap(exam => {
        const verifiedKeys = (exam.answer_key_versions || []).filter(
          answerKey => answerKey.is_current === true &&
            answerKey.verified_by_admin === true &&
            isOfficialBoardUrl(answerKey.source_url)
        );
        if (exam.structure_status !== "verified" || verifiedKeys.length === 0) return [];
        return [{
          id: exam.id,
          code: exam.code,
          question_count: exam.question_count,
          alternatives: exam.alternatives,
          rules_verified: exam.rules_verified,
          structure_status: exam.structure_status,
          answer_key: verifiedKeys[0]
        }];
      })
    })).filter(position => position.exam_types.length > 0)
  })).filter(contest => contest.positions.length > 0);

  return NextResponse.json({
    results,
    count: results.length,
    message: results.length
      ? null
      : "Ainda não há provas publicadas com caderno validado e gabarito oficial atual confirmado pela banca. Nenhuma opção fictícia será exibida."
  });
}
