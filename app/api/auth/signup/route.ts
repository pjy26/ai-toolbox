import { NextResponse } from "next/server";
import {
  evaluateBetaSignupGate,
  parseBetaMaxUsers,
  parseInviteCodes,
} from "@/lib/beta-access";
import { createServerAdminClient } from "@/lib/supabase";
import { createRouteHandlerClient } from "@/lib/supabase-server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const LEGACY_PHONE = /^1[3-9]\d{9}$/;

async function readRegisteredUserCount(): Promise<number | null> {
  try {
    const admin = createServerAdminClient();
    const { count, error } = await admin
      .from("profiles")
      .select("id", { count: "exact", head: true });
    if (error || typeof count !== "number") return null;
    return count;
  } catch {
    return null;
  }
}

export async function GET() {
  const inviteRequired = parseInviteCodes(process.env.BETA_INVITE_CODES).length > 0;
  const maxUsers = parseBetaMaxUsers(process.env.BETA_MAX_USERS);
  let closed = false;
  if (maxUsers !== null) {
    const count = await readRegisteredUserCount();
    closed = count !== null && count >= maxUsers;
  }
  return NextResponse.json(
    { inviteRequired, closed },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function POST(req: Request) {
  let body: { email?: unknown; password?: unknown; inviteCode?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid request.", code: "INVALID_INPUT" }, { status: 400 });
  }

  const email = typeof body.email === "string" ? body.email.trim() : "";
  const password = typeof body.password === "string" ? body.password : "";
  const inviteCode = typeof body.inviteCode === "string" ? body.inviteCode : "";

  if (!email || email.length > 254 || LEGACY_PHONE.test(email) || !EMAIL_SHAPE.test(email)) {
    return NextResponse.json({ error: "Invalid email address.", code: "INVALID_EMAIL" }, { status: 400 });
  }
  if (password.length < 6 || password.length > 256) {
    return NextResponse.json({ error: "Password must be at least 6 characters.", code: "INVALID_PASSWORD" }, { status: 400 });
  }

  const maxUsers = parseBetaMaxUsers(process.env.BETA_MAX_USERS);
  const currentUserCount = maxUsers !== null ? await readRegisteredUserCount() : null;
  const gate = evaluateBetaSignupGate({
    suppliedCode: inviteCode,
    currentUserCount,
  });

  if (!gate.allowed) {
    return NextResponse.json(
      { error: gate.code, code: gate.code },
      { status: gate.status, headers: { "Cache-Control": "no-store" } },
    );
  }

  const username = email.split("@")[0];

  if (gate.skipEmailConfirm) {
    const admin = createServerAdminClient();
    const { error } = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { username },
    });
    if (error) {
      const normalized = error.message.toLowerCase();
      const already = normalized.includes("already") || normalized.includes("exists");
      return NextResponse.json(
        { error: error.message, code: already ? "ALREADY_REGISTERED" : "SIGNUP_FAILED" },
        { status: already ? 409 : 400 },
      );
    }
    return NextResponse.json(
      { ok: true, confirmed: true },
      { headers: { "Cache-Control": "no-store" } },
    );
  }

  let redirectOrigin: string;
  try {
    redirectOrigin = new URL(process.env.NEXT_PUBLIC_SITE_URL || req.url).origin;
  } catch {
    redirectOrigin = new URL(req.url).origin;
  }

  const supabase = await createRouteHandlerClient();
  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: {
      emailRedirectTo: `${redirectOrigin}/login`,
      data: { username },
    },
  });

  if (error) {
    return NextResponse.json(
      { error: error.message, code: "SIGNUP_FAILED" },
      { status: error.status || 400, headers: { "Cache-Control": "no-store" } },
    );
  }

  return NextResponse.json(
    { ok: true, confirmed: Boolean(data.session) },
    { headers: { "Cache-Control": "no-store" } },
  );
}
