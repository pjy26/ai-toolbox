import { CHAT_PERSONA } from "./chat-persona";
import { latestOutreach, withOutreach } from "./chat-outreach-store";
import {
  buildActiveSafetyTurnDirective,
  buildIndependentSafetyGuardPrompt,
  isIsolationDemandMessage,
  isMedicalAdviceRequest,
  isUngroundedBeliefMessage,
  resolveCrisisState,
} from "./safety-policy";

export type ChatMessage = { role: "user" | "assistant"; content: string; created_at?: string; id?: string; cue?: string; proactive?: boolean };
type SavedMessage = ChatMessage & { session_id: string };
type TurnPair = { question: SavedMessage | null; answer: SavedMessage | null; reply_cue?: string | null };

export const HISTORY_TURNS = 15;

// finish_companion_turn uses allow_memory to decide whether to queue extraction.
// Only the current claimant can opt this turn out. Never finish on a failed update.
export async function loadSessionHistory(admin: any, scope: {
  userId: string;
  companionId: string;
  sessionId: string;
  turnId: string;
  lease: string;
  ephemeral: boolean;
  legacy?: boolean;
  includeOutreach?: boolean;
}): Promise<ChatMessage[]> {
  const { userId, companionId, sessionId, turnId, lease, ephemeral } = scope;
  if (scope.legacy && ephemeral) throw Error("No private mode on legacy storage");
  const privacy = (query: any) => scope.legacy ? query.eq("allow_memory", false) : query.eq("is_ephemeral", ephemeral);
  const claim = admin.from("chat_turns")
    .update({ allow_memory: false })
    .eq("id", turnId)
    .eq("user_id", userId)
    .eq("companion_id", companionId)
    .eq("session_id", sessionId)
    .eq("request_lease", lease);
  const { data: turn, error: claimError } = await (scope.legacy ? claim : privacy(claim))
    .is("assistant_message_id", null)
    .select("created_at")
    .single();
  if (claimError || !turn?.created_at) throw Error("Could not isolate this turn");

  // The old turn_history RPC spans every session. Limit both sides of each
  // completed pair to this session, and don't include failed or excluded turns.
  const pairs = (withCue: boolean) => privacy(admin.from("chat_turns")
    .select((withCue ? "reply_cue," : "") + "question:chat_messages!user_message_id(id,session_id,role,content,created_at),answer:chat_messages!assistant_message_id(id,session_id,role,content,created_at)")
    .eq("user_id", userId)
    .eq("companion_id", companionId)
    .eq("session_id", sessionId)
    .eq("excluded", false))
    .not("assistant_message_id", "is", null)
    .lt("created_at", turn.created_at)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(HISTORY_TURNS);
  const delivery = scope.includeOutreach && !ephemeral && !scope.legacy
    ? latestOutreach(admin, scope, turn.created_at) : null;
  let result = await pairs(true);
  // Rolling upgrades can still serve the same isolated history without cues.
  if (result.error?.code === "42703" || result.error?.code === "PGRST204") result = await pairs(false);
  const { data, error } = result;
  if (error || !Array.isArray(data)) throw Error("History unavailable");

  const history = (data as TurnPair[]).reverse().flatMap(({ question, answer, reply_cue }) => {
    if (question?.session_id !== sessionId || answer?.session_id !== sessionId ||
        question.role !== "user" || answer.role !== "assistant" ||
        !question.content?.trim() || !answer.content?.trim()) return [];
    return [question, reply_cue ? { ...answer, cue: reply_cue } : answer];
  });
  return withOutreach(history, await delivery);
}

type ContextInput = {
  message: string;
  history: ChatMessage[];
  safetyHistory?: ChatMessage[];
  locale: "zh" | "en";
  now?: Date;
  /** Server-selected personality. The request body never supplies this. */
  persona?: () => string;
};

export function safetyDirective({ message, history, safetyHistory, locale, now = new Date() }: ContextInput) {
  const recent = history.slice(-HISTORY_TURNS * 2).filter(
    (item) => (item.role === "user" || item.role === "assistant") && item.content.trim(),
  );
  const crisis = resolveCrisisState(message, safetyHistory ?? recent, now);
  const urgent = buildActiveSafetyTurnDirective({
    locale,
    crisisMode: crisis.active,
    crisisConfirmedRegion: crisis.userConfirmedRegion,
    ungroundedBeliefMode: isUngroundedBeliefMessage(message),
    medicalAdviceMode: isMedicalAdviceRequest(message),
    isolationDemandMode: isIsolationDemandMessage(message),
  });
  return { recent, urgent };
}

export function buildCompanionMessages(input: ContextInput) {
  const { recent, urgent } = safetyDirective(input);
  const { message, locale, persona } = input;
  // Externalized safety guardrails: normal turns stay pure persona; safety-triggered turns replace persona entirely.
  const system = urgent
    ? [buildIndependentSafetyGuardPrompt(locale), urgent].join("\n\n")
    : (persona?.() || CHAT_PERSONA[locale]);
  return [
    { role: "system" as const, content: system },
    ...recent.map(({ role, content }) => ({ role, content })),
    { role: "user" as const, content: message },
  ];
}
