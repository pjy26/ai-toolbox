import manifest from "../public/stickers/manifest.json";
import { isContentDeliveryRequest } from "./amara-dialogue";
import type { LabTurn } from "./amara-lab";
import { spoken } from "./amara-questions";
import { isUtilityTask } from "./amara-thinking";

export interface AmaraSticker {
  readonly id: string;
  readonly file: string;
  readonly label: Readonly<{ zh: string; en: string }>;
  readonly hint: Readonly<{ zh: string; en: string }>;
  readonly fallbackEmoji: string;
}

export interface ParsedReplySticker {
  text: string;
  sticker?: string;
}

const VALID_ID_RE = /^[a-z0-9][a-z0-9_-]{0,39}$/;
const VALID_FILE_RE = /^[a-z0-9][a-z0-9._-]{0,63}\.(?:png|webp|gif|jpe?g)$/i;

const STICKER_TAG_RE = /(?:\[|【)\s*sticker\s*[:：]\s*([a-z0-9_-]{1,64})\s*(?:\]|】)/gi;
const STICKER_TAG_LINE_RE = /^[ \t]*(?:\[|【)\s*sticker\s*[:：]\s*([a-z0-9_-]{1,64})\s*(?:\]|】)[ \t]*$/i;

const NO_STICKER_USER_PATTERN =
  /(?:只(?:需|要|用)?(?:回(?:复|答)?|答|输出|返回|给|发|说)(?:纯)?(?:文字|文本)|纯文字(?:回复|回答|输出)?|(?:^|[，,。！!？?\s])(?:请|你|直接)?只(?:需|要|用)?(?:回复|回答|输出|返回)(?:一[个句行]|这[个句]|下面|上面|以下|以上|[\s:："'“「])|原样输出|逐字|(?:不要|不用|别|不发|不带|去掉|关掉|别再?发).{0,8}(?:表情包?|贴纸|颜文字|emoji|sticker)|\b(?:only (?:say|reply|answer|output|return|text)|text only|no (?:stickers?|emojis?))\b)/i;

export const AMARA_STICKERS: readonly AmaraSticker[] = Object.freeze(
  (manifest.stickers as AmaraSticker[]).filter(
    (item) =>
      typeof item?.id === "string" &&
      VALID_ID_RE.test(item.id) &&
      typeof item?.file === "string" &&
      VALID_FILE_RE.test(item.file),
  ),
);

const BY_ID = new Map<string, AmaraSticker>(AMARA_STICKERS.map((item) => [item.id, item]));
const BY_FILE = new Map<string, AmaraSticker>(AMARA_STICKERS.map((item) => [item.file, item]));

export function isStickersEnabled(env: Record<string, string | undefined> = process.env): boolean {
  const flag = (env.AMARA_STICKER_ENABLED || "").trim().toLowerCase();
  return flag !== "0" && flag !== "false" && flag !== "off";
}

export function getAmaraSticker(id: string | null | undefined): AmaraSticker | undefined {
  if (typeof id !== "string") return undefined;
  return BY_ID.get(id.trim().toLowerCase());
}

export function getAmaraStickerByFile(file: string | null | undefined): AmaraSticker | undefined {
  if (typeof file !== "string") return undefined;
  return BY_FILE.get(file.trim());
}

export function stickerPublicPath(sticker: AmaraSticker): string {
  return `/stickers/${sticker.file}`;
}

export function stickerClientCatalog(): Record<string, { id: string; url: string; label: { zh: string; en: string } }> {
  const catalog: Record<string, { id: string; url: string; label: { zh: string; en: string } }> = {};
  for (const sticker of AMARA_STICKERS) {
    catalog[sticker.id] = {
      id: sticker.id,
      url: stickerPublicPath(sticker),
      label: { zh: sticker.label.zh, en: sticker.label.en },
    };
  }
  return catalog;
}

/**
 * Concise prompt guidance for Pro: 1 directive line + 1 structured catalog line.
 * Catalog line starts with `【` (zh) or `[` (en) so it stays counted as reference data.
 */
export function stickerPromptLines(
  locale: "zh" | "en",
  env: Record<string, string | undefined> = process.env,
): string[] {
  if (!isStickersEnabled(env) || !AMARA_STICKERS.length) return [];
  if (locale === "en") {
    const items = AMARA_STICKERS.map((s) => `${s.id}(${s.hint.en})`).join(", ");
    return [
      "In light moments or goodnights, you may occasionally use one understated emoji (like 🌙 or ✨) or let the little elephant courier Mamo leave one sticker at the end (like [sticker:mamo_hello] or [sticker:mamo_nap])—keep thoughtful or serious exchanges plain text.",
      `[Stickers] ${items}`,
    ];
  }
  const items = AMARA_STICKERS.map((s) => `${s.id}(${s.hint.zh})`).join("、");
  return [
    "轻松收尾或道晚安时，偶尔可以点缀一个克制的 emoji（如 🌙、✨），或让小象信使 Mamo 在句末递一张小贴纸（如 [sticker:mamo_hello] 或 [sticker:mamo_nap]）；深聊、谈正事或对方难过时用纯文字就好。",
    `【可用表情包】${items}`,
  ];
}

export function canHaveReplySticker(
  turn: Pick<LabTurn, "mode" | "user" | "dialogue" | "thinking" | "decision" | "listening">,
  locale: "zh" | "en",
  env: Record<string, string | undefined> = process.env,
): boolean {
  if (!isStickersEnabled(env) || !AMARA_STICKERS.length) return false;
  if (locale !== "zh" && locale !== "en") return false;
  if (turn.mode === "safety" || turn.dialogue?.style === "content" || isContentDeliveryRequest(turn.user)) return false;
  if (turn.mode === "stop" || turn.listening === "holding" || turn.decision?.cause === "distress") return false;
  if (turn.thinking?.planReason === "utility_task" || isUtilityTask(turn.user)) return false;
  const visible = spoken(turn.user);
  if (NO_STICKER_USER_PATTERN.test(visible) ||
      /(?:不要|不用|(?<!特)别|不想看)\s*(?:再|给我|发|用|看|提|\s){0,6}(?:mamo|小象)|\b(?:no|skip|don['’]t send|do not send) (?:a |the )?(?:mamo|elephant|stickers?|emojis?)\b/i.test(visible)) return false;
  return true;
}

/**
 * Strips all `[sticker:...]` tags from raw model output and extracts at most one
 * manifest-verified sticker ID. Untouched replies without tags keep exact whitespace.
 */
export function parseReplySticker(
  rawText: string,
  options: { allowSticker?: boolean } = {},
): ParsedReplySticker {
  if (!rawText) return { text: rawText };
  STICKER_TAG_RE.lastIndex = 0;
  if (!STICKER_TAG_RE.test(rawText)) return { text: rawText };

  const allow = options.allowSticker !== false;
  let picked: AmaraSticker | undefined;

  STICKER_TAG_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = STICKER_TAG_RE.exec(rawText)) !== null) {
    if (!allow || picked) continue;
    const candidate = getAmaraSticker(match[1]);
    if (candidate) picked = candidate;
  }

  // Remove tag-only lines cleanly without disturbing intentional paragraph breaks elsewhere.
  const lines = rawText.split(/\r?\n/);
  const cleanedLines: string[] = [];
  for (const line of lines) {
    if (STICKER_TAG_LINE_RE.test(line)) continue;
    STICKER_TAG_RE.lastIndex = 0;
    if (!STICKER_TAG_RE.test(line)) {
      cleanedLines.push(line);
      continue;
    }
    const hadLeadingSpace = /^[ \t]/.test(line);
    const stripped = line
      .replace(STICKER_TAG_RE, " ")
      .replace(/[ \t]{2,}/g, " ")
      .replace(/[ \t]+([，。！？；：,.!?;:])/g, "$1")
      .replace(/^[ \t]+/, (m) => (hadLeadingSpace ? m : ""))
      .trimEnd();
    if (stripped.trim()) cleanedLines.push(stripped);
  }

  let text = cleanedLines.join("\n").replace(/^(?:[ \t]*\n)+/, "").replace(/(?:\n[ \t]*)+$/, "").trimEnd();
  if (!text.trim() && picked) {
    text = picked.fallbackEmoji;
  }
  return picked ? { text, sticker: picked.id } : { text };
}
