import { NextResponse } from "next/server";
import { createRouteHandlerClient } from "@/lib/supabase-server";
import { getAuthUser, getMembershipStatus } from "@/lib/auth";
import { canAccessConsoleFeature, MEMBERSHIP_REQUIRED_CODE } from "@/lib/access";
import { LETTER_LIST_SELECT, LETTER_RICH_LIST_SELECT } from "@/lib/letter";
import { getActiveCompanionId } from "@/lib/companions";
import { withGenerationGuard } from "@/lib/generation-guard";
import { contentSafetyMessage, scanWaffoContent } from "@/lib/content-safety";
import { createCustomSealedLetterForCompanion } from "@/lib/letter-generation";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_ACTIVE_SEALED_CUSTOM_LETTERS = 12;

function isMissingColumnError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  return error.code === "42703" || error.code === "PGRST204" || /column .* does not exist/i.test(error.message || "");
}

export async function GET(req: Request) {
  const user = await getAuthUser();
  if (!user) return NextResponse.json({ error: "请先登录" }, { status: 401 });
  const membership = await getMembershipStatus(user.id);
  if (!canAccessConsoleFeature(membership.tier, "letters")) {
    return NextResponse.json({ error: "Plus membership required", code: MEMBERSHIP_REQUIRED_CODE }, { status: 403 });
  }

  const supabase = await createRouteHandlerClient();
  const url = new URL(req.url);
  const requestedId = url.searchParams.get("companion_id");
  const activeCompanionId =
    requestedId && UUID_RE.test(requestedId)
      ? requestedId
      : await getActiveCompanionId(supabase, user.id);

  if (!activeCompanionId) {
    return NextResponse.json({ letters: [], unavailable: false }, { headers: { "Cache-Control": "private, no-store" } });
  }

  let { data: letters, error } = await supabase
    .from("letters")
    .select(LETTER_RICH_LIST_SELECT)
    .eq("user_id", user.id)
    .eq("companion_id", activeCompanionId)
    .eq("status", "published")
    .order("created_at", { ascending: false })
    .limit(100);

  if (isMissingColumnError(error)) {
    const fallback = await supabase
      .from("letters")
      .select(LETTER_LIST_SELECT)
      .eq("user_id", user.id)
      .eq("companion_id", activeCompanionId)
      .eq("status", "published")
      .order("created_at", { ascending: false })
      .limit(100);
    letters = fallback.data as any;
    error = fallback.error;
  }

  if (error) {
    console.warn("[letters] storage unavailable", error.message);
    return NextResponse.json({ letters: [], unavailable: true }, { headers: { "Cache-Control": "private, no-store" } });
  }
  return NextResponse.json({ letters: letters || [], unavailable: false }, { headers: { "Cache-Control": "private, no-store" } });
}

export async function POST(req: Request) {
  const user = await getAuthUser();
  if (!user) return NextResponse.json({ error: "请先登录" }, { status: 401 });
  const membership = await getMembershipStatus(user.id);
  if (!canAccessConsoleFeature(membership.tier, "letters")) {
    return NextResponse.json({ error: "Plus membership required", code: MEMBERSHIP_REQUIRED_CODE }, { status: 403 });
  }

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "请求格式不正确" }, { status: 400 });
  }

  const kind = body.kind === "open_when" || body.kind === "time_capsule" ? body.kind : null;
  if (!kind) {
    return NextResponse.json({ error: "请选择条件拆封信或时间胶囊" }, { status: 400 });
  }

  const locale = typeof body.locale === "string" && body.locale.toLowerCase().startsWith("en") ? "en" : "zh";
  const openWhenLabel = typeof body.open_when_label === "string" ? body.open_when_label.trim() : "";
  const capsuleNote = typeof body.capsule_note === "string" ? body.capsule_note.trim() : "";
  const unlockAtRaw = typeof body.unlock_at === "string" ? body.unlock_at.trim() : "";

  let unlockAtIso: string | null = null;
  if (kind === "open_when") {
    if (openWhenLabel.length < 2 || openWhenLabel.length > 120) {
      return NextResponse.json(
        { error: locale === "zh" ? "请填写 2–120 字的拆封时刻描述。" : "Please describe the moment in 2–120 characters." },
        { status: 400 },
      );
    }
    if (!(await scanWaffoContent(openWhenLabel, locale, "input"))) {
      return NextResponse.json(
        { error: contentSafetyMessage(locale, "input"), code: "CONTENT_REVIEW_REQUIRED" },
        { status: 422 },
      );
    }
  } else {
    const unlockMs = Date.parse(unlockAtRaw);
    const nowMs = Date.now();
    const minMs = nowMs + 20 * 3_600_000;
    const maxMs = nowMs + 731 * 86_400_000;
    if (!Number.isFinite(unlockMs) || unlockMs < minMs || unlockMs > maxMs) {
      return NextResponse.json(
        {
          error:
            locale === "zh"
              ? "时间胶囊的开启日期需在未来 1 天到 2 年之间。"
              : "Time capsule unlock date must be between 1 day and 2 years from now.",
        },
        { status: 400 },
      );
    }
    if (capsuleNote.length > 200) {
      return NextResponse.json(
        { error: locale === "zh" ? "给未来的备注请控制在 200 字以内。" : "Keep your note under 200 characters." },
        { status: 400 },
      );
    }
    if (capsuleNote && !(await scanWaffoContent(capsuleNote, locale, "input"))) {
      return NextResponse.json(
        { error: contentSafetyMessage(locale, "input"), code: "CONTENT_REVIEW_REQUIRED" },
        { status: 422 },
      );
    }
    unlockAtIso = new Date(unlockMs).toISOString();
  }

  const supabase = await createRouteHandlerClient();
  const requestedCompanionId = typeof body.companion_id === "string" && UUID_RE.test(body.companion_id)
    ? body.companion_id
    : null;
  const companionId = requestedCompanionId || (await getActiveCompanionId(supabase, user.id));
  if (!companionId) {
    return NextResponse.json({ error: locale === "zh" ? "请先与 Amavey 开始对话。" : "Start a conversation with Amavey first." }, { status: 404 });
  }

  // Cap active unopened custom sealed letters per companion (works both pre- and post-migration).
  const { count: sealedCount } = await supabase
    .from("letters")
    .select("id", { count: "exact", head: true })
    .eq("user_id", user.id)
    .eq("companion_id", companionId)
    .eq("status", "published")
    .is("read_at", null)
    .or("milestone_key.like.open_when-%,milestone_key.like.time_capsule-%");

  if (typeof sealedCount === "number" && sealedCount >= MAX_ACTIVE_SEALED_CUSTOM_LETTERS) {
    return NextResponse.json(
      {
        error:
          locale === "zh"
            ? "未拆封的定制信件已达上限（12 封），先拆开或整理几封再封存新的吧。"
            : "You have 12 sealed custom letters waiting. Open or tidy a few before sealing a new one.",
        code: "SEALED_LETTER_LIMIT",
      },
      { status: 409 },
    );
  }

  return withGenerationGuard(user.id, async () => {
    try {
      const created = await createCustomSealedLetterForCompanion({
        userId: user.id,
        companionId,
        kind,
        openWhenLabel: kind === "open_when" ? openWhenLabel : null,
        capsuleNote: kind === "time_capsule" ? (capsuleNote || null) : null,
        unlockAt: unlockAtIso,
        locale,
      });
      return NextResponse.json({ id: created.id }, { status: 201 });
    } catch (err) {
      console.error("[letters] custom sealed letter failed", err instanceof Error ? err.message : "unknown");
      return NextResponse.json(
        { error: locale === "zh" ? "封存信件失败，请稍后重试。" : "Could not seal your letter right now. Please try again." },
        { status: 500 },
      );
    }
  });
}
