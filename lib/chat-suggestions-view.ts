export type ChatSuggestion = {
  id: string;
  text: string;
  dream_id?: string;
  letter_id?: string;
};

export type SuggestionLatchState = { latched: boolean };
export type SuggestionLatchAction = { type: "input" | "send" };

export const initialSuggestionLatch: SuggestionLatchState = { latched: false };

/** There is deliberately no reset action: this latch lasts for the mounted visit. */
export function suggestionLatchReducer(
  state: SuggestionLatchState,
  _action: SuggestionLatchAction,
): SuggestionLatchState {
  return state.latched ? state : { latched: true };
}

export function lastNonEmptyAssistantIsQuestion(
  messages: Array<{ role: "user" | "assistant"; content: string }>,
): boolean {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const content = messages[index].content.trim();
    if (!content) continue;
    return messages[index].role === "assistant" && /[?？]$/.test(content);
  }
  return false;
}

export function normalizeChatSuggestions(suggestions: ChatSuggestion[]): ChatSuggestion[] {
  const seen = new Set<string>();
  const normalized: ChatSuggestion[] = [];
  for (const suggestion of suggestions) {
    const id = suggestion.id.trim();
    const text = suggestion.text.trim();
    if (!id || !text || seen.has(id)) continue;
    seen.add(id);
    normalized.push({ ...suggestion, id, text });
    if (normalized.length === 3) break;
  }
  return normalized;
}

export function visibleChatSuggestions(options: {
  greetingPresent: boolean;
  latched: boolean;
  messages: Array<{ role: "user" | "assistant"; content: string }>;
  suggestions: ChatSuggestion[];
}): ChatSuggestion[] {
  if (options.greetingPresent || options.latched || lastNonEmptyAssistantIsQuestion(options.messages)) {
    return [];
  }
  return normalizeChatSuggestions(options.suggestions);
}
