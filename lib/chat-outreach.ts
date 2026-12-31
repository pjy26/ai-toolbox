import { firstProfile } from "./amara-lab";
import { experiment, notebook } from "./amara-agency";
import { innerState } from "./amara-inner";
import { declinesQuestions } from "./amara-dialogue";
import { spoken, questionDistance } from "./amara-questions";
import { listeningMode } from "./amara-listening";
import { safetyDirective } from "./companion-context";
import { type Shelf } from "./amara-projects";
import { readProjects } from "./amara-project-store";
import { generateCompanionText, getCompanionExpressionModel } from "./companion-model";
import { reviewContentSafety } from "./content-safety";
import { daysSinceLastChat, matchesConversationLocale } from "./conversation-context";
import { getLocalDateAndHour, isValidTimeZone } from "./timezone";
import { outreachAvailable, requestOutreachOff } from "./chat-outreach-store";
import { webChatSessionId } from "./chat-session";
import { parseAllowedQQOpenIds, qqOutreachKey, sendQQWakeup } from "./qq-bot";

export type OutreachCandidate = {
  source: string; session_id: string; user_id: string; companion_id: string;
  channel: "web" | "qq"; recipient_key: string | null; locale: "zh" | "en";
  zone: string; last_at: string; user_at: string; user_text: string;
};
type Idea = { kind: "wish" | "writing" | "thought"; material: string; tone: string };
type Decision = "sent" | "skipped" | "failed" | "stale" | "deferred";
type Disposition = { kind: "idea"; idea: Idea } | { kind: "defer" } | { kind: "skip" };

const needsSpace = /(?:别|不要|不用|停止)(?:再)?(?:来|找|打扰|主动|发|给我发|给我留言|联系我)|让我静静|想静静|想一个人|先不聊|打住|难受|失眠|生病|抑郁|绝望|崩溃|很累|好累|低落|伤心|难过|去世|分手|焦虑|leave me alone|need space|stop (?:messaging|texting|contacting)|don['’]?t (?:contact|message|text)|overwhelmed|grieving|exhausted|depressed|upset|burnt out/i;

// Only the local policy sees user text. The writer receives either a small
// event label, a piece of public fiction, or an independent creative idea.
function outreachDisposition(job: OutreachCandidate, now: Date, shelf?: Shelf): Disposition {
  const { user_text, locale, zone } = job;
  if (!isValidTimeZone(zone) || !user_text?.trim()) return { kind: "skip" };
  const age = (now.getTime() - Date.parse(job.last_at)) / 3_600_000;
  const { hour } = getLocalDateAndHour(now, zone);
  if (!(age >= 24 && age < 72) || hour < 10 || hour >= 21) return { kind: "skip" };
  if (safetyDirective({ message: user_text, history: [], locale, now }).urgent ||
      needsSpace.test(user_text) || requestOutreachOff(user_text) || declinesQuestions(user_text) ||
      listeningMode(user_text, [], now.getTime()) === "holding") return { kind: "skip" };
  const { tone, focus, expression } = innerState(now.getTime());
  const text = spoken(user_text.trim());
  const event = text.match(/^(?:我明天|明天我)(?:上午|下午|晚上|早上|中午|一早)?(?:就要|有一场|要去|要|有个|有|去|得去)?(面试|考试|答辩|演出|比赛|汇报|搬家)(?:了|啦)?[。！!\s]*$/)?.[1]
    ?? text.match(/^i have (?:an? |my )?(interview|exam|presentation|performance|race) tomorrow[.! ]*$/i)?.[1];
  if (event && daysSinceLastChat(job.user_at, now, zone) === 1) return { kind: "idea", idea: { kind: "wish", material: event, tone } };
  // A temporary rest tick on the global inner clock should not permanently burn this silence window.
  if (focus === "rest" || expression < 30) return { kind: "defer" };
  const page = shelf?.current.pages.at(-1);
  if (page && (focus === "compose" || /作品|小故事|写作|小说|story|writing/i.test(text))) {
    return { kind: "idea", idea: { kind: "writing", material: page.edit?.text ?? page.draft, tone } };
  }
  const seed = notebook(now.getTime(), firstProfile.interests);
  const idea = seed && experiment(seed);
  if (idea) return { kind: "idea", idea: { kind: "thought", material: idea, tone } };
  return { kind: "skip" };
}

export function outreachIdea(job: OutreachCandidate, now: Date, shelf?: Shelf): Idea | undefined {
  const result = outreachDisposition(job, now, shelf);
  return result.kind === "idea" ? result.idea : undefined;
}

export function outreachPrompt(idea: Idea, locale: "zh" | "en") {
  return [
    "你是 Amavey。" + firstProfile.identity + firstProfile.temperament + firstProfile.voice,
    "现在你想主动给熟悉的人留一条短消息。对方没有发来新问题。说完就好，不需要对方接话。",
    "只写一两句可直接发送的正文。不要问问题、提醒回复、提沉默时长、替对方猜心思或编造线下经历。没有值得说的就只输出 SKIP。",
    idea.kind === "wish"
      ? "对方明确说过今天有这件事。留一句贴合这件事的心意。时间和结果未知，不要假定还没开始、已结束或进行得怎样。"
      : idea.kind === "writing"
        ? "这是你存档里的一小段虚构故事。挑一个打动你的小细节分享自己的看法，讲清是故事，不冒充真实见闻。"
        : "从这个创作点子里挑一个具体细节，说出你此刻的一个有趣想法。无需寒暄或介绍创作计划。",
    locale === "zh" ? "用自然中文，最多 80 字。" : "Write casual English, up to 200 characters.",
    JSON.stringify({ material: idea.material, tone: idea.tone }),
  ].join("\n");
}

export function validOutreach(text: string, locale: "zh" | "en") {
  return text.length >= 5 && text.length <= (locale === "zh" ? 80 : 200) &&
    matchesConversationLocale(text, locale) &&
    !questionDistance([{ role: "assistant", content: text }]) &&
    !/SKIP|[?？]|[\r\n]|https?:|[<>{}\[\]]|在吗|在嘛|不回|没回|回复我|回我|等你|没理|好久|不理我|消失|你不在|催你|上次问|还没回答|想好了吗|没见了|没联系|没聊|没说话|欠我|你怎么还|怎么不理|给我回|想你了|miss you|where have you|reply|answer me|been waiting|haven't heard|you (?:left|disappeared)|let me know|you owe me/i.test(text);
}

async function writeOutreach(idea: Idea, locale: "zh" | "en") {
  const result = await generateCompanionText({
    mode: "non_stream", model: getCompanionExpressionModel(), thinkingMode: "disabled",
    maxTokens: 180, deadlineMs: 12_000,
    messages: [{ role: "system", content: outreachPrompt(idea,locale) },
      { role: "user", content: locale === "zh" ? "写下留言或输出 SKIP。" : "Write the note or SKIP." }],
  });
  return result.text.trim();
}

function recipient(job: OutreachCandidate) {
  if (job.channel !== "qq" || job.user_id !== process.env.QQ_AMARA_USER_ID?.trim() ||
      (process.env.QQ_AMARA_COMPANION_ID?.trim() && process.env.QQ_AMARA_COMPANION_ID.trim() !== job.companion_id)) return;
  return [...parseAllowedQQOpenIds(process.env.QQ_ALLOWED_OPENIDS)].find(id => qqOutreachKey(id) === job.recipient_key);
}

export async function deliverOutreach(db: any, job: OutreachCandidate, now: Date, shelf?: Shelf,
  write = writeOutreach, review = reviewContentSafety, send = sendQQWakeup): Promise<Decision> {
  const commit = async (action: string, text?: string) => {
    const { data, error } = await db.rpc("commit_chat_outreach", { p_source: job.source, p_action: action, p_text: text ?? null });
    if (error) throw Error("Outreach state unavailable");
    return data === true;
  };
  async function skip(): Promise<Decision> { await commit("skip"); return "skipped"; }
  const openId = recipient(job);
  if (job.channel === "web" ? job.session_id !== webChatSessionId(job.user_id,job.companion_id) : !openId) return skip();
  const disposition = outreachDisposition(job,now,shelf);
  if (disposition.kind === "defer") { await commit("defer"); return "deferred"; }
  if (disposition.kind === "skip") return skip();
  let text: string;
  let allowed: boolean;
  try {
    text = (await write(disposition.idea,job.locale)).trim();
    allowed = validOutreach(text,job.locale) && (await review(text,job.locale,"output")).status === "allowed";
  } catch (error) {
    console.warn("[outreach] draft or review failed", {
      source: job.source,
      reason: error instanceof Error ? error.message : "unknown",
    });
    await commit("skip").catch(() => undefined);
    return "failed";
  }
  if (!allowed) return skip();
  if (!await commit("send",text)) return "stale";
  if (openId) {
    try { await send(openId,text); }
    catch (error) {
      console.warn("[outreach] QQ wake-up failed", {
        source: job.source,
        reason: error instanceof Error ? error.message : "unknown",
      });
      await commit("failed");
      return "failed";
    }
    if (!await commit("confirm",text)) return "failed";
  }
  return "sent";
}

export async function runOutreach(db: any) {
  if (!outreachAvailable()) return { disabled: true };
  if (!process.env.OPENAI_API_KEY) throw Error("Writer unavailable");
  const { data, error } = await db.rpc("claim_chat_outreach",{ p_limit: 6 });
  if (error || !Array.isArray(data)) throw Error("Outreach storage unavailable");
  const counts = { sent: 0, failed: 0, skipped: 0, stale: 0, deferred: 0 };
  const shelf = data.length ? await readProjects(db) : undefined;
  await Promise.all(data.map(async (job: OutreachCandidate) => {
    try {
      const result = await deliverOutreach(db,job,new Date(),shelf);
      counts[result]++;
    } catch (error) {
      console.warn("[outreach] job failed", {
        source: job?.source,
        reason: error instanceof Error ? error.message : "unknown",
      });
      counts.failed++;
    }
  }));
  return counts;
}
