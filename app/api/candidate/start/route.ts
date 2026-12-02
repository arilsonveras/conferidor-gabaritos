import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { randomBytes } from "node:crypto";

export const runtime = "nodejs";

const OFFICIAL_DOMAINS = [
  "conhecimento.fgv.br", "cebraspe.org.br", "concursosfcc.com.br", "institutoaocp.org.br",
  "consulplan.net", "ibfc.org.br", "vunesp.com.br", "idecan.org.br", "quadrix.org.br",
  "fundatec.org.br", "iades.com.br", "fumarc.com.br", "legalleconcursos.com.br", "access.org.br"
];

function officialUrl(value: string | null) {
  if (!value) return false;
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:" && OFFICIAL_DOMAINS.some(domain =>
      parsed.hostname === domain || parsed.hostname.endsWith("." + domain)
    );
  } catch { return false; }
}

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

    const { data: exam, error: examError } = await supabase.from("exam_types")
      .select("id, position_id, structure_status").eq("id", examTypeId).maybeSingle();
    if (examError || !exam || exam.structure_status !== "verified" || exam.position_id !== positionId) {
      return NextResponse.json({ error: "Este caderno não está validado para preenchimento." }, { status: 409 });
    }
    const { data: position } = await supabase.from("positions").select("id, contest_id")
      .eq("id", positionId).maybeSingle();
    if (!position || position.contest_id !== contestId) return NextResponse.json({ error: "Cargo não corresponde ao concurso selecionado." }, { status: 400 });
    const { data: contest } = await supabase.from("contests").select("id, status")
      .eq("id", contestId).maybeSingle();
    if (!contest || contest.status !== "published") return NextResponse.json({ error: "Concurso indisponível." }, { status: 409 });
    const { data: keys, error: keyError } = await supabase.from("answer_key_versions")
      .select("id, source_url").eq("exam_type_id", examTypeId)
      .eq("is_current", true).eq("verified_by_admin", true).limit(5);
    if (keyError || !keys?.some(item => officialUrl(item.source_url))) {
      return NextResponse.json({ error: "O gabarito oficial deste caderno ainda não foi confirmado." }, { status: 409 });
    }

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
