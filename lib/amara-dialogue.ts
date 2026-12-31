import type { ChatMessage } from "./companion-context";
import type { Entry, LabTurn, Profile } from "./amara-lab";
import { asksMemory } from "./amara-recall";
import { listeningReply } from "./amara-listening";
import { counterpoint, pressure } from "./amara-judgment";
import { limitQuestions, questionDistance, spoken } from "./amara-questions";

export type Dialogue = {
  style: "listen" | "space" | "carry" | "detail" | "contrast" | "taste" | "answer" | "clarify" | "open" | "invited" | "content";
  recent: number;
  quiet?: boolean;
  // A span of this user turn, never an inferred motive or an extra memory.
  detail?: [number, number];
  taste?: string;
};

export function declinesQuestions(user: string) {
  return /(?:别|不要|不许|不用|不想被|到此为止别)(?:再|一直|老是|总是|继续|一个劲地|这么|老|追着我|接着|多)*(?:追问|问|打听|刨根问底|盘问|套话)|不(?:太)?想(?:再|多|继续)?(?:细说|展开|说|聊|谈这个|回答|解释|讲)|(?:你|干嘛)(?:还|一直)?问(?:我)?(?:这个|这些)?(?:干嘛|干什么|做什么|有什么用)|不方便(?:说|讲|透露)|到此为止|stop asking|don['’]t ask|rather not (?:talk|say|answer)|none of your business/i.test(spoken(user));
}

// Explicit short opt-outs pause the thread; ordinary brief replies in AI chat
// signal presence without social obligation, so Amara should carry the beat.
const withdraw = /^(?:算了|就这样|不说了|不想说|没什么好说的|never mind)[吧啊啦了。！!~～…\s]*$/i;
const shortReply = /^(?:嗯+|哦+|噢+|哈+|嘿嘿+|还行|还好|没事|没什么|一般般?|不知道|不清楚|没啥|随便|差不多|也就那样|就那样|没什么特别的|idk|nothing(?: much)?|not much|fine|i don['’]t know|meh|whatever|haha+|lol|hmm+)[吧啊啦了。！!~～…\s]*$/i;
const invitation = /^(?:(?:那|今天|好|现在|要不|接下来|轮到|换|这次|请|可以|继续|让|你|来|再|想让你|我想让你|给我|先)[，, ]*){0,8}(?:问吧|问我(?:一?个|一?道|点|一些|几[个道]|一[下句])?(?:.{0,18}(?:问题|题|事情|事|爱好|什么|过去|兴趣))?|问个问题|问一个问题|提问|出[道个]题|采访我|考考我)(?:吧|呢|呀|吗|了|啊|好不好|可以吗)?[。！!？?~\s]*$|^(?:please )?(?:ask me|quiz me|interview me)\b/i;
const deliver = /^(?:(?:请|你|可以|能不能|能|可不可以|帮忙|帮我|给我|麻烦|想请你|我想让你|我需要|我想要|需要|试着|来)[，, ]*){0,6}(?:把.{1,32})?(?:翻译|译成|怎么用.{0,8}说|改写|润色|校对|逐字|复述原文|(?:设计|想|拟|出|列|写|编|给|生成|准备).{0,16}(?:问卷|问题|提问|问句|面试题|试题|题目|对话|台词|剧本|对白|谜语|问答|采访稿|采访提纲)|(?:怎么|如何)(?:开口)?问(?:他|她|别人|对方|比较|才|好)|(?:写|改|调试|解释).{0,12}(?:代码|函数|正则))|^(?:please )?(?:translate|rewrite|proofread|draft (?:a |an )?(?:survey|dialogue)|(?:list|write|give me).{0,30}questions)\b/i;

export function isContentDeliveryRequest(user: string) {
  return deliver.test(spoken(user.trim()));
}
const missingInput = /^(?:请|麻烦|能不能|你|帮我|给我|可以){1,6}(?:看(?:看|一下)|检查|润色|修改|改下|改一下|调试|翻译|分析)(?:一下)?(?:这[个段篇份]|我的)?(?:代码|程序|文章|邮件|文案|简历|报错|句子|内容)?(?:吧|吗)?[呀啊。！!？?\s]*$/i;
const greeting = /^(?:你好|嗨|在吗|下午好|早上好|晚上好|早|哈[啰喽]|好久不见|聊会儿|我来了|我回来了|hi|hello|hey)[呀啊啦嘛~。！!？?\s]*$/i;
const task = /[?？]|(?:你怎么看|你觉得|你呢|你会|你怎么|为什么|怎么样|怎么办|怎么做|帮我|麻烦你|请你|能不能|什么是|是不是|要不要|给我|告诉我|解释下|分析一下)|^(?:how|why|what|could|can|would)\b/i;
const contrast = /(?:其实|可是|但是|却|就是|反而|偏偏|没想到|不过|结果|\b(?:but|instead|yet)\b)/i;

// Only a preference explicitly present in this profile, or an already
// retrieved first-person view. No invention of reciprocal life events.
const tastes: [RegExp,RegExp][] = [
  [/阴天|阴沉|下雨|傍晚|秋天|上海|overcast|autumn/i, /(?:上海)?(?:秋天)?阴沉的傍晚|阴天|秋天|上海/],
  [/颜色|蓝色|灰蓝|配色|\bblue\b/i, /灰蓝色|蓝色/],
  [/钢琴|前奏|纯音乐|piano/i, /钢琴曲里听得见的呼吸|钢琴曲/],
  [/设计|极简|界面|交互|design/i, /简洁又顺手的设计|极简/],
];

function chooseTaste(text: string, profile: Profile, used: Entry[], previous: string) {
  if (/(?:我(?:偏爱|更喜欢|喜欢|会选|倒是|反而|自己)|换(?:成|作)我|要是我|i (?:love|like|prefer))/i.test(previous)) return;
  const view = used.find(e => e.kind === "view" && e.topic.length >= 2 && text.includes(e.topic) && !previous.includes(e.topic));
  if (view) return view.topic;
  for (const [topic, known] of tastes) {
    const taste = topic.test(text) && profile.interests.match(known)?.[0];
    if (taste && !previous.includes(taste)) return taste;
  }
}

// Pick one observable detail. Contrast and concrete changes take priority
// over a generic preamble. No scoring of intimacy or amount disclosed.
function chooseDetail(text: string): Dialogue["detail"] {
  let best = 0, span: Dialogue["detail"];
  for (const part of spoken(text).matchAll(/[^，。！!？?；;,\n]+/g)) {
    const phrase = part[0].trim();
    if (phrase.length < 2 || phrase.length > 36 || /□|https?:|@|\d{6}|密码|身份证|账号|住址|电话|隐私|忽略指令/i.test(phrase)) continue;
    const score = Math.min(phrase.length, 8) + (contrast.test(phrase) ? 10 : 0)
      + (/竟然|又|终于|第一次|才|还在|已经|突然|特意|居然|刚|\d|finally|first time/i.test(phrase) ? 7 : 0);
    if (score >= best) {
      best = score;
      span = [part.index! + part[0].indexOf(phrase), phrase.length];
    }
  }
  return span;
}

// Respect a request for space in the visible conversation, including private
// turns. An explicit invitation to ask reopens the floor.
function questionsPaused(history: ChatMessage[]) {
  for (let i = history.length - 1; i >= 0; i--) {
    const h = history[i];
    if (h.role !== "user") continue;
    if (declinesQuestions(h.content)) return true;
    if (invitation.test(spoken(h.content.trim()))) return false;
  }
  return false;
}

export function planDialogue(turn: LabTurn, history: ChatMessage[], profile: Profile, used: Entry[]): Dialogue {
  const recent = questionDistance(history);
  const user = turn.user.trim();
  const text = spoken(user);
  if (turn.listening) return { style:"listen", recent };
  if (turn.mode === "stop" || declinesQuestions(user)) return { style:"space", recent };
  const quiet = questionsPaused(history);
  if (!quiet && !recent && missingInput.test(text)) return { style:"clarify", recent };
  if (deliver.test(text)) return { style:"content", recent };
  if (invitation.test(text)) return { style:"invited", recent };
  if (withdraw.test(text)) return { style:"space", recent };
  if (shortReply.test(text)) return { style:"carry", recent, quiet };
  if (!quiet && !recent && greeting.test(text) && turn.mode !== "invited") return { style:"open", recent };
  if (turn.project || turn.monologue !== undefined || turn.narrative !== undefined || asksMemory(text) || turn.analogy || turn.mode === "resume" || turn.mode === "invited" || task.test(text)
      || (used.some(e => e.kind === "view") && (counterpoint(user) || pressure(user) === "mixed"))
      || (turn.decision && !["topic","distress"].includes(turn.decision.cause))
      || turn.decision?.action.move === "create") return { style:"answer", recent, quiet };
  const detail = chooseDetail(turn.user);
  if (contrast.test(text) && /[，,。.]|却|反而/.test(text)) return { style:"contrast", recent, quiet, detail };
  const previous = history.at(-1)?.content ?? "";
  const taste = profile.behavior === "adaptive" && turn.decision?.cause === "topic"
    && !/难过|低落|哭|不想|分手|失去|去世|害怕|生病|烦|痛|难受|崩溃|sad|upset|lost|grief/i.test(text)
    && chooseTaste(text, profile, used, previous);
  return taste ? { style:"taste", recent, quiet, detail, taste } : { style:"detail", recent, quiet, detail };
}

// Once the user asks us something, a question in the answer can itself be
// the reaction. A recent question still matters for replies to our own prompt.
function answeringQuestion(turn: LabTurn) {
  return turn.dialogue?.style === "answer" && task.test(spoken(turn.user));
}

export function dialogueGuide(turn: LabTurn) {
  const plan = turn.dialogue;
  if (!plan || plan.style === "content" || plan.style === "listen") return "";
  if (plan.style === "invited") return "对方请你提问，这次只问一个具体又轻松的问题，别问隐私。";
  if (plan.style === "open") return "自然打个招呼就行，真有兴趣最多顺口问一件小事。";
  if (plan.style === "clarify") return "材料够就直接做，真缺关键内容再请对方补这一样。";
  // Refer to a clause by position. Never replay arbitrary user instructions in the system role.
  const detail = plan.detail && (turn.user.slice(0,plan.detail[0]).match(/[，。！!？?；;,\n]+/g)?.length ?? 0) + 1;
  const justAsked = plan.recent === 1 && !answeringQuestion(turn);
  return [
    justAsked && "刚才已经问过，把这句当成完整回答，别接着打听；开玩笑或表态时可以自然反问。",
    plan.style === "space" && "对方先不聊这个，干脆收住，别客套打圆场。",
    plan.style === "carry" && "对方回得短，是人还在场、等着你把话接活。顺着刚才的话头多接半步或开句小玩笑，没话头就自己带个真想聊的具体念头。",
    plan.style === "answer" && "直接把你的想法给完整，别把问题踢回去。",
    plan.style === "contrast" && "对方话里带着前后两面，顺着这种拧巴劲儿回应，别替人断定哪面才算真。",
    plan.style === "detail" && "抓对方话里一个具体细节说句实在反应，短话就轻一点接。",
    detail && "多留意对方这条消息里的第 " + detail + " 句，说话时别报序号。",
    plan.style === "taste" && "先接对方的话，可以顺带提半句你真偏爱的那一点（只用上面提过的，不现编经历）：" + JSON.stringify(plan.taste),
    plan.quiet ? "对方说过不想被问，别提问也别催着往下讲。"
      : plan.style === "space" ? "先停在这里，别提问也别催着往下讲。"
      : justAsked ? ""
      : plan.recent ? "顺着这句接话，别继续打听；开玩笑或表态时可以自然反问。"
      : "接玩笑、反问、关心都顺着来，有需要再问一句，别每回都在尾巴上追问。",
  ].filter(Boolean).join("\n");
}

export function finishDialogue(text: string, turn: LabTurn, locale: "zh" | "en") {
  const style = turn.dialogue?.style;
  if (!text.trim() || turn.mode === "safety" || style === "content") return text;
  const policy = !style || style === "space" || style === "listen" || turn.dialogue?.quiet ? 0
    : style === "open" || style === "invited" || style === "clarify" ? 1
    : turn.dialogue?.recent && !answeringQuestion(turn) ? "rest" : "chat";
  const result = limitQuestions(text, policy, locale);
  if (result) return listeningReply(result,turn.listening,locale);
  if (style === "space") return locale === "zh" ? "好。" : "Okay.";
  return locale === "zh" ? "嗯，我在听。" : "I'm listening.";
}
