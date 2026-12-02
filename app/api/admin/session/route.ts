import { NextRequest, NextResponse } from "next/server";
import { createAdminToken, adminCookie, isAdminRequest } from "@/lib/admin-auth";
import { scryptSync, timingSafeEqual } from "node:crypto";

export const runtime = "nodejs";

function decodeBase64Url(value: string) {
  return Buffer.from(value.replace(/-/g, "+").replace(/_/g, "/"), "base64");
}

function verifyPassword(supplied: string, encoded: string) {
  const parts = encoded.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const N = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  if (N !== 16384 || r !== 8 || p !== 1) return false;

  const salt = decodeBase64Url(parts[4]);
  const expected = decodeBase64Url(parts[5]);
  if (salt.length !== 16 || expected.length !== 64) return false;

  const actual = scryptSync(supplied, salt, 64, { N, r, p, maxmem: 64 * 1024 * 1024 });
  return timingSafeEqual(actual, expected);
}

export async function GET() {
  return NextResponse.json({ authenticated: await isAdminRequest() });
}

export async function POST(request: NextRequest) {
  const encoded = process.env.ADMIN_PANEL_PASSWORD_HASH;
  if (!encoded || !process.env.ADMIN_SESSION_SECRET || process.env.ADMIN_SESSION_SECRET.length < 32) {
    return NextResponse.json({ error: "Painel ainda não configurado. Defina ADMIN_PANEL_PASSWORD_HASH e ADMIN_SESSION_SECRET no ambiente." }, { status: 503 });
  }
  let body: { password?: unknown };
  try { body = await request.json(); } catch { return NextResponse.json({ error: "Requisição inválida." }, { status: 400 }); }
  const supplied = typeof body.password === "string" ? body.password : "";
  let valid = false;
  try { valid = verifyPassword(supplied, encoded); } catch { valid = false; }
  if (!valid) {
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
