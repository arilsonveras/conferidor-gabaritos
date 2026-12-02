import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

export async function POST(request: NextRequest) {
  try {
    const { candidateId, accessToken } = await request.json();
    if (typeof candidateId !== "string" || !/^[0-9a-f-]{36}$/i.test(candidateId) ||
        typeof accessToken !== "string" || !/^[0-9a-f]{64}$/i.test(accessToken)) {
      return NextResponse.json({ error: "Acesso inválido." }, { status: 400 });
    }
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (!url || !key) return NextResponse.json({ error: "Serviço indisponível." }, { status: 503 });
    const supabase = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data, error } = await supabase.rpc("get_candidate_result_v3", {
      p_candidate_id: candidateId, p_token: accessToken
    });
    if (error) return NextResponse.json({ error: "Não foi possível calcular o resultado. Confira seu acesso e o gabarito." }, { status: 403 });
    if (!data || data.length === 0) return NextResponse.json({ error: "O gabarito correspondente ainda não está disponível." }, { status: 409 });
    const row = data[0];
    return NextResponse.json({
      score: row.score, correct: row.correct_count, wrong: row.wrong_count,
      blank: row.blank_count, total: row.total_questions,
      rulesVerified: row.rules_verified,
      approval: row.rules_verified ? row.is_approved : null,
      eliminationReasons: row.rules_verified ? row.elimination_reasons : [],
      disciplineBreakdown: row.discipline_breakdown,
      moduleBreakdown: row.module_breakdown
    });
  } catch {
    return NextResponse.json({ error: "Não foi possível calcular o resultado." }, { status: 400 });
  }
}
