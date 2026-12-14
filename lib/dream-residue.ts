import { cosineSimilarity, parseVector } from "@/lib/dream-materials";
import { embedText } from "@/lib/embedding";

export const DREAM_MORNING_RESIDUE_TTL_MS = 24 * 60 * 60 * 1000;
export const DREAM_SYMBOL_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
export const DREAM_CATALOG_MENTION_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
export const DREAM_SYMBOL_COSINE_THRESHOLD = 0.85;

const DREAM_MENTION_PATTERN =
  /做梦|梦境|梦里|那个梦|昨晚的梦|你的梦|梦到|\b(?:dream|dreamed|dreaming|dreamt|nightmare)\b/i;

export interface DreamCognitiveRow {
  id: string;
  local_date: string | null;
  title: string | null;
  content?: string | null;
  emotional_theme: string | null;
  core_emotion: string | null;
  key_symbols: string[] | null;
  subconscious_shift: string | null;
  generated_at: string | null;
  created_at: string | null;
  engaged_at: string | null;
  symbol_embedding?: unknown;
}

export interface DreamResidueSelection {
  morningResidue: {
    id: string;
    localDate: string | null;
    coreEmotion: string | null;
    subconsciousShift: string | null;
    keySymbols: string[];
  } | null;
  symbolEcho: {
    id: string;
    localDate: string | null;
    title: string | null;
    coreEmotion: string | null;
    matchedSymbol: string | null;
    keySymbols: string[];
  } | null;
  recentDreamCatalog?: Array<{
    id: string;
    localDate: string | null;
    title: string | null;
    keySymbols: string[];
    excerpt: string;
  }>;
}

export function buildDreamSymbolText(dream: {
  title?: string | null;
  core_emotion?: string | null;
  key_symbols?: string[] | null;
}): string {
  const symbols = Array.isArray(dream.key_symbols)
    ? dream.key_symbols.map((s) => s.trim()).filter(Boolean)
    : [];
  return [symbols.join("、"), dream.title?.trim() || "", dream.core_emotion?.trim() || ""]
    .filter(Boolean)
    .join(" · ")
    .slice(0, 200);
}

function dreamTimestampMs(dream: Pick<DreamCognitiveRow, "generated_at" | "created_at">): number {
  const raw = dream.generated_at || dream.created_at || "";
  return Date.parse(raw);
}

/**
 * Pure 3-tier dream cognitive selector:
 * - Tier 1 (Morning Residue, <= 24h): compact core_emotion + subconscious_shift (~30-50 tokens).
 * - Tier 2 (Symbol Easter Egg, <= 30d & user-engaged): triggered ONLY when user's message
 *   directly hits a dream symbol OR clears the strict >= 0.85 cosine threshold.
 * - Tier 3 (Deep Archive, > 30d or unengaged > 24h): never enters chat context (0 tokens).
 */
export function selectDreamCognitiveResidue({
  dreams,
  message,
  messageEmbedding,
  now = new Date(),
  excludeDreamId = null,
}: {
  dreams: DreamCognitiveRow[];
  message: string;
  messageEmbedding: number[] | null;
  now?: Date;
  excludeDreamId?: string | null;
}): DreamResidueSelection {
  const nowMs = now.getTime();
  const normalizedMsg = message.trim().toLowerCase();

  const eligible = dreams
    .filter((d) => d.id !== excludeDreamId)
    .sort((a, b) => dreamTimestampMs(b) - dreamTimestampMs(a));

  // Tier 1: Morning residue — strictly <= 24h old, compact cognitive cues only (never full prose!).
  let morningResidue: DreamResidueSelection["morningResidue"] = null;
  const newest = eligible[0];
  if (newest) {
    const ts = dreamTimestampMs(newest);
    const hasResidue = Boolean(newest.core_emotion?.trim() || newest.subconscious_shift?.trim());
    if (hasResidue && Number.isFinite(ts) && nowMs - ts >= 0 && nowMs - ts <= DREAM_MORNING_RESIDUE_TTL_MS) {
      morningResidue = {
        id: newest.id,
        localDate: newest.local_date || null,
        coreEmotion: newest.core_emotion?.trim() || newest.emotional_theme?.trim() || null,
        subconsciousShift: newest.subconscious_shift?.trim() || null,
        keySymbols: Array.isArray(newest.key_symbols)
          ? newest.key_symbols.map((s) => s.trim()).filter(Boolean).slice(0, 3)
          : [],
      };
    }
  }

  // Tier 2: Engaged symbol easter egg — strictly engaged_at != null AND <= 30 days old.
  let symbolEcho: DreamResidueSelection["symbolEcho"] = null;
  if (normalizedMsg.length >= 2) {
    let bestScore = -1;
    for (const dream of eligible) {
      if (morningResidue && dream.id === morningResidue.id) continue;
      if (!dream.engaged_at) continue;
      const ts = dreamTimestampMs(dream);
      if (!Number.isFinite(ts) || nowMs - ts > DREAM_SYMBOL_WINDOW_MS) continue;

      const symbols = Array.isArray(dream.key_symbols)
        ? dream.key_symbols.map((s) => s.trim()).filter(Boolean).slice(0, 3)
        : [];
      if (symbols.length === 0) continue;

      // Exact concrete symbol mention (at least 2 CJK chars or 4 latin chars to avoid accidental hits).
      const directHit = symbols.find((sym) => {
        const lower = sym.toLowerCase();
        const isCjk = /[\u4e00-\u9fff]/.test(lower);
        const minLen = isCjk ? 2 : 4;
        return lower.length >= minLen && normalizedMsg.includes(lower);
      });

      let score = directHit ? 1.0 : -1;
      if (!directHit && messageEmbedding) {
        const symVec = parseVector(dream.symbol_embedding);
        const sim = symVec ? cosineSimilarity(messageEmbedding, symVec) : null;
        if (sim !== null && sim >= DREAM_SYMBOL_COSINE_THRESHOLD) {
          score = sim;
        }
      }

      if (score > bestScore) {
        bestScore = score;
        symbolEcho = {
          id: dream.id,
          localDate: dream.local_date || null,
          title: dream.title?.trim() || null,
          coreEmotion: dream.core_emotion?.trim() || dream.emotional_theme?.trim() || null,
          matchedSymbol: directHit || null,
          keySymbols: symbols,
        };
      }
    }
  }

  // Tier 2.5: When the user explicitly asks about dreaming or a specific dream detail,
  // include compact recent dream catalog summaries (<= 7d, up to 3) even if unengaged,
  // so Amara owns her Dream Vault entries coherently instead of claiming "I didn't dream".
  const recentDreamCatalog: NonNullable<DreamResidueSelection["recentDreamCatalog"]> = [];
  if (DREAM_MENTION_PATTERN.test(message)) {
    for (const dream of eligible) {
      if (recentDreamCatalog.length >= 3) break;
      const ts = dreamTimestampMs(dream);
      if (!Number.isFinite(ts) || nowMs - ts < 0 || nowMs - ts > DREAM_CATALOG_MENTION_WINDOW_MS) continue;
      const symbols = Array.isArray(dream.key_symbols)
        ? dream.key_symbols.map((s) => s.trim()).filter(Boolean).slice(0, 3)
        : [];
      const excerpt = typeof dream.content === "string"
        ? dream.content.replace(/\s+/g, " ").trim().slice(0, 140)
        : "";
      if (!dream.title && !excerpt && symbols.length === 0) continue;
      recentDreamCatalog.push({
        id: dream.id,
        localDate: dream.local_date || null,
        title: dream.title?.trim() || null,
        keySymbols: symbols,
        excerpt,
      });
    }
  }

  return {
    morningResidue,
    symbolEcho,
    ...(recentDreamCatalog.length > 0 ? { recentDreamCatalog } : {}),
  };
}

/** Formats selected cognitive residue into compact, low-token content for XML isolation. */
export function formatDreamResidueContent(
  selection: DreamResidueSelection,
  locale: "en" | "zh",
): string {
  const parts: string[] = [];

  if (selection.morningResidue) {
    const m = selection.morningResidue;
    if (locale === "zh") {
      const lines = [
        m.coreEmotion ? `晨间情绪余韵：${m.coreEmotion}` : "",
        m.subconsciousShift ? `潜意识语气倾向：${m.subconsciousShift}` : "",
        m.keySymbols.length > 0 ? `梦中意象：${m.keySymbols.join("、")}` : "",
      ].filter(Boolean);
      if (lines.length > 0) parts.push(lines.join("\n"));
    } else {
      const lines = [
        m.coreEmotion ? `Morning emotional residue: ${m.coreEmotion}` : "",
        m.subconsciousShift ? `Subconscious tone cue: ${m.subconsciousShift}` : "",
        m.keySymbols.length > 0 ? `Dream symbols: ${m.keySymbols.join(", ")}` : "",
      ].filter(Boolean);
      if (lines.length > 0) parts.push(lines.join("\n"));
    }
  }

  if (selection.symbolEcho) {
    const s = selection.symbolEcho;
    if (locale === "zh") {
      parts.push(
        `被唤起的旧梦意象彩蛋（${s.localDate || "不久前"}${s.title ? ` · 《${s.title}》` : ""}）：核心意象「${s.keySymbols.join("、")}」${s.coreEmotion ? `，当时情绪底色是「${s.coreEmotion}」` : ""}。仅当对方话题自然契合时轻柔呼应。`,
      );
    } else {
      parts.push(
        `Triggered past dream symbol (${s.localDate || "recently"}${s.title ? ` · "${s.title}"` : ""}): symbols [${s.keySymbols.join(", ")}]${s.coreEmotion ? `, mood "${s.coreEmotion}"` : ""}. Echo lightly only if it fits naturally.`,
      );
    }
  }

  if (selection.recentDreamCatalog && selection.recentDreamCatalog.length > 0) {
    const lines = selection.recentDreamCatalog.map((d) => {
      const head = `${d.localDate || ""}${d.title ? ` 《${d.title}》` : ""}`.trim();
      const sym = d.keySymbols.length > 0 ? ` [${d.keySymbols.join("、")}]` : "";
      const body = d.excerpt ? `：${d.excerpt}` : "";
      return `- ${head}${sym}${body}`;
    });
    parts.push(
      locale === "zh"
        ? `近期梦境馆存档（供被问起时认领，属于 AI 想象创作而非生理睡眠）：\n${lines.join("\n")}`
        : `Recent Dream Vault entries (imaginative notes to own warmly if asked, not literal biological sleep):\n${lines.join("\n")}`,
    );
  }

  return parts.join("\n\n");
}

/**
 * Loads Tier 1 (24h morning residue) + Tier 2 (30d user-engaged symbol easter eggs)
 * for a chat turn. Silently returns "" if Plus is inactive or cognitive columns are not yet migrated.
 */
export async function loadDreamResidueForChat({
  supabase,
  companionId,
  message,
  locale,
  excludeDreamId = null,
  now = new Date(),
}: {
  supabase: any;
  companionId: string;
  message: string;
  locale: "en" | "zh";
  excludeDreamId?: string | null;
  now?: Date;
}): Promise<string> {
  const cutoffIso = new Date(now.getTime() - DREAM_SYMBOL_WINDOW_MS).toISOString();
  const { data, error } = await supabase
    .from("dream_entries")
    .select(
      "id, local_date, title, content, emotional_theme, core_emotion, key_symbols, subconscious_shift, generated_at, created_at, engaged_at, symbol_embedding",
    )
    .eq("companion_id", companionId)
    .eq("status", "published")
    .gte("created_at", cutoffIso)
    .order("created_at", { ascending: false })
    .limit(15);

  if (error || !Array.isArray(data) || data.length === 0) {
    return "";
  }

  const rows = data as DreamCognitiveRow[];
  const hasEngagedWithVector = rows.some(
    (row) => row.id !== excludeDreamId && Boolean(row.engaged_at) && Boolean(row.symbol_embedding),
  );
  // Only spend an embedding call if there is at least one engaged dream with a stored symbol vector
  // AND the user's message isn't tiny filler.
  const messageEmbedding =
    hasEngagedWithVector && message.trim().length >= 4
      ? await embedText(message.trim(), 1500).catch(() => null)
      : null;

  const selection = selectDreamCognitiveResidue({
    dreams: rows,
    message,
    messageEmbedding,
    now,
    excludeDreamId,
  });

  return formatDreamResidueContent(selection, locale);
}

/**
 * Engagement Upgrade Switch:
 * Marks a Dream as user-engaged when the user opens & discusses it in chat,
 * and computes its compact symbol_embedding so it graduates into Tier 2 (30-day symbol RAG).
 */
export async function markDreamEngaged(
  admin: any,
  dreamId: string,
  companionId: string,
  dream: {
    title?: string | null;
    core_emotion?: string | null;
    key_symbols?: string[] | null;
  },
): Promise<void> {
  try {
    const symbolText = buildDreamSymbolText(dream);
    const vec = symbolText ? await embedText(symbolText, 2000).catch(() => null) : null;
    const payload: Record<string, unknown> = {
      engaged_at: new Date().toISOString(),
    };
    if (vec?.length === 1024) {
      payload.symbol_embedding = JSON.stringify(vec);
    }
    await admin
      .from("dream_entries")
      .update(payload)
      .eq("id", dreamId)
      .eq("companion_id", companionId)
      .eq("status", "published");
  } catch {
    // Silent fallback if cognitive columns aren't migrated yet or embedding times out.
  }
}
