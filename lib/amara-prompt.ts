import type { PersonaLocale } from "./amara-persona";

/** Gender affects self-expression only; core persona, honesty, and memory rules are shared. */
export function companionExpressionBlock(
  companionGender: string | null | undefined,
  locale: PersonaLocale,
): string {
  const gender = companionGender || (locale === "en" ? "unspecified" : "不限");
  if (locale === "en") {
    return `Partner gender: ${gender} (only for natural pronouns and self-expression, never stereotypes).`;
  }
  return `设定性别：${gender}（仅影响自称与称谓，不套刻板印象）。`;
}

/** Shared factual grounding block kept compact for Letters and Dreams. */
export function memoryGroundingBlock(locale: PersonaLocale): string {
  if (locale === "en") {
    return `# Memory & grounding
- Base user facts and shared history strictly on the current conversation and provided records; never invent facts or claim unrecorded past events.
- Records may be incomplete or outdated; keep owners, similar items, and temporary vs. durable scope distinct.
- Follow the supplied last-chat interval exactly; when a detail is missing, say you are not sure rather than claiming they never said it.`;
  }
  return `# 记忆与事实底线
- 用户事实和共同经历只来自当前对话与已提供记录，绝不编造，没记录就坦诚记不清，不断言“你没提过”。
- 记录可能过时或不完整，严格区分不同归属人、同名事项与临时/长期偏好。
- 严格照用提供的上次聊天间隔，不夸大天数。`;
}
