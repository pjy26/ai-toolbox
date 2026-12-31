import type { ChatMessage } from "./companion-context";
import { questionDistance, spoken } from "./amara-questions";
import { getLocalDate, getZonedParts, normalizeTimeZone } from "./timezone";

const HOUR = 3_600_000;
export const TOPIC_BREAK_MS = 6 * HOUR;
export const PROACTIVE_BREAK_MS = 24 * HOUR;
export type ConversationClock = ReturnType<typeof conversationTime>["clock"];

export function memoryLocalDate(at: string, zone?: string) {
  const date = new Date(at);
  return Number.isFinite(date.getTime()) ? getLocalDate(date, zone || "UTC") : undefined;
}

function stamp(ms: number, zone: string) {
  const { year, month, day, hour, minute } = getZonedParts(new Date(ms), zone);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${year}-${pad(month)}-${pad(day)} ${pad(hour)}:${pad(minute)}`;
}

// A past date alone says nothing about whom the user was talking to.
// Require a reference to our conversation, not "昨天我问了老板" or "昨天我提车了".
function refersToConversation(s: string) {
  return /(?:上次|上回|之前|前几天|那天|昨天|刚才|先前)(?:你(?:跟我|和我)?|我们|我俩|咱们|我(?:跟你|和你|向你))(?:还|最后|没|一起)?(?:说|聊|问|提到|提过|讲|答|写|选|讨论)/.test(s)
    || /(?:上次|上回|之前|前几天|那天|昨天|刚才|先前)(?:我(?:问|告诉)你|问我|(?:我|你|我们)?(?:说|问|聊|讲|提到|讨论)(?:过)?的|的?(?:话题|问题))/.test(s)
    || /(?:接着|继续|回到|说回).{0,8}(?:上次|上回|之前|那天|那个|刚才|上个话题)|上个问题|聊到哪|你问我的/.test(s)
    || /\b(?:last time (?:you asked|we (?:spoke|talked|discussed))|(?:we|you|i) (?:talk|speak|discuss|say|ask|mention)(?: about)? last time|pick up where we left off|back to (?:your|our|that)|you asked me|what were we talking about)\b/i.test(s);
}

// A greeting, an acknowledgement or a bare "why" after days away is ambiguous.
// An explicit reference or a concrete answer to a choice can reopen the exchange.
export function resumesTopic(text: string, previous: ChatMessage, acrossNote = false) {
  const s = spoken(text.trim());
  if (/换个?话题|说点别的|聊点别的|别再?提|不想(?:再)?聊|先不聊|不说这个|算了|change the subject|drop it/i.test(s)) return false;
  if (/^(?:那[，, ]*)?(?:继续(?:说|讲|聊|写)?|接着(?:说|聊|写|讲)|然后呢|后来呢|展开说说|go on|keep going|continue|tell me more|what happened next)[呢吧呀啊。!！?？,.~\s]*$/i.test(s)) return !acrossNote;
  if ((previous.proactive || acrossNote) && /(?:你的?那条留言|你的留言|你发的|你写的|这段故事|那条消息|^刚看到[了。！!~\s]*$|your (?:note|message|story))/i.test(s)) return !acrossNote;
  if (refersToConversation(s) && (!acrossNote || /问|选|聊|话题|asked|talked|discussed/i.test(s))) return true;
  if (!questionDistance([previous])) return false;
  if (/^(?:(?:我|那我|还是|就|我还是)?(?:选|要|挑)?第[一二三四五六七八九十\d]+个|前者|后者|(?:我(?:还是)?选|就选)[A-D]|(?:the )?(?:first|second|third) one|option [a-d1-9])[吧呀啊了。!！?？,.\s]*$/i.test(s)) return true;
  // A substring of a question is not necessarily one of its options.
  const pick = /^(?:我选的是|我(?:还是|更喜欢)?选|就选|我更喜欢|i (?:pick|choose) )/i;
  if (!pick.test(s) && !/还是|或者|选|挑|哪[个种一]|、|\b(?:or|choose|pick)\b/i.test(previous.content)) return false;
  const option = s.toLowerCase().replace(pick, "").replace(/[吧呀啊了。!！?？,.\s]+$/, "");
  if (/^(?:为什么|为啥|怎么样|怎么|什么|今天|明天|昨天|你好|早安|我来了|在吗|还好|还行|不知道|可以|好啊|没事|没什么|why|what|how|ok|fine|hey|hello|thanks|yes|no)$/i.test(option)) return false;
  return option.length >= 2 && option.length <= 24 && previous.content.toLowerCase().includes(option);
}

export function conversationTime(
  timeline: ChatMessage[], user: string, now: Date, timezone?: string,
) {
  const zone = normalizeTimeZone(timezone);
  const ms = now.getTime();
  const previous = timeline.at(-1);
  const lastUser = Date.parse(timeline.findLast(m => m.role === "user")?.created_at || "");
  const before = Date.parse(previous?.created_at || "");
  const elapsed = ms - before;
  // The first reply after a standalone note may answer the earlier question.
  // Use the same choice on later turns, without injecting two assistant turns.
  const source = timeline.filter((message, i) => {
    if (!message.proactive || timeline[i - 1]?.role !== "assistant") return true;
    const reply = timeline[i + 1]?.content ?? user;
    return !resumesTopic(reply, timeline[i - 1], true);
  });
  let start = 0;
  let resumed = false;
  // Inspect every boundary, not just the last one. Otherwise the old question
  // silently returns on the second message of the new conversation.
  for (let i = source.length - 1; i >= 0; i--) {
    const last = source[i];
    const next = source[i + 1];
    if (last.role !== "assistant") continue;
    const end = Date.parse(last.created_at || "");
    const nextAt = next ? Date.parse(next.created_at || "") : ms;
    if (next?.proactive) { start = i + 1; break; }
    const breakMs = last.proactive ? PROACTIVE_BREAK_MS : TOPIC_BREAK_MS;
    if (!(nextAt - end >= breakMs)) continue;
    // A simple hello may precede the actual request to pick up an earlier topic,
    // and that resumed thread must stay active across later turns in this exchange.
    const helloOnly = next &&
      /^(?:你好|早安?|在吗|哈[啰喽]|我回来了|好久不见|嗨|hi|hello|hey)[呀啊啦~。!！?？.\s]*$/i.test(next.content.trim());
    const followAfterHello = helloOnly && source[i + 2]?.role === "assistant"
      ? (i === source.length - 3 ? user : source[i + 3]?.role === "user" ? source[i + 3].content : undefined)
      : undefined;
    if (!resumed && (resumesTopic(next?.content ?? user, last) ||
        (followAfterHello !== undefined && resumesTopic(followAfterHello, last)))) {
      resumed = true;
      continue;
    }
    start = i + 1;
    break;
  }
  const history = source.slice(start);
  const fresh = !!previous && !history.length;
  const current = stamp(ms, zone);
  const prior = elapsed >= 0 ? stamp(before, zone) : undefined;
  const times = history.flatMap((m, index) => {
    if (m.role !== "user" && !m.proactive) return [];
    const sent = Date.parse(m.created_at || "");
    if (!(sent <= ms)) return [];
    return [String(index + 1) + (m.proactive ? "（我主动留言）" : "") + " " + stamp(sent, zone)];
  });
  const clock = {
    当前当地时间: current, 时区: zone,
    星期: "周" + "日一二三四五六"[new Date(current.slice(0,10)).getUTCDay()],
    ...(lastUser <= ms && { 对方上次发言: stamp(lastUser,zone) }),
    ...(prior && { 上条消息: prior, 相隔分钟: Math.floor(elapsed / 60_000),
      相隔自然日: (Date.parse(current.slice(0,10)) - Date.parse(prior.slice(0,10))) / 86400000 }),
    ...(times.length && { 历史消息序号和当地时间: times }),
    ...(fresh && { 对话: "已隔了一段时间，从这句重新开始。旧问句和邀约已经放下，不追问、不催答、不揣测离开的原因。" }),
    ...(resumed && { 接续: "对方接回了早先的对话，旧话里的今天和明天按当时的日期理解。" }),
    ...(elapsed >= HOUR / 2 && !fresh && !resumed && { 间隔: "话题可能已变，跟随新话题，之前的问句无需补答。" }),
  };
  return { history, fresh, resumed, clock, hasBoundary: start > 0 };
}
