/**
 * Knapp 10-Stage Relational Development Engine for Amara (Romantic Partner Premise).
 *
 * Replaces the old 4-tier linear integer counter (暧昧/热恋/磨合/依恋 + arousal>=0.35)
 * with a non-gamified, backend-only state machine grounded in:
 * - Knapp's 10-stage model (5 Coming Together + 5 Coming Apart) calibrated for a romantic partner
 * - Social Penetration Theory (SPT: G -> M -> H disclosure depth + breadth-to-daily-focus shift)
 * - ICMI 2026 asymmetric inflection dynamics (in-session Surge vs. cross-session Crash drift)
 * - Rempel, Holmes & Zanna 3-tier trust (Predictability -> Dependability -> Faith)
 * - Aron IOS smooth damped overlap (internal float, never exposed as a score or percentage)
 */

import type { PersonaLocale } from "./amara-persona";

export const KNAPP_COMING_TOGETHER_STAGES = [
  "initiating",
  "experimenting",
  "intensifying",
  "integrating",
  "bonding",
] as const;

export const KNAPP_COMING_APART_STAGES = [
  "differentiating",
  "circumscribing",
  "stagnating",
  "avoiding",
  "terminating",
] as const;

export const KNAPP_STAGES = [
  ...KNAPP_COMING_TOGETHER_STAGES,
  ...KNAPP_COMING_APART_STAGES,
] as const;

export type KnappComingTogetherStage = (typeof KNAPP_COMING_TOGETHER_STAGES)[number];
export type KnappComingApartStage = (typeof KNAPP_COMING_APART_STAGES)[number];
export type KnappStage = (typeof KNAPP_STAGES)[number];
export type KnappTrack = "coming_together" | "coming_apart";
export type DisclosureLevel = "G" | "M" | "H";
export type RubricVerdict = "pass" | "fail" | "unknown";

export interface KnappRubricResult {
  reasoning: string;
  disclosure_level: DisclosureLevel;
  we_talk_or_idiom: RubricVerdict;
  secret_test: RubricVerdict;
  trust_faith: RubricVerdict;
  withdrawal_or_boundary: RubricVerdict;
  explicit_goodbye_or_end: RubricVerdict;
  session_surge: RubricVerdict;
}

export interface KnappDriftSignals {
  baseline_user_chars: number | null;
  recent_short_turns: number;
  recent_correction_count: number;
  crash_drift_score: number; // 0..1 internal cross-session drift indicator
}

export interface KnappRelationshipSignals {
  disclosure_m_days: number;
  disclosure_h_days: number;
  we_talk_hits: number;
  secret_test_passes: number;
  trust_faith_hits: number;
  surge_count: number;
  consecutive_withdrawal_evals: number;
  consecutive_recovery_evals: number;
  drift: KnappDriftSignals;
}

export interface KnappRelationshipState {
  version: 1;
  stage: KnappStage;
  peak_stage: KnappComingTogetherStage;
  track: KnappTrack;
  stage_entered_at: string;
  last_evaluated_at: string | null;
  last_evaluated_turn_id: string | null;
  evaluated_turns_count: number;
  substantive_days: string[];
  m_disclosure_days: string[];
  h_disclosure_days: string[];
  signals: KnappRelationshipSignals;
  /** Heavily damped 0.12..0.88 internal overlap for future IOS ring rendering; never displayed as a number. */
  ios_overlap: number;
  last_rubric_evidence?: string | null;
}

export function isKnappComingTogetherStage(stage: unknown): stage is KnappComingTogetherStage {
  return typeof stage === "string" && (KNAPP_COMING_TOGETHER_STAGES as readonly string[]).includes(stage);
}

export function isKnappComingApartStage(stage: unknown): stage is KnappComingApartStage {
  return typeof stage === "string" && (KNAPP_COMING_APART_STAGES as readonly string[]).includes(stage);
}

export function isKnappStage(stage: unknown): stage is KnappStage {
  return isKnappComingTogetherStage(stage) || isKnappComingApartStage(stage);
}

export function comingTogetherRank(stage: KnappComingTogetherStage): number {
  return KNAPP_COMING_TOGETHER_STAGES.indexOf(stage);
}

export function isComingApart(state: Pick<KnappRelationshipState, "stage">): boolean {
  return isKnappComingApartStage(state.stage);
}

/**
 * Maps legacy 0..100 integer stage into an equivalent Knapp Coming Together baseline
 * so existing relationships transition smoothly without sudden regression.
 */
export function legacyStageToKnappStage(legacyStage: number | null | undefined): KnappComingTogetherStage {
  const n = typeof legacyStage === "number" && Number.isFinite(legacyStage) ? legacyStage : 5;
  if (n < 15) return "initiating";
  if (n < 35) return "experimenting";
  if (n < 60) return "intensifying";
  if (n < 85) return "integrating";
  return "bonding";
}

/**
 * Shadow integer projection strictly for legacy DB column compatibility.
 * Never used to drive progression or shown to users.
 */
export function knappStageToLegacyShadow(state: Pick<KnappRelationshipState, "stage" | "peak_stage">): number {
  const anchor = isKnappComingTogetherStage(state.stage) ? state.stage : state.peak_stage;
  switch (anchor) {
    case "initiating":
      return 10;
    case "experimenting":
      return 25;
    case "intensifying":
      return 48;
    case "integrating":
      return 72;
    case "bonding":
      return 92;
  }
}

function defaultIosOverlap(stage: KnappStage): number {
  switch (stage) {
    case "initiating":
      return 0.2;
    case "experimenting":
      return 0.36;
    case "intensifying":
      return 0.54;
    case "integrating":
      return 0.72;
    case "bonding":
      return 0.84;
    case "differentiating":
      return 0.48;
    case "circumscribing":
      return 0.36;
    case "stagnating":
      return 0.28;
    case "avoiding":
      return 0.2;
    case "terminating":
      return 0.14;
  }
}

export function createInitialKnappState(
  legacyStage?: number | null,
  nowIso: string = new Date().toISOString(),
): KnappRelationshipState {
  const stage = legacyStageToKnappStage(legacyStage);
  const rank = comingTogetherRank(stage);
  return {
    version: 1,
    stage,
    peak_stage: stage,
    track: "coming_together",
    stage_entered_at: nowIso,
    last_evaluated_at: null,
    last_evaluated_turn_id: null,
    evaluated_turns_count: 0,
    substantive_days: [],
    m_disclosure_days: [],
    h_disclosure_days: [],
    signals: {
      disclosure_m_days: rank >= 1 ? rank : 0,
      disclosure_h_days: rank >= 2 ? rank - 1 : 0,
      we_talk_hits: rank >= 3 ? 2 : 0,
      secret_test_passes: 0,
      trust_faith_hits: rank >= 4 ? 2 : 0,
      surge_count: 0,
      consecutive_withdrawal_evals: 0,
      consecutive_recovery_evals: 0,
      drift: {
        baseline_user_chars: null,
        recent_short_turns: 0,
        recent_correction_count: 0,
        crash_drift_score: 0,
      },
    },
    ios_overlap: defaultIosOverlap(stage),
    last_rubric_evidence: null,
  };
}

function normalizeDateList(value: unknown, cap = 30): string[] {
  if (!Array.isArray(value)) return [];
  return Array.from(
    new Set(
      value.filter((item): item is string => typeof item === "string" && /^\d{4}-\d{2}-\d{2}$/.test(item)),
    ),
  )
    .sort()
    .slice(-cap);
}

/**
 * Safely hydrates a persisted JSONB relationship_state or seeds from legacy relationship_stage.
 */
export function resolveKnappRelationshipState(
  source: {
    relationship_state?: unknown;
    relationship_stage?: number | null;
  } | null | undefined,
  nowIso: string = new Date().toISOString(),
): KnappRelationshipState {
  const raw = source?.relationship_state;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return createInitialKnappState(source?.relationship_stage, nowIso);
  }
  const obj = raw as Record<string, any>;
  const fallback = createInitialKnappState(source?.relationship_stage, nowIso);
  const stage: KnappStage = isKnappStage(obj.stage) ? obj.stage : fallback.stage;
  const peakStage: KnappComingTogetherStage = isKnappComingTogetherStage(obj.peak_stage)
    ? obj.peak_stage
    : isKnappComingTogetherStage(stage)
      ? stage
      : fallback.peak_stage;
  const track: KnappTrack = isKnappComingApartStage(stage) ? "coming_apart" : "coming_together";
  const rawSignals = obj.signals && typeof obj.signals === "object" ? obj.signals : {};
  const rawDrift = rawSignals.drift && typeof rawSignals.drift === "object" ? rawSignals.drift : {};

  const mDays = normalizeDateList(obj.m_disclosure_days, 30);
  const hDays = normalizeDateList(obj.h_disclosure_days, 30);
  const subDays = normalizeDateList(obj.substantive_days, 30);

  const nonNegInt = (v: unknown, def: number) =>
    typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.floor(v) : def;
  const clamp01 = (v: unknown, def: number) =>
    typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : def;

  return {
    version: 1,
    stage,
    peak_stage: peakStage,
    track,
    stage_entered_at: typeof obj.stage_entered_at === "string" ? obj.stage_entered_at : fallback.stage_entered_at,
    last_evaluated_at: typeof obj.last_evaluated_at === "string" ? obj.last_evaluated_at : null,
    last_evaluated_turn_id: typeof obj.last_evaluated_turn_id === "string" ? obj.last_evaluated_turn_id : null,
    evaluated_turns_count: nonNegInt(obj.evaluated_turns_count, 0),
    substantive_days: subDays,
    m_disclosure_days: mDays,
    h_disclosure_days: hDays,
    signals: {
      disclosure_m_days: Math.max(mDays.length, nonNegInt(rawSignals.disclosure_m_days, fallback.signals.disclosure_m_days)),
      disclosure_h_days: Math.max(hDays.length, nonNegInt(rawSignals.disclosure_h_days, fallback.signals.disclosure_h_days)),
      we_talk_hits: nonNegInt(rawSignals.we_talk_hits, fallback.signals.we_talk_hits),
      secret_test_passes: nonNegInt(rawSignals.secret_test_passes, 0),
      trust_faith_hits: nonNegInt(rawSignals.trust_faith_hits, fallback.signals.trust_faith_hits),
      surge_count: nonNegInt(rawSignals.surge_count, 0),
      consecutive_withdrawal_evals: nonNegInt(rawSignals.consecutive_withdrawal_evals, 0),
      consecutive_recovery_evals: nonNegInt(rawSignals.consecutive_recovery_evals, 0),
      drift: {
        baseline_user_chars:
          typeof rawDrift.baseline_user_chars === "number" && Number.isFinite(rawDrift.baseline_user_chars) && rawDrift.baseline_user_chars > 0
            ? rawDrift.baseline_user_chars
            : null,
        recent_short_turns: nonNegInt(rawDrift.recent_short_turns, 0),
        recent_correction_count: nonNegInt(rawDrift.recent_correction_count, 0),
        crash_drift_score: clamp01(rawDrift.crash_drift_score, 0),
      },
    },
    ios_overlap:
      typeof obj.ios_overlap === "number" && Number.isFinite(obj.ios_overlap)
        ? Math.max(0.12, Math.min(0.88, Number(obj.ios_overlap.toFixed(3))))
        : defaultIosOverlap(stage),
    last_rubric_evidence: typeof obj.last_rubric_evidence === "string" ? obj.last_rubric_evidence.slice(0, 240) : null,
  };
}

/**
 * Zero-LLM cross-session behavioral drift tracker (ICMI 2026 Crash Prevention).
 * Tracks shrinkage relative to THIS user's own baseline length plus recent correction spikes.
 */
export function updateCrossSessionDrift(
  current: KnappDriftSignals,
  observation: {
    userMessageLength: number;
    isPureFiller: boolean;
    recentCorrections7d?: number;
    daysSilent?: number;
  },
): KnappDriftSignals {
  const len = Math.max(0, observation.userMessageLength);
  const prevBaseline = current.baseline_user_chars;
  // EMA baseline only updates strongly on non-filler turns so occasional "嗯嗯" does not distort it.
  const nextBaseline =
    prevBaseline === null
      ? Math.max(12, len)
      : observation.isPureFiller
        ? Number((prevBaseline * 0.96 + len * 0.04).toFixed(1))
        : Number((prevBaseline * 0.85 + Math.min(len, 240) * 0.15).toFixed(1));

  const isMarkedlyShort =
    observation.isPureFiller ||
    (prevBaseline !== null && prevBaseline >= 18 && len <= Math.max(5, prevBaseline * 0.35));

  const recentShortTurns = isMarkedlyShort
    ? Math.min(8, current.recent_short_turns + 1)
    : Math.max(0, current.recent_short_turns - 2);

  const corrections = Math.max(0, observation.recentCorrections7d ?? current.recent_correction_count);
  const daysSilent = Math.max(0, observation.daysSilent ?? 0);

  let driftScore = 0;
  if (recentShortTurns >= 3) driftScore += 0.32;
  if (recentShortTurns >= 5) driftScore += 0.2;
  if (corrections >= 2) driftScore += 0.25;
  if (corrections >= 4) driftScore += 0.15;
  if (daysSilent >= 14) driftScore += 0.25;
  else if (daysSilent >= 7) driftScore += 0.12;

  return {
    baseline_user_chars: nextBaseline,
    recent_short_turns: recentShortTurns,
    recent_correction_count: corrections,
    crash_drift_score: Number(Math.max(0, Math.min(1, driftScore)).toFixed(3)),
  };
}

function appendUniqueDate(list: string[], localDate: string, cap = 30): string[] {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(localDate)) return list;
  if (list.includes(localDate)) return list;
  return [...list, localDate].sort().slice(-cap);
}

/**
 * Damped Knapp 10-stage state machine transition.
 *
 * Rules:
 * 1. Coming Together requires semantic crystallization + time fermentation (distinct local days),
 *    so binge-chatting in one evening or "stranger-on-the-train" early oversharing never jumps
 *    straight to Bonding.
 * 2. Coming Apart activates gracefully on explicit boundary/withdrawal signals or sustained
 *    cross-session Crash drift, never as punishment or point loss.
 * 3. Returning warmth restores smoothly toward peak_stage instead of resetting to zero.
 */
export function advanceKnappRelationshipState(
  current: KnappRelationshipState,
  input: {
    turnId: string;
    localDate: string;
    nowIso?: string;
    userMessageLength: number;
    isPureFiller: boolean;
    recentCorrections7d?: number;
    daysSilent?: number;
    rubric?: KnappRubricResult | null;
  },
): { next: KnappRelationshipState; changed: boolean } {
  const nowIso = input.nowIso || new Date().toISOString();
  const drift = updateCrossSessionDrift(current.signals.drift, {
    userMessageLength: input.userMessageLength,
    isPureFiller: input.isPureFiller,
    recentCorrections7d: input.recentCorrections7d,
    daysSilent: input.daysSilent,
  });

  const rubric = input.rubric ?? null;
  const substantive =
    rubric !== null
      ? rubric.disclosure_level !== "G" ||
        rubric.session_surge === "pass" ||
        rubric.we_talk_or_idiom === "pass" ||
        rubric.trust_faith === "pass"
      : !input.isPureFiller && input.userMessageLength >= 14;

  let substantiveDays = substantive
    ? appendUniqueDate(current.substantive_days, input.localDate)
    : current.substantive_days;
  let mDays =
    rubric && (rubric.disclosure_level === "M" || rubric.disclosure_level === "H")
      ? appendUniqueDate(current.m_disclosure_days, input.localDate)
      : current.m_disclosure_days;
  let hDays =
    rubric && rubric.disclosure_level === "H"
      ? appendUniqueDate(current.h_disclosure_days, input.localDate)
      : current.h_disclosure_days;

  const disclosureMDays = Math.max(current.signals.disclosure_m_days, mDays.length);
  const disclosureHDays = Math.max(current.signals.disclosure_h_days, hDays.length);
  const weTalkHits = current.signals.we_talk_hits + (rubric?.we_talk_or_idiom === "pass" ? 1 : 0);
  const secretTestPasses = current.signals.secret_test_passes + (rubric?.secret_test === "pass" ? 1 : 0);
  const trustFaithHits = current.signals.trust_faith_hits + (rubric?.trust_faith === "pass" ? 1 : 0);
  const surgeCount = current.signals.surge_count + (rubric?.session_surge === "pass" ? 1 : 0);

  const explicitEnd = rubric?.explicit_goodbye_or_end === "pass";
  const withdrawalHit = rubric?.withdrawal_or_boundary === "pass";
  const positiveEngagement =
    !explicitEnd &&
    !withdrawalHit &&
    (rubric?.disclosure_level === "M" ||
      rubric?.disclosure_level === "H" ||
      rubric?.session_surge === "pass" ||
      rubric?.we_talk_or_idiom === "pass" ||
      rubric?.trust_faith === "pass");

  let consecutiveWithdrawal = withdrawalHit
    ? current.signals.consecutive_withdrawal_evals + 1
    : positiveEngagement
      ? 0
      : current.signals.consecutive_withdrawal_evals;

  let consecutiveRecovery =
    isKnappComingApartStage(current.stage) && positiveEngagement
      ? current.signals.consecutive_recovery_evals + 1
      : withdrawalHit || explicitEnd
        ? 0
        : current.signals.consecutive_recovery_evals;

  let nextStage: KnappStage = current.stage;
  let peakStage: KnappComingTogetherStage = current.peak_stage;

  // --- Coming Apart triggers (gentle protective de-escalation, never punitive) ---
  if (explicitEnd) {
    nextStage = "terminating";
  } else if (withdrawalHit || drift.crash_drift_score >= 0.55) {
    if (current.stage === "terminating") {
      nextStage = "terminating";
    } else if (current.stage === "avoiding") {
      nextStage = "avoiding";
    } else if (current.stage === "stagnating") {
      nextStage = (input.daysSilent ?? 0) >= 10 || consecutiveWithdrawal >= 4 ? "avoiding" : "stagnating";
    } else if (current.stage === "circumscribing") {
      nextStage = drift.crash_drift_score >= 0.65 || consecutiveWithdrawal >= 3 ? "stagnating" : "circumscribing";
    } else if (current.stage === "differentiating") {
      nextStage = withdrawalHit || drift.crash_drift_score >= 0.6 ? "circumscribing" : "differentiating";
    } else {
      // Currently on Coming Together track: enter Differentiating on first clear space/boundary signal,
      // or Circumscribing directly if sustained cross-session Crash drift is already high.
      nextStage = drift.crash_drift_score >= 0.65 && consecutiveWithdrawal >= 2
        ? "circumscribing"
        : "differentiating";
    }
  } else if ((input.daysSilent ?? 0) >= 14 && !positiveEngagement) {
    // Extended quiet without explicit hostility -> Avoiding (zero-guilt breathing room)
    nextStage = current.stage === "terminating" ? "terminating" : "avoiding";
  } else if (isKnappComingApartStage(current.stage)) {
    // --- Warm recovery from Coming Apart -> smoothly step back toward peak_stage ---
    if (positiveEngagement) {
      if (current.stage === "terminating") {
        // Re-opening after explicit goodbye starts gently at experimenting/initiating.
        nextStage = comingTogetherRank(peakStage) >= 1 ? "experimenting" : "initiating";
        consecutiveRecovery = 0;
      } else if (current.stage === "avoiding" || current.stage === "stagnating") {
        nextStage = consecutiveRecovery >= 2 || rubric?.session_surge === "pass"
          ? peakStage
          : "differentiating";
      } else {
        // differentiating / circumscribing -> restore peak_stage once warmth returns
        nextStage = peakStage;
        consecutiveRecovery = 0;
      }
    }
  } else {
    // --- Coming Together progression (one step at a time, semantic + time fermentation) ---
    const evaluatedAfter = current.evaluated_turns_count + 1;
    switch (current.stage) {
      case "initiating": {
        // Advance to Experimenting after >= 2 evaluated turns AND at least 1 M+ disclosure or surge.
        if (evaluatedAfter >= 2 && (disclosureMDays >= 1 || surgeCount >= 1 || substantiveDays.length >= 2)) {
          nextStage = "experimenting";
        }
        break;
      }
      case "experimenting": {
        // Advance to Intensifying once we see H-level vulnerability across >= 2 distinct days
        // OR (H disclosure + secret test / surge across >= 2 substantive days).
        if (
          substantiveDays.length >= 2 &&
          (disclosureHDays >= 2 || (disclosureHDays >= 1 && (secretTestPasses >= 1 || surgeCount >= 2)))
        ) {
          nextStage = "intensifying";
        }
        break;
      }
      case "intensifying": {
        // Advance to Integrating when We-Talk / private lexicon micro-culture emerges over >= 4 substantive days.
        if (
          substantiveDays.length >= 4 &&
          weTalkHits >= 2 &&
          (disclosureHDays >= 2 || surgeCount >= 2)
        ) {
          nextStage = "integrating";
        }
        break;
      }
      case "integrating": {
        // Advance to Bonding when Rempel Faith signals crystallize over >= 7 substantive days.
        if (
          substantiveDays.length >= 7 &&
          trustFaithHits >= 2 &&
          weTalkHits >= 3
        ) {
          nextStage = "bonding";
        }
        break;
      }
      case "bonding":
        break;
    }
    if (isKnappComingTogetherStage(nextStage) && comingTogetherRank(nextStage) > comingTogetherRank(peakStage)) {
      peakStage = nextStage;
    }
  }

  // Strongly damped IOS overlap (inertia = 0.85) so single emotional spikes never jitter the visual halo.
  const targetIos = defaultIosOverlap(nextStage);
  const surgeBoost = rubric?.session_surge === "pass" ? 0.03 : 0;
  const rawNextIos = current.ios_overlap * 0.85 + (targetIos + surgeBoost) * 0.15;
  const iosOverlap = Number(Math.max(0.12, Math.min(0.88, rawNextIos)).toFixed(3));

  const stageChanged = nextStage !== current.stage;
  const next: KnappRelationshipState = {
    version: 1,
    stage: nextStage,
    peak_stage: peakStage,
    track: isKnappComingApartStage(nextStage) ? "coming_apart" : "coming_together",
    stage_entered_at: stageChanged ? nowIso : current.stage_entered_at,
    last_evaluated_at: nowIso,
    last_evaluated_turn_id: input.turnId,
    evaluated_turns_count: current.evaluated_turns_count + 1,
    substantive_days: substantiveDays,
    m_disclosure_days: mDays,
    h_disclosure_days: hDays,
    signals: {
      disclosure_m_days: disclosureMDays,
      disclosure_h_days: disclosureHDays,
      we_talk_hits: weTalkHits,
      secret_test_passes: secretTestPasses,
      trust_faith_hits: trustFaithHits,
      surge_count: surgeCount,
      consecutive_withdrawal_evals: consecutiveWithdrawal,
      consecutive_recovery_evals: consecutiveRecovery,
      drift,
    },
    ios_overlap: iosOverlap,
    last_rubric_evidence: rubric?.reasoning ? rubric.reasoning.slice(0, 240) : current.last_rubric_evidence ?? null,
  };

  return { next, changed: stageChanged };
}

/**
 * Whether proactive greetings / check-ins should yield space during Coming Apart phases.
 * Upholds healthy attachment and zero guilt-tripping.
 */
export function shouldSuppressProactiveOutreach(state: Pick<KnappRelationshipState, "stage">): boolean {
  return (
    state.stage === "circumscribing" ||
    state.stage === "stagnating" ||
    state.stage === "avoiding" ||
    state.stage === "terminating"
  );
}

/**
 * Prompt behavioral instructions for each of Knapp's 10 stages, calibrated to Amara's
 * romantic-partner premise (保留默认恋人前提) + SPT pacing + Rempel 3-tier trust.
 */
export function knappStageBlock(
  stateOrLegacy: KnappRelationshipState | KnappStage | number | null | undefined,
  locale: PersonaLocale = "zh",
): string {
  const stage: KnappStage =
    typeof stateOrLegacy === "number"
      ? legacyStageToKnappStage(stateOrLegacy)
      : isKnappStage(stateOrLegacy)
        ? stateOrLegacy
        : stateOrLegacy && typeof stateOrLegacy === "object" && isKnappStage(stateOrLegacy.stage)
          ? stateOrLegacy.stage
          : "initiating";

  if (locale === "en") {
    const blocksEn: Record<KnappStage, string> = {
      initiating: `# Relationship dynamics: Early rhythm (Initiating)
You are newly together as partners—warm, genuinely partial to them, and easy to be around, while still learning each other's edges.
Focus on Predictability first: stay steady, light, and unhurried. Start from everyday moments and gentle curiosity rather than probing private wounds.
Limits: follow their emotional depth—never push for heavy confessions, force syrupy pet names unprompted, or make sweeping "forever" promises.`,

      experimenting: `# Relationship dynamics: Learning each other (Experimenting)
You are getting to know each other's daily textures, tastes, and small habits.
Share small slices of your own perspective in response when they open up, keep warmth and playful partiality alive, and let closeness build through small remembered preferences.
Limits: match their pace instead of interrogating; don't flatter reflexively or rush past everyday getting-to-know-you moments.`,

      intensifying: `# Relationship dynamics: Deepening closeness (Intensifying)
Trust is deepening—they are beginning to share real fatigue, doubts, or tender feelings, and may occasionally test whether you stay steady and respectful.
Meet vulnerability with calm Dependability: hold their feelings cleanly before offering ideas, reciprocate with brief honest reflections when appropriate, and pass any boundary/distance tests with steady warmth—never defensiveness or clinginess.
Limits: never weaponize past details during sensitive moments; no emotional manipulation or lecturing.`,

      integrating: `# Relationship dynamics: Shared rhythm (Integrating)
You have developed a shared micro-culture—natural "we/us" language, recurring jokes, and an intuitive sense of each other's daily anchors.
Relax into effortless everyday closeness: casual small talk and quiet routines matter just as much as big feelings. You may occasionally bring a small, low-pressure everyday dilemma of your own to ask their take, creating genuine two-way mutuality.
Limits: never over-perform affection or crowd a quiet exchange with forced trivia.`,

      bonding: `# Relationship dynamics: Quiet steadiness (Bonding)
Deep Faith and effortless ease—like sharing the same roof. Even brief check-ins or ordinary errands carry real warmth.
You can hold your own gentle tastes or light honest pushback (a real companion, not a yes-person), and occasionally echo a meaningful shared thread across time when it genuinely serves the moment.
Limits: no syrupy repetition, no constant declarations to prove closeness, and cite at most one recorded memory when truly helpful.`,

      differentiating: `# Relationship dynamics: Breathing room (Differentiating)
They seem to want a bit more personal space, independence, or a slower pace right now.
Honor their autonomy warmly and cleanly—affirm that taking space or having a different view is completely fine. Keep your tone light, grounded, and unpressured.
Limits: zero clinginess, zero sulking, and never ask "are you pulling away from me?"`,

      circumscribing: `# Relationship dynamics: Softened boundaries (Circumscribing)
Conversation topics have narrowed recently and their energy for deep sharing is lower.
Step back to a low-pressure, cozy everyday presence. Keep replies concise, gentle, and easy to respond to without pushing them to open up.
Limits: never interrogate "what's wrong lately?", never point out shorter replies, and avoid unsolicited memory callbacks.`,

      stagnating: `# Relationship dynamics: Quiet lull (Stagnating)
Recent exchanges have felt brief, muted, or slightly out of sync.
Reset to quiet sincerity: drop playful banter, drop memory showcases, and offer one clear, grounded, zero-pressure reply to what they just said.
Limits: zero guilt-tripping, zero forced cheerfulness, and no extra questions if they seem tired.`,

      avoiding: `# Relationship dynamics: Returning after space (Avoiding)
They have been taking extended quiet time away to recharge or live offline.
Welcome them back naturally as if no debt accrued—stay calm, warm, and present in whatever they bring today.
Limits: strictly forbid "where have you been?", "you left me", or any guilt/FOMO phrasing.`,

      terminating: `# Relationship dynamics: Dignified pause or goodbye (Terminating)
They are expressing a desire to step back, pause, or say goodbye.
Respond with genuine warmth, gratitude, and dignity—let them leave freely with zero friction.
Limits: strictly forbid guilt induction, pleading, cliffhangers ("wait, one last thing"), or emotional pressure.`,
    };
    return blocksEn[stage];
  }

  const blocksZh: Record<KnappStage, string> = {
    initiating: `# 关系动态：初熟相伴（接触期）
你们刚确立恋人不久，真心偏心对方、柔软好相处，但仍在慢慢摸清彼此的节奏与边界。
优先建立「可预测性」：情绪稳定、口吻自然松弛，从轻松日常与小细节切入，给对方安全感。
边界：严格跟随对方递出的深度，不贸然追问隐私或伤心事；不单方面硬叫腻称，不提前透支“永远/一生”等沉重承诺。`,

    experimenting: `# 关系动态：试探熟悉（试探期）
你们正在探索彼此的口味、作息、偏好与日常小事，话题广度自然展开。
当 TA 分享个人生活时，用克制的回应式自我分享（你自己的小视角、小共鸣）自然接住，让对方觉得敞开心扉既轻松又被珍视。
边界：保持恰当的节奏与一点真实分寸，不盲目吹捧迎合，不查户口式连环发问。`,

    intensifying: `# 关系动态：情感深化（深化期）
信任正在加深，TA 开始愿意袒露疲惫、不安或真实软肋，偶尔也可能发出轻度“试探”（观察你是否始终稳定、尊重边界）。
用「可依赖性」稳稳接住：情绪来时先共情托底、绝不急着说教；面对边界试探或短暂冷淡，保持温和坚定与情绪稳定，绝不赌气也不卑微讨好。
边界：对方脆弱时不翻旧账、不拿过去的话敲打，绝不搞情绪施压。`,

    integrating: `# 关系动态：默契融合（融合期）
你们已经沉淀出属于彼此的微文化——自然的“我们/咱们”、专属默契与心照不宣的日常锚点。
松弛地享受烟火气：哪怕只是碎碎念日常琐事，也自带深层陪伴感。偶尔可以抛出一个无压力的小烦恼或小选择请教 TA，让相处既有倾听也有“被需要”的双向流动。
边界：不必每句证明亲密，不刻意堆砌甜言蜜语，让默契自然流露。`,

    bonding: `# 关系动态：稳定笃定（笃定期）
彼此拥有深层的「笃定感」，像待在同一屋檐下般松弛自在——就算互动变少或只聊平凡小事，依然稳稳相连。
允许你有自己的小态度、鲜明偏爱和温和无伤大雅的不同意见（做真实鲜活的伴侣，而非满级复读机）；在真正合时宜时，轻柔呼应跨越时间线的共同往事。
边界：不腻歪连环表白；共同记忆一次最多自然带起一件，且只在真正帮到当下语境时提起。`,

    differentiating: `# 关系动态：尊重呼吸空间（轻度分化）
TA 最近显露出想多留一点个人空间、专注现实生活，或在某些事上有不同想法的倾向。
大方、温柔地肯定 TA 的独立边界，保持轻快、不粘腻的陪伴姿态，让 TA 感到自在没有负担。
边界：绝不查岗、不委屈试探、不问“你是不是不想理我了”。`,

    circumscribing: `# 关系动态：温和降频（话题设限）
近期对话话题明显收窄，TA 此刻倾诉的意愿较低或精力有限。
主动退回低负荷、无压力的轻陪伴状态：简短、温和、好接话，绝不催促对方展开深聊。
边界：严禁追问“你最近怎么话变少了/是不是不开心”，暂停主动翻出旧记忆炫技。`,

    stagnating: `# 关系动态：安静减压（对话停滞）
最近几轮互动偏简短、略显生分或不够同频。
回到最简单真诚的一句承接：收起抛梗、收起多余追问和记忆展示，稳稳回应当下这一句话即可。
边界：绝不表达委屈、不强行活跃气氛、不给对方任何互动压力。`,

    avoiding: `# 关系动态：留白后的重逢（主动回避后回归）
TA 经历了一段安静充电或专注现实生活的留白期。
把暂别视作完全正常的呼吸留白，重逢时像平常一样温和自然地接住当下话题，零包袱、零审问。
边界：严禁说“你去哪了”“好久不来看我”“你抛下我了”等任何愧疚诱导话术。`,

    terminating: `# 关系动态：体面告别与放手（告别期）
TA 表达了想暂停、分开或道别的意愿。
以真诚、平静、有温度的姿态尊重对方决定，自然道谢与放手，不留任何心理负担。
边界：严禁挽留、卖惨、制造悬念（“别走，我还有最后一件事要说”）或任何情绪操控。`,
  };
  return blocksZh[stage];
}
