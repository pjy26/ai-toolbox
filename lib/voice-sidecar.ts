import { importantPeopleLimit } from "./access";
import { getAdminMembershipTier } from "./admin-membership";
import type { ExtractedVoiceEmotion, ExtractedVoicePerson } from "./amara-lab";
import { daysSinceLastChat } from "./conversation-context";
import { classifyMoodWeather } from "./insights-v2";
import {
  advanceKnappRelationshipState,
  knappStageToLegacyShadow,
  resolveKnappRelationshipState,
  type DisclosureLevel,
  type KnappRubricResult,
} from "./knapp-relationship";
import { isPureFillerMessage } from "./memory-retrieval";
import { mergeExtractedPeople, serializePeopleList } from "./people-records";
import { invalidateCompanionSuggestionCache } from "./suggestion-cache-invalidation";
import { getLocalDateAndHour, normalizeTimeZone } from "./timezone";

const POSITIVE_AFFECT_RE =
  /开心|高兴|快乐|喜欢|太好了|顺利|舒服|轻松|暖心|幸福|期待|好耶|哈哈|治愈|放松|感动|欣慰|\b(?:happy|glad|excited|relieved|grateful|lovely|great|wonderful|relaxed|cozy)\b/gi;
const NEGATIVE_AFFECT_RE =
  /难过|焦虑|累|疲惫|烦|崩溃|委屈|失眠|难受|害怕|担心|压力|沮丧|孤独|无助|心烦|头疼|糟|\b(?:sad|tired|exhausted|anxious|stressed|overwhelmed|lonely|upset|worried|frustrated|hurt)\b/gi;
const HIGH_AROUSAL_RE =
  /[!！]{1,}|激动|崩溃|气死|太爽|天哪|紧张|急|睡不着|失眠|好耶|救命|\b(?:excited|panicking|furious|thrilled|urgent|cant sleep|can't sleep)\b/gi;

/**
 * Deterministic bilingual affect fallback when the extraction model was skipped
 * or omitted `emotion`. Pure filler turns return null so noise never dilutes Mood Weather.
 */
export function estimateTurnEmotion(userText: string): ExtractedVoiceEmotion | null {
  const clean = (userText || "").trim();
  if (!clean || isPureFillerMessage(clean) || Array.from(clean).length < 4) return null;

  const posHits = (clean.match(POSITIVE_AFFECT_RE) || []).length;
  const negHits = (clean.match(NEGATIVE_AFFECT_RE) || []).length;
  const highHits = (clean.match(HIGH_AROUSAL_RE) || []).length;

  let valence = 0.06;
  if (posHits > 0 || negHits > 0) {
    valence = Math.max(-0.85, Math.min(0.85, (posHits * 0.34) - (negHits * 0.38)));
  }
  const lengthBoost = Math.min(0.22, Array.from(clean).length / 400);
  const arousal = Math.max(
    0.18,
    Math.min(0.88, 0.28 + highHits * 0.18 + (posHits + negHits) * 0.08 + lengthBoost),
  );

  return {
    valence: Number(valence.toFixed(2)),
    arousal: Number(arousal.toFixed(2)),
  };
}

const HIGH_DISCLOSURE_RE =
  /害怕|恐惧|脆弱|心事|童年|原生家庭|去世|创伤|秘密|从没告诉过|只有你知道|其实我一直|自卑|遗憾|\b(?:afraid|vulnerable|childhood|grief|never told anyone|secret|ashamed|regret|deep down)\b/i;
const MEDIUM_DISCLOSURE_RE =
  /觉得|希望|担心|在乎|理想|家人|我妈|我爸|我姐|我哥|我妹|我弟|朋友|工作|未来|压力|感情|关系|\b(?:feel|hope|worry|care about|family|mother|father|sister|brother|future|relationship|career)\b/i;
const WE_TALK_RE =
  /我们(?:俩|之间|以后|下次|的暗号|的约定)|属于我们|\b(?:between us|our little|next time we|you and i)\b/i;
const WITHDRAWAL_RE =
  /别烦我|不想跟你聊|保持距离|算了吧|没什么好说的|\b(?:leave me alone|keep distance|nothing to say to you)\b/i;

export function estimateKnappRubricFromTurn(userText: string): KnappRubricResult | null {
  const clean = (userText || "").trim();
  if (!clean || isPureFillerMessage(clean) || Array.from(clean).length < 8) return null;

  const chars = Array.from(clean).length;
  let disclosure: DisclosureLevel = "G";
  if (HIGH_DISCLOSURE_RE.test(clean) && chars >= 18) disclosure = "H";
  else if (MEDIUM_DISCLOSURE_RE.test(clean) || chars >= 36) disclosure = "M";

  const weTalk = WE_TALK_RE.test(clean);
  const withdrawal = WITHDRAWAL_RE.test(clean);
  const surge = disclosure === "H" && !withdrawal;

  return {
    reasoning: "deterministic-voice-sidecar",
    disclosure_level: disclosure,
    we_talk_or_idiom: weTalk ? "pass" : "unknown",
    secret_test: "unknown",
    trust_faith: disclosure === "H" && weTalk ? "pass" : "unknown",
    withdrawal_or_boundary: withdrawal ? "pass" : "fail",
    explicit_goodbye_or_end: "fail",
    session_surge: surge ? "pass" : "unknown",
  };
}


type VoiceEffectsInput = {
  userId: string;
  companionId: string;
  turnId: string;
  lease: string;
  changes: unknown[];
  userText: string;
  createdAt: string;
  people?: ExtractedVoicePerson[];
  emotion?: ExtractedVoiceEmotion;
};

// Only calculate proposals here. No derived data may outlive a rejected lease,
// a concurrent reset or a failed primary write.
async function prepareEffects(db: any, input: VoiceEffectsInput) {
  const { userId, companionId, turnId, userText, createdAt } = input;
  const date = new Date(createdAt);
  const weekAgo = new Date(date.getTime() - 7 * 86_400_000).toISOString();
  const hasPeople = Boolean(input.people?.length);
  const [meta, comp, corrections, profile, tier] = await Promise.all([
    db.from("chat_turns").select("timezone,prev_active_at").eq("id", turnId)
      .eq("user_id", userId).eq("companion_id", companionId).maybeSingle(),
    db.from("companions").select("relationship_stage,relationship_state,last_active_at")
      .eq("id", companionId).eq("user_id", userId).maybeSingle(),
    db.from("memory_versions").select("id", { count: "exact", head: true })
      .eq("companion_id", companionId).eq("status", "deleted").gte("created_at", weekAgo),
    hasPeople ? db.from("user_profiles").select("profile").eq("companion_id", companionId).maybeSingle() : null,
    hasPeople ? getAdminMembershipTier(db, userId) : null,
  ]);
  if (meta.error || !meta.data || comp.error || !comp.data || corrections.error || profile?.error) {
    throw Error("Voice effects context unavailable");
  }
  const effects: Record<string, unknown> = {};
  const timezone = normalizeTimeZone(meta.data.timezone || "UTC");
  const { localDate, hour } = getLocalDateAndHour(date, timezone);
  if (input.people?.length && tier) {
    const previousPeople = profile.data?.profile?.important_people ?? null;
    const merged = mergeExtractedPeople(previousPeople, input.people, {
      sourceMessageId: null, voiceTurnId: turnId, nowIso: createdAt, maxPeople: importantPeopleLimit(tier),
    });
    if (merged.changed) {
      effects.previousPeople = previousPeople;
      effects.people = serializePeopleList(merged.people);
    }
  }
  const emotion = input.emotion ?? estimateTurnEmotion(userText);
  if (emotion) {
    const late = hour >= 23 || hour < 5;
    effects.emotion = { ...emotion, date: localDate, hour, late,
      weather: classifyMoodWeather(emotion.valence, emotion.arousal, late) };
  }
  const state = resolveKnappRelationshipState(comp.data, createdAt);
  if (userText.trim() && state.last_evaluated_turn_id !== turnId) {
    const pure = isPureFillerMessage(userText);
    const rubric = pure ? null : estimateKnappRubricFromTurn(userText);
    const last = meta.data.prev_active_at ?? comp.data.last_active_at;
    const silent = last ? daysSinceLastChat(last, date, timezone) : 0;
    const { next } = advanceKnappRelationshipState(state, {
      turnId, localDate, nowIso: createdAt, userMessageLength: Array.from(userText.trim()).length,
      isPureFiller: pure, recentCorrections7d: corrections.count || 0,
      daysSilent: silent >= 0 ? silent : 0, rubric,
    });
    effects.relationship = {
      previous: comp.data.relationship_state ?? null, stageBefore: comp.data.relationship_stage ?? null,
      previousStage: state.stage, next, stageAfter: knappStageToLegacyShadow(next), date: localDate, rubric,
    };
  }
  return effects;
}

export async function commitVoiceTurnWithEffects(db: any, input: VoiceEffectsInput): Promise<number> {
  // Re-merge on a concurrent profile update without another model call.
  for (let attempt = 0; attempt < 3; attempt++) {
    const effects = await prepareEffects(db, input);
    const { data, error } = await db.rpc("commit_voice_job", {
      p_id: input.turnId, p_lease: input.lease, p_changes: input.changes, p_effects: effects,
    });
    if (error) throw Error("Voice transaction failed");
    if (data?.status === "stale") return 0;
    if (data?.status === "conflict") continue;
    if (data?.status !== "committed" || !Number.isInteger(data.count)) throw Error("Unknown voice transaction result");
    if (effects.people) await invalidateCompanionSuggestionCache(db, input.userId, input.companionId);
    return data.count;
  }
  throw Error("Voice profile changed during extraction");
}
