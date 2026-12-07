import { NextResponse } from "next/server";
import { createCompanionClient, getCompanionModel } from "@/lib/companion-model";
import type { PersonaRhythmProfile } from "@/lib/amara-persona";

/**
 * Predictability-safe expression rhythm calibration (Rempel L1 Trust Guardrail).
 *
 * Previously this job silently replaced `companions.persona` after 6 user messages,
 * causing sudden personality shifts ("gentle" -> "quiet"/"clingy") that destroy
 * foundational Predictability.
 *
 * Now it NEVER changes `companion.persona`. After 6 user messages, it calibrates
 * only subtle pacing nuances (`persona_rhythm`: reply length, bubble splitting,
 * light teasing tolerance) and locks calibration via `persona_locked_at`.
 */

const MATCH_THRESHOLD = 6;

const VALID_REPLY_LENGTH = new Set(["brief", "balanced", "expressive"]);
const VALID_BUBBLE_SPLIT = new Set(["single", "natural"]);
const VALID_PLAYFULNESS = new Set(["soft", "light_tease"]);

async function generateCalibration(prompt: string): Promise<string> {
  const result = await createCompanionClient().chat.completions.create({
    model: getCompanionModel(),
    max_tokens: 900,
    messages: [{ role: "user", content: prompt }],
    temperature: 0.2,
    response_format: { type: "json_object" },
  });
  if (result.choices[0]?.finish_reason !== "stop") {
    throw new Error("Incomplete rhythm calibration response");
  }
  return result.choices[0]?.message?.content || "";
}

export function validateRhythmCalibration(raw: unknown): Omit<PersonaRhythmProfile, "calibrated_at"> | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const replyLength = typeof obj.reply_length === "string" && VALID_REPLY_LENGTH.has(obj.reply_length)
    ? (obj.reply_length as PersonaRhythmProfile["reply_length"])
    : null;
  const bubbleSplit = typeof obj.bubble_split === "string" && VALID_BUBBLE_SPLIT.has(obj.bubble_split)
    ? (obj.bubble_split as PersonaRhythmProfile["bubble_split"])
    : null;
  const playfulness = typeof obj.playfulness === "string" && VALID_PLAYFULNESS.has(obj.playfulness)
    ? (obj.playfulness as PersonaRhythmProfile["playfulness"])
    : null;
  if (!replyLength || !bubbleSplit || !playfulness) return null;
  const reason = typeof obj.reason === "string" ? obj.reason.trim().slice(0, 140) : undefined;
  return {
    reply_length: replyLength,
    bubble_split: bubbleSplit,
    playfulness,
    ...(reason ? { reason } : {}),
  };
}

export async function matchCompanionPersona(
  supabase: any,
  userId: string,
  companion_id: string,
  generate: (prompt: string) => Promise<string> = generateCalibration,
  writerClient?: any,
) {
  // 1. 校验归属 + 拉取 companion 状态
  const { data: companion } = await supabase
    .from("companions")
    .select("id, user_id, relationship_type, persona, persona_locked_at")
    .eq("id", companion_id)
    .eq("user_id", userId)
    .single();

  if (!companion) return NextResponse.json({ error: "角色不存在" }, { status: 404 });
  if (companion.relationship_type !== "lover") {
    return NextResponse.json({ ok: true, note: "friend_skip" });
  }
  if (companion.persona_locked_at) {
    return NextResponse.json({ ok: true, note: "already_locked", persona: companion.persona });
  }

  // 2. 统计累计用户消息数
  const { data: sessions } = await supabase
    .from("chat_sessions")
    .select("id")
    .eq("companion_id", companion_id);
  const sessionIds = (sessions || []).map((s: any) => s.id);
  if (sessionIds.length === 0) {
    return NextResponse.json({ ok: true, note: "no_messages" });
  }

  const { count } = await supabase
    .from("chat_messages")
    .select("id", { count: "exact", head: true })
    .in("session_id", sessionIds)
    .eq("role", "user");

  if (!count || count < MATCH_THRESHOLD) {
    return NextResponse.json({ ok: true, note: "not_enough_messages", count });
  }

  // 3. 取最近 12 条用户消息做样本
  const { data: recentMsgs } = await supabase
    .from("chat_messages")
    .select("content, created_at")
    .in("session_id", sessionIds)
    .eq("role", "user")
    .order("created_at", { ascending: false })
    .limit(12);

  const samples = (recentMsgs || [])
    .map((m: any) => m.content)
    .filter(Boolean)
    .reverse();

  if (samples.length < 3) {
    return NextResponse.json({ ok: true, note: "samples_too_short" });
  }

  // 4. LLM 仅校准温和表达节奏，绝不更换基底人格
  const judgePrompt = `你是一个聊天节奏微调器。为了保护用户对伴侣的“可预测性”信任，你绝不能改变伴侣的基底性格，只需要根据用户最近几条消息的沟通习惯，给出温和的表达节奏偏好。

用户的最近消息（按时间顺序）：
${samples.map((s: string, i: number) => `${i + 1}. ${s}`).join("\n")}

请判断三项微调参数：
- reply_length: "brief"（用户偏简短克制，回复宜精炼留白） | "balanced"（自然均衡） | "expressive"（用户分享欲强，回复可略多生活细节）
- bubble_split: "single"（用户偏沉静或认真倾诉，优先一条发完） | "natural"（允许偶尔自然拆成两条短消息）
- playfulness: "soft"（偏温和稳重、少逗趣） | "light_tease"（日常可自然带一点轻俏打趣）

只输出一个 JSON：{"reply_length":"brief|balanced|expressive","bubble_split":"single|natural","playfulness":"soft|light_tease","reason":"一句话"}
不要 markdown、不要额外解释。`;

  try {
    const raw = await generate(judgePrompt);
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return NextResponse.json({ ok: false, error: "parse_failed" }, { status: 500 });
    }

    const calibrated = validateRhythmCalibration(parsed);
    if (!calibrated) {
      return NextResponse.json({ ok: false, error: "invalid_rhythm" }, { status: 503 });
    }

    const nowIso = new Date().toISOString();
    const rhythmPayload: PersonaRhythmProfile = {
      ...calibrated,
      calibrated_at: nowIso,
    };

    // 5. 锁定校准状态，保持基底 persona 绝对不变（写 persona_rhythm 优先用服务端权限客户端）
    const targetDb = writerClient || supabase;
    let updRes = await targetDb
      .from("companions")
      .update({
        persona_rhythm: rhythmPayload,
        persona_locked_at: nowIso,
      })
      .eq("id", companion_id)
      .is("persona_locked_at", null);

    // 兼容尚未执行 knapp_relationship_v1 迁移或列权限受限的情况：至少锁定 persona_locked_at，绝不改写 persona
    if (
      updRes.error &&
      (updRes.error.code === "42703" || updRes.error.code === "PGRST204" || updRes.error.code === "42501")
    ) {
      updRes = await supabase
        .from("companions")
        .update({ persona_locked_at: nowIso })
        .eq("id", companion_id)
        .is("persona_locked_at", null);
    }

    if (updRes.error) {
      return NextResponse.json({ error: "Could not save rhythm calibration" }, { status: 500 });
    }

    return NextResponse.json({
      ok: true,
      persona: companion.persona || "gentle",
      rhythm: rhythmPayload,
      reason: calibrated.reason,
      locked: true,
    });
  } catch {
    console.error("[persona] rhythm calibration failed");
    return NextResponse.json({ ok: false, error: "Rhythm calibration temporarily unavailable" }, { status: 503 });
  }
}
