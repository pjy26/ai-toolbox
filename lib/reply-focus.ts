import { CONVERSATION_GAP_MARKER_MS, type ConversationGapMessage, type ConversationLocale } from "./conversation-context";
import { isPureFillerMessage } from "./memory-retrieval";

type TitleKind = "song" | "book" | "film";
export type ReplyFocus = TitleKind | "question" | "greeting" | null;
const titleNames = { song: "歌名", book: "书名", film: "片名" };

// Only the immediately preceding turn can make a bare label an answer.
// Never interpolate the label or prior chat into a system instruction.
const titleRequests: Record<TitleKind, RegExp> = {
  song: /哪一?首(?!诗|词)|什么歌|歌(?:曲)?叫(?:什么|啥)|歌名(?:是什么|叫啥)|(?:what|which) (?:song|track)|(?:name|title) of (?:the|that) song/i,
  book: /哪一?本|什么书|书名(?:是什么|叫啥)|(?:what|which) book|(?:name|title) of (?:the|that) book/i,
  film: /哪一?部|什么电影|片名(?:是什么|叫啥)|(?:what|which) (?:movie|film)|(?:name|title) of (?:the|that) (?:movie|film)/i,
};

const factualQuestion = /(?:在哪(?:里|儿)?|去哪里找|怎么(?:找|打开|进去|设置|用)|几点|什么时候|多少钱|叫什么(?:名字)?|哪一?首|哪一?本|哪一?部)(?:呢|啊|呀|了|来着)?[？?。!！\s]*$|^(?:where(?:'s| is| are| can| do)?|when|what time|how (?:much|many|do|can))\b/i;
const selfReport = /^(?:我(?:有|是|也|觉得|感觉|最近|现在|好|很|想|不|在|没|被|跟|这|太|真|总|老|刚|今天|可能|其实)|最近|感觉|有点|心情|i(?:'m| am| have| feel| think| don't| forgot)\b)/iu;
const conversationalReply = /^(?:怎么|你(?:呢|说|怎么|觉得|在|来|知道|猜|能)|不知道|不记得|忘了|没听|没想好|没有|别|不说|不想|算了|换个|说点|先不|好呀|想听|说吧|继续|晚安|在吗|not sure|don't know|never mind)/iu;

export function resolveReplyFocus(message: string, history: ConversationGapMessage[], nowMs = Date.now()): ReplyFocus {
  const text = message.trim();
  if (/^(?:hi+|hey+|hello|嗨+|哈[喽啰罗]|你好(?:呀|啊)?|在吗)[。!！?？~～.\s]*$/iu.test(text)) return "greeting";
  if (factualQuestion.test(text)) return "question";
  const last = history.at(-1);
  if (last?.role !== "assistant" ||
      (last.created_at && !(nowMs - Date.parse(last.created_at) < CONVERSATION_GAP_MARKER_MS))) return null;

  const label = text.replace(/[。.!！~～\s]+$/u, "");
  if (!label || label.length > 40 || isPureFillerMessage(label) || /[，,。！？?!\n]|(?:吗|呢)$/u.test(label) ||
      selfReport.test(label) || conversationalReply.test(label)) return null;
  const prompt = last.content.trim().slice(-120);
  if (!/[?？]|告诉我|跟我(?:讲|说)|报个|叫什么|哪一?(?:首|本|部)|tell me/i.test(prompt) ||
      /想听(?:听)?我|我(?:来|想|可以)给你|want (?:me to|to hear)/i.test(prompt)) return null;
  // A second question can change what a short reply refers to.
  const request = prompt.replace(/[？?]+$/u, "").split(/[？?]/u).at(-1)!;
  if (/(?:^|[，。！\s])(?:歌名|书名|片名)(?:是|呢|叫啥)?$/.test(request) ||
      /(?:告诉我|报个|说说|讲讲)(?:这首歌的|这本书的|这部电影的)?(?:歌名|书名|片名)/.test(request)) {
    return request.includes("歌名") ? "song" : request.includes("书名") ? "book" : "film";
  }
  for (const kind of Object.keys(titleRequests) as TitleKind[]) {
    if (titleRequests[kind].test(request)) return kind;
  }
  return null;
}

export function replyFocusHint(focus: ReplyFocus, locale: ConversationLocale): string | null {
  if (!focus) return null;
  if (focus === "greeting") {
    return locale === "zh"
      ? "TA 只是来打个招呼。像见到喜欢的人那样随口回一句，不报时、不重提能力限制，也不用交代上一件事。"
      : "Give them the easy hello of someone glad to see them. Skip the clock, capability disclaimers and recap.";
  }
  if (focus === "question") {
    return locale === "zh"
      ? "先直接答 TA 问的事。追问时接回上一个具体对象。没把握就说清楚，不编答案，不反问动机。"
      : "Answer the actual question first. A follow-up keeps its last subject. Say what you don't know. Don't guess their motives.";
  }
  const title = titleNames[focus];
  return locale === "zh"
    ? "你刚问了" + title + "，这句短答优先按" + title + "理解。顺着作品聊，别把标题当作 TA 的自述或猜 TA 的经历。说说自己的第一反应就好，不熟就别编内容，不重复能力限制或再问一次。"
    : "You just asked for a " + focus + " title. Take this short answer as the title in context. React to the work or the name itself. Don't read it as a personal disclosure, invent details or turn it into another interview.";
}

// Detect only strong personal attributions. A reaction to a title or an
// unadorned "I don't know that one" does not have to mention its medium.
export function titleCorrection(focus: ReplyFocus, text: string, locale: ConversationLocale) {
  if (!focus || focus === "question" || focus === "greeting") return null;
  const projectsOntoUser =
    /(?:是说|你指|你说的?是).{0,8}自己|(?:我猜|我觉得|是不是|难道|看来)你.{0,10}(?:被|害怕|担心|怀疑|难受|受过|不安)/.test(text) ||
    /被谁|谁把你|谁这么说你|谁让你|给你贴标签|你是不是最近.{0,6}(?:心情不好|受伤|被人|遇到)|你这种情况|你可能患有/.test(text) ||
    /\b(?:are you (?:saying|feeling|afraid)|did someone (?:call|hurt) you|you (?:suffer from|might have|probably feel))\b/i.test(text);
  if (!projectsOntoUser) return null;
  const title = titleNames[focus];
  return {
    instruction: locale === "zh"
      ? "这次回答误把" + title + "当成了个人经历。重新接回你自己问的" + title + "，只说你自己的反应。"
      : "You misread the " + focus + " title as a disclosure. Return to the title you asked for and share your own reaction.",
    fallback: locale === "zh" ? "啊，原来这就是" + title + "。" : "Oh, that’s the title of the " + focus + ".",
  };
}
