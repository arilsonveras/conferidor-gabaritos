import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const examTypeId = request.nextUrl.searchParams.get("examTypeId") || "";
  if (!/^[0-9a-f-]{36}$/i.test(examTypeId)) return NextResponse.json({ error: "Prova inválida." }, { status: 400 });
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return NextResponse.json({ error: "Serviço indisponível." }, { status: 503 });
  const supabase = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: exam, error: examError } = await supabase.from("exam_types")
    .select("id, question_count, structure_status").eq("id", examTypeId).maybeSingle();
  if (examError || !exam || exam.structure_status !== "verified") {
    return NextResponse.json({ error: "Caderno não validado ou indisponível." }, { status: 409 });
  }
  const { data, error } = await supabase.from("questions")
    .select("id, question_number, discipline, module, annulled")
    .eq("exam_type_id", examTypeId).order("question_number", { ascending: true });
  if (error) return NextResponse.json({ error: "Não foi possível carregar as questões." }, { status: 503 });
  if ((data || []).length !== exam.question_count) {
    return NextResponse.json({ error: "A quantidade de questões cadastradas não corresponde ao caderno validado. A conferência foi bloqueada para evitar resultado incorreto." }, { status: 409 });
  }
  return NextResponse.json({ questions: data || [] });
}
