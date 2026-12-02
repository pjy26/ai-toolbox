import { NextResponse } from "next/server";
import { createRouteHandlerClient } from "@/lib/supabase-server";
import { getAuthUser, getMembershipStatus } from "@/lib/auth";
import { canAccessConsoleFeature, MEMBERSHIP_REQUIRED_CODE } from "@/lib/access";
import { isLetterTimeLocked } from "@/lib/letter";
import { withGenerationGuard } from "@/lib/generation-guard";
import { contentSafetyMessage, scanWaffoContent } from "@/lib/content-safety";
import { createSlowMailReplyForLetter } from "@/lib/letter-generation";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

type RouteContext = { params: Promise<{ id: string }> };
const LETTER_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isMissingColumnError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  return error.code === "42703" || error.code === "PGRST204" || /column .* does not exist/i.test(error.message || "");
}

export async function POST(req: Request, { params }: RouteContext) {
  const user = await getAuthUser();
  if (!user) return NextResponse.json({ error: "请先登录" }, { status: 401 });
  const membership = await getMembershipStatus(user.id);
  if (!canAccessConsoleFeature(membership.tier, "letters")) {
    return NextResponse.json({ error: "Plus membership required", code: MEMBERSHIP_REQUIRED_CODE }, { status: 403 });
  }

  const letterId = (await params).id;
  if (!LETTER_ID.test(letterId)) {
    return NextResponse.json({ error: "信件不存在" }, { status: 404 });
  }

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "请求格式不正确" }, { status: 400 });
  }

  const locale = typeof body.locale === "string" && body.locale.toLowerCase().startsWith("en") ? "en" : "zh";
  const replyText = typeof body.reply_text === "string" ? body.reply_text.trim() : "";
  if (replyText.length < 2 || replyText.length > 2000) {
    return NextResponse.json(
      { error: locale === "zh" ? "回信内容需在 2–2000 字之间。" : "Your reply should be between 2 and 2000 characters." },
      { status: 400 },
    );
  }

  const rawDelay = Number(body.delay_hours ?? 0);
  const delayHours: 0 | 6 | 24 = rawDelay === 6 ? 6 : rawDelay === 24 ? 24 : 0;

  if (!(await scanWaffoContent(replyText, locale, "input"))) {
    return NextResponse.json(
      { error: contentSafetyMessage(locale, "input"), code: "CONTENT_REVIEW_REQUIRED" },
      { status: 422 },
    );
  }

  const supabase = await createRouteHandlerClient();
  let { data: parent, error } = await supabase
    .from("letters")
    .select("id, companion_id, status, unlock_at, user_reply, user_replied_at")
    .eq("id", letterId)
    .eq("user_id", user.id)
    .eq("status", "published")
    .maybeSingle();

  if (isMissingColumnError(error)) {
    const fallback = await supabase
      .from("letters")
      .select("id, companion_id, status")
      .eq("id", letterId)
      .eq("user_id", user.id)
      .eq("status", "published")
      .maybeSingle();
    parent = fallback.data as any;
    error = fallback.error;
  }

  if (error) return NextResponse.json({ error: "读取信件失败" }, { status: 500 });
  if (!parent) return NextResponse.json({ error: "信件不存在" }, { status: 404 });

  if (isLetterTimeLocked(parent)) {
    return NextResponse.json(
      { error: locale === "zh" ? "这封信尚未到拆封时间，无法回信。" : "This letter is still sealed in transit.", code: "LETTER_LOCKED" },
      { status: 403 },
    );
  }
  if (parent.user_reply || parent.user_replied_at) {
    return NextResponse.json(
      { error: locale === "zh" ? "你已经给这封信寄出过回信啦。" : "You’ve already sent a reply to this letter.", code: "ALREADY_REPLIED" },
      { status: 409 },
    );
  }

  return withGenerationGuard(user.id, async () => {
    try {
      const now = new Date();
      const result = await createSlowMailReplyForLetter({
        userId: user.id,
        parentLetterId: letterId,
        replyText,
        delayHours,
        locale,
        now,
      });
      return NextResponse.json(
        {
          replyLetterId: result.replyLetterId,
          unlockAt: result.unlockAt,
          delayHours,
          userReply: replyText,
          userRepliedAt: now.toISOString(),
        },
        { status: 201 },
      );
    } catch (err) {
      console.error("[letters] slow-mail reply failed", err instanceof Error ? err.message : "unknown");
      return NextResponse.json(
        { error: locale === "zh" ? "寄出回信失败，请稍后重试。" : "Could not send your reply right now. Please try again." },
        { status: 500 },
      );
    }
  });
}
