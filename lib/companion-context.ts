import { CHAT_PERSONA } from "./chat-persona";
import {
  buildActiveSafetyTurnDirective,
  buildIndependentSafetyGuardPrompt,
  isUngroundedBeliefMessage,
  resolveCrisisState,
} from "./safety-policy";

type ChatMessage = { role: "user" | "assistant"; content: string; created_at?: string };
type SavedMessage = ChatMessage & { session_id: string };
type TurnPair = { question: SavedMessage | null; answer: SavedMessage | null };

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
}): Promise<ChatMessage[]> {
  const { userId, companionId, sessionId, turnId, lease, ephemeral } = scope;
  const { data: turn, error: claimError } = await admin.from("chat_turns")
    .update({ allow_memory: false })
    .eq("id", turnId)
    .eq("user_id", userId)
    .eq("companion_id", companionId)
    .eq("session_id", sessionId)
    .eq("request_lease", lease)
    .eq("is_ephemeral", ephemeral)
    .is("assistant_message_id", null)
    .select("created_at")
    .single();
  if (claimError || !turn?.created_at) throw Error("Could not isolate this turn");

  // The old turn_history RPC spans every session. Limit both sides of each
  // completed pair to this session, and don't include failed or excluded turns.
  const { data, error } = await admin.from("chat_turns")
    .select("question:chat_messages!user_message_id(session_id,role,content,created_at),answer:chat_messages!assistant_message_id(session_id,role,content,created_at)")
    .eq("user_id", userId)
    .eq("companion_id", companionId)
    .eq("session_id", sessionId)
    .eq("excluded", false)
    .eq("is_ephemeral", ephemeral)
    .not("assistant_message_id", "is", null)
    .lt("created_at", turn.created_at)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(HISTORY_TURNS);
  if (error || !Array.isArray(data)) throw Error("History unavailable");

  return (data as TurnPair[]).reverse().flatMap(({ question, answer }) => {
    if (question?.session_id !== sessionId || answer?.session_id !== sessionId ||
        question.role !== "user" || answer.role !== "assistant" ||
        !question.content?.trim() || !answer.content?.trim()) return [];
    return [question, answer];
  });
}

export function buildCompanionMessages({
  message, history, locale, now = new Date(),
}: {
  message: string;
  history: ChatMessage[];
  locale: "zh" | "en";
  now?: Date;
}) {
  const recent = history.slice(-HISTORY_TURNS * 2).filter(
    (item) => (item.role === "user" || item.role === "assistant") && item.content.trim(),
  );
  const crisis = resolveCrisisState(message, recent, now);
  const urgent = buildActiveSafetyTurnDirective({
    locale,
    crisisMode: crisis.active,
    crisisConfirmedRegion: crisis.userConfirmedRegion,
    ungroundedBeliefMode: isUngroundedBeliefMessage(message),
  });
  // Safety-sensitive turns omit the entire social persona, including teasing and flirtation.
  const system = [buildIndependentSafetyGuardPrompt(locale), urgent || CHAT_PERSONA[locale]].join("\n\n");
  return [
    { role: "system" as const, content: system },
    ...recent.map(({ role, content }) => ({ role, content })),
    { role: "user" as const, content: message },
  ];
}
