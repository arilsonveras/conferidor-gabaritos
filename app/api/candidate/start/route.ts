import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { randomBytes } from "node:crypto";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { contestId, positionId, examTypeId, fullName, email, displayName, consent } = body ?? {};
    if (![contestId, positionId, examTypeId].every((v) => typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v))) {
      return NextResponse.json({ error: "Seleção de prova inválida." }, { status: 400 });
    }
    if (typeof fullName !== "string" || fullName.trim().length < 3 || fullName.length > 160) {
      return NextResponse.json({ error: "Informe seu nome completo." }, { status: 400 });
    }
    if (typeof email !== "string" || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      return NextResponse.json({ error: "Informe um e-mail válido." }, { status: 400 });
    }
    if (consent !== true) return NextResponse.json({ error: "É necessário consentir com o uso dos dados para registrar a conferência." }, { status: 400 });

    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (!url || !key) return NextResponse.json({ error: "Serviço indisponível." }, { status: 503 });
    const supabase = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
    const token = randomBytes(32).toString("hex");
    const { data, error } = await supabase.rpc("create_candidate_submission", {
      p_contest_id: contestId, p_position_id: positionId, p_exam_type_id: examTypeId,
      p_full_name: fullName.trim(), p_email: email.trim().toLowerCase(),
      p_display_name: typeof displayName === "string" ? displayName.trim().slice(0, 60) : null,
      p_consent: true, p_token: token
    });
    if (error || !data) {
      console.error("Candidate registration failed:", error?.message);
      return NextResponse.json({ error: "Não foi possível iniciar a conferência. Verifique se a prova continua disponível." }, { status: 400 });
    }
    return NextResponse.json({ candidateId: data, accessToken: token });
  } catch {
    return NextResponse.json({ error: "Não foi possível processar o cadastro." }, { status: 400 });
  }
}
