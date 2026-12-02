import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { candidateId, accessToken, questionId, selectedOption } = body ?? {};
    if (![candidateId, questionId].every((v) => typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v)) ||
        typeof accessToken !== "string" || accessToken.length !== 64 ||
        !(selectedOption === null || (typeof selectedOption === "string" && /^[A-J]$/.test(selectedOption)))) {
      return NextResponse.json({ error: "Dados de resposta inválidos." }, { status: 400 });
    }
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (!url || !key) return NextResponse.json({ error: "Serviço indisponível." }, { status: 503 });
    const supabase = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data, error } = await supabase.rpc("save_candidate_answer", {
      p_candidate_id: candidateId, p_question_id: questionId,
      p_selected_option: selectedOption, p_token: accessToken
    });
    if (error || data !== true) return NextResponse.json({ error: "Não foi possível salvar. Confira seu acesso." }, { status: 403 });
    return NextResponse.json({ saved: true });
  } catch {
    return NextResponse.json({ error: "Não foi possível salvar a resposta." }, { status: 400 });
  }
}

export async function GET(request: NextRequest) {
  const candidateId = request.nextUrl.searchParams.get("candidateId") || "";
  const accessToken = request.headers.get("x-candidate-token") || "";
  if (!/^[0-9a-f-]{36}$/i.test(candidateId) || !/^[0-9a-f]{64}$/i.test(accessToken)) {
    return NextResponse.json({ error: "Acesso inválido." }, { status: 400 });
  }
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return NextResponse.json({ error: "Serviço indisponível." }, { status: 503 });
  const supabase = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await supabase.rpc("get_candidate_answers", {
    p_candidate_id: candidateId, p_token: accessToken
  });
  if (error) return NextResponse.json({ error: "Não foi possível recuperar suas respostas." }, { status: 403 });
  return NextResponse.json({ answers: data || [] });
}
