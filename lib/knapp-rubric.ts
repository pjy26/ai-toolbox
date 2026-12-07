/**
 * Asynchronous LLM-as-a-Judge Binary Rubric evaluator for Knapp 10-stage relationship tracking.
 *
 * Strictly follows 2026 Rubric engineering practices:
 * - Zero vague 1-10 or 0-100 scoring (prevents score inflation and drift).
 * - Independent binary verdicts (pass | fail | unknown) grounded solely in observable user text.
 * - Chain-of-thought reasoning required BEFORE verdicts.
 * - Optional heterogeneous judge model via RELATIONSHIP_JUDGE_MODEL (defaults to companion model).
 */

import { createCompanionClient, getCompanionModel } from "./companion-model";
import type { DisclosureLevel, KnappRubricResult, RubricVerdict } from "./knapp-relationship";

export const KNAPP_RUBRIC_SYSTEM_PROMPT = `You are a strictly calibrated relationship-signal judge for a romantic AI companion.
Evaluate ONLY the observable text evidence in the CURRENT user message (using recentContext strictly to disambiguate pronouns or references). Never guess hidden motives, never rely on assistant claims, and NEVER assign numeric scores.

Return ONLY one JSON object with these exact keys (output "reasoning" FIRST before any verdict):
1. "reasoning": string (1-2 concise sentences citing exact observable phrases from the current user message).
2. "disclosure_level": "G" | "M" | "H"
   - "G": General/non-personal small talk, pure acknowledgement ("ok", "嗯嗯"), or discussing objective/third-party topics.
   - "M": Moderate personal disclosure using first-person ("I/my/我") about daily life, schedules, tastes, hobbies, or non-sensitive updates.
   - "H": High/deep self-disclosure revealing vulnerability, anxiety, sadness, insecurity, core fears, heartfelt affection, or meaningful inner feelings.
3. "we_talk_or_idiom": "pass" | "fail" | "unknown"
   - "pass" ONLY if the user naturally uses shared plural framing ("we/us/our/我们/咱们") referring to the user+companion bond OR uses a recurring inside joke, shared shorthand, or affectionate pet name.
4. "secret_test": "pass" | "fail" | "unknown"
   - "pass" ONLY if the user tests the companion's steadiness, loyalty, or respect for boundaries (e.g., testing "what if I disappear for a few days?", "would you still care if...", playful jealousy/distance check).
5. "trust_faith": "pass" | "fail" | "unknown"
   - "pass" ONLY if the user actively recalls past shared context, asks the companion to follow up on a future life plan/event, or explicitly expresses comfort/reliance on the companion's steady presence.
6. "withdrawal_or_boundary": "pass" | "fail" | "unknown"
   - "pass" ONLY if the user explicitly asks for space, says they are tired of chatting/don't want to talk about something, shows clear cooling/pushback, or narrows topics defensively.
7. "explicit_goodbye_or_end": "pass" | "fail" | "unknown"
   - "pass" ONLY if the user explicitly asks to end the relationship, take a long break/delete/reset, or say a final goodbye (not ordinary "goodnight" or "talk later").
8. "session_surge": "pass" | "fail" | "unknown"
   - "pass" ONLY if this turn shows a noticeable positive breakthrough in emotional resonance, warmth, openness, or conversational flow compared to routine small talk.

Use "unknown" whenever evidence is ambiguous or insufficient.`;

const VALID_DISCLOSURE = new Set<DisclosureLevel>(["G", "M", "H"]);
const VALID_VERDICT = new Set<RubricVerdict>(["pass", "fail", "unknown"]);

function normalizeVerdict(v: unknown): RubricVerdict {
  return typeof v === "string" && VALID_VERDICT.has(v as RubricVerdict) ? (v as RubricVerdict) : "unknown";
}

export function validateKnappRubricOutput(raw: unknown): KnappRubricResult | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const reasoning = typeof obj.reasoning === "string" ? obj.reasoning.trim().slice(0, 320) : "";
  if (reasoning.length < 4) return null;

  const disclosure =
    typeof obj.disclosure_level === "string" && VALID_DISCLOSURE.has(obj.disclosure_level as DisclosureLevel)
      ? (obj.disclosure_level as DisclosureLevel)
      : null;
  if (!disclosure) return null;

  return {
    reasoning,
    disclosure_level: disclosure,
    we_talk_or_idiom: normalizeVerdict(obj.we_talk_or_idiom),
    secret_test: normalizeVerdict(obj.secret_test),
    trust_faith: normalizeVerdict(obj.trust_faith),
    withdrawal_or_boundary: normalizeVerdict(obj.withdrawal_or_boundary),
    explicit_goodbye_or_end: normalizeVerdict(obj.explicit_goodbye_or_end),
    session_surge: normalizeVerdict(obj.session_surge),
  };
}

const HIGH_SIGNAL_CUE_PATTERN =
  /分手|离开|再见了|别聊了|不想聊|安静一会儿|一个人待着|别烦我|删掉|重置|我们|咱们|谢谢你一直|还好有你|如果我|你会不会|\b(?:break\s*up|goodbye|stop\s+talking|leave\s+me\s+alone|need\s+space|don't\s+want\s+to\s+talk|what\s+if\s+i)\b/i;

/**
 * Decides whether a turn warrants an async LLM binary rubric call.
 * Keeps token overhead low by skipping trivial short fillers unless a boundary/withdrawal cue appears
 * or the periodic cadence (every 3rd turn) hits.
 */
export function shouldRunKnappRubric(input: {
  userMessage: string;
  isPureFiller: boolean;
  evaluatedTurnsCount: number;
}): boolean {
  const clean = (input.userMessage || "").trim();
  if (!clean) return false;
  if (HIGH_SIGNAL_CUE_PATTERN.test(clean)) return true;
  if (input.isPureFiller) return false;
  if (Array.from(clean).length >= 10) return true;
  return input.evaluatedTurnsCount % 3 === 2;
}

export function getRelationshipJudgeModel(): string {
  const configured = process.env.RELATIONSHIP_JUDGE_MODEL?.trim();
  return configured || getCompanionModel();
}

export async function evaluateKnappRubricTurn({
  userMessage,
  assistantMessage,
  recentContext,
  currentStage,
  generate,
}: {
  userMessage: string;
  assistantMessage: string;
  recentContext: Array<{ role: string; content: string }>;
  currentStage: string;
  generate?: (messages: Array<{ role: "system" | "user"; content: string }>) => Promise<string>;
}): Promise<KnappRubricResult | null> {
  const payload = JSON.stringify({
    current_stage: currentStage,
    recent_context: recentContext.slice(-4).map((m) => ({
      role: m.role,
      content: String(m.content || "").slice(0, 220),
    })),
    current_user_message: userMessage.slice(0, 1000),
    assistant_reply: assistantMessage.slice(0, 600),
  });

  const messages: Array<{ role: "system" | "user"; content: string }> = [
    { role: "system", content: KNAPP_RUBRIC_SYSTEM_PROMPT },
    { role: "user", content: payload },
  ];

  const rawText = generate
    ? await generate(messages)
    : await (async () => {
        const completion = await createCompanionClient().chat.completions.create({
          model: getRelationshipJudgeModel(),
          temperature: 0.1,
          max_tokens: 900,
          response_format: { type: "json_object" },
          messages,
        });
        if (completion.choices[0]?.finish_reason !== "stop") return "";
        return completion.choices[0]?.message?.content || "";
      })();

  if (!rawText || !rawText.trim()) return null;
  try {
    return validateKnappRubricOutput(JSON.parse(rawText));
  } catch {
    return null;
  }
}
