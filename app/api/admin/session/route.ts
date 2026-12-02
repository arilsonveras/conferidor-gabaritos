import { NextRequest, NextResponse } from "next/server";
import { createAdminToken, adminCookie, isAdminRequest } from "@/lib/admin-auth";
import { timingSafeEqual } from "node:crypto";

export const runtime = "nodejs";

function sameSecret(a: string, b: string) {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

export async function GET() {
  return NextResponse.json({ authenticated: await isAdminRequest() });
}

export async function POST(request: NextRequest) {
  const expected = process.env.ADMIN_PANEL_PASSWORD;
  if (!expected || expected.length < 16) {
    return NextResponse.json({ error: "Painel ainda não configurado. Defina ADMIN_PANEL_PASSWORD (mínimo 16 caracteres) e ADMIN_SESSION_SECRET no ambiente." }, { status: 503 });
  }
  let body: { password?: unknown };
  try { body = await request.json(); } catch { return NextResponse.json({ error: "Requisição inválida." }, { status: 400 }); }
  const supplied = typeof body.password === "string" ? body.password : "";
  if (!sameSecret(supplied, expected)) {
    return NextResponse.json({ error: "Senha administrativa incorreta." }, { status: 401 });
  }
  try {
    const response = NextResponse.json({ authenticated: true });
    response.cookies.set(adminCookie.name, createAdminToken(), {
      httpOnly: true, secure: process.env.NODE_ENV === "production",
      sameSite: "strict", path: "/", maxAge: adminCookie.maxAge
    });
    return response;
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Falha ao iniciar sessão." }, { status: 503 });
  }
}

export async function DELETE() {
  const response = NextResponse.json({ authenticated: false });
  response.cookies.set(adminCookie.name, "", { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "strict", path: "/", maxAge: 0 });
  return response;
}
