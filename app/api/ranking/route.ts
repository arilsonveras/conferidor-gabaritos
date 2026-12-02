import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const examTypeId = request.nextUrl.searchParams.get("examTypeId");
  if (!examTypeId || !/^[0-9a-f-]{36}$/i.test(examTypeId)) {
    return NextResponse.json({ error: "Caderno inválido." }, { status: 400 });
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) {
    return NextResponse.json({ error: "Ranking temporariamente indisponível." }, { status: 503 });
  }

  const supabase = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false }
  });
  const { data, error } = await supabase.rpc("get_public_exam_ranking", {
    p_exam_type_id: examTypeId
  });

  if (error) {
    console.error("Public ranking query failed:", error.message);
    return NextResponse.json({ error: "Não foi possível carregar o ranking." }, { status: 503 });
  }

  return NextResponse.json({
    results: (data || []).map((row: {
      rank_position: number; display_name: string; score: number;
      correct_count: number; wrong_count: number; blank_count: number; total_questions: number;
    }) => ({
      position: row.rank_position,
      displayName: row.display_name,
      score: row.score,
      correct: row.correct_count,
      wrong: row.wrong_count,
      blank: row.blank_count,
      total: row.total_questions
    })),
    count: data?.length || 0,
    privacy: "Somente participantes que escolheram um nome público aparecem neste ranking."
  });
}
