import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

export const dynamic = "force-dynamic";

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
          id, code, question_count, alternatives, rules_verified, structure_status
        )
      )
    `)
    .eq("status", "published")
    .order("title", { ascending: true });

  if (error) {
    return NextResponse.json(
      { results: [], error: "Não foi possível carregar o catálogo oficial." },
      { status: 503 }
    );
  }

  const results = (data || []).map(contest => ({
    ...contest,
    positions: (contest.positions || []).map(position => ({
      ...position,
      exam_types: (position.exam_types || []).filter(
        exam => exam.structure_status === "verified" || exam.rules_verified === true
      )
    })).filter(position => position.exam_types.length > 0)
  })).filter(contest => contest.positions.length > 0);

  return NextResponse.json({
    results,
    count: results.length,
    message: results.length
      ? null
      : "Ainda não há provas publicadas com cargos e tipos de prova validados. Nenhuma opção fictícia será exibida."
  });
}
