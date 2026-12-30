import type { ChatMessage } from "./companion-context";
import type { Entry } from "./amara-lab";
import { asksMemory } from "./amara-recall";
import { sentences } from "./amara-questions";

export type Listening = "holding" | "sharing";
const holding = /(?:(?:不需要|不用|别急着|不必)(?:你)?(?:现在|马上|先)?(?:帮我分析|给我建议|给建议|打断我|回复我)|我(?:都|这边)?还?没(?:有)?(?:说|讲|发|写)完|(?:别|不要|不许)(?:急着|再)?(?:插嘴|打断|回[复答]我?|回我|回(?=[，。！!\s]|$)|说话|接话|给(?:我)?(?:建议|方案)|帮我分析)|(?:请|先|就|只要)?听我(?:说完|讲完|把.{0,12}说完)|(?:让|等)我(?:先|把.{0,10})?(?:讲|说|发)完|我分(?:几|两|三|多)段|后面还有|还有下文|(?:先|请)?听我(?:慢慢|接着|继续|把话)?(?:说|讲)(?:完|下去)?|我还要(?:接着|继续)(?:说|讲|发)|(?:我还|我有)很多.{0,5}没(?:说|讲)完|我接着[讲说]|i(?:'m| am) not (?:done|finished)|let me finish|hear me out|don't interrupt|more to come|hold (?:off|on) (?:replying|responding))/i;
const release = /(?:^(?:那)?你(?:呢|说说看|来讲讲|来开个头)[呀啊。！!?？\s]*$|你想聊什么|你有什么想聊的|你来选个?话题|你想说什么|我(?:已经)?(?:讲|说|发)完了|就(?:说|讲)到这|轮到你了|该你说了|可以(?:回[答复]|说话)了|你(?:来)?挑个?话题|你来开头|你最近在(?:想|琢磨)什么|i(?:'m| am) done|your turn|pick a topic)/i;
const request = /(?:咱们一起(?:写|改|试|画)|我们一起(?:写|改|试|画)|你帮我|你会选哪|你(?:会)?怎么(?:看|想|办|做|选)|你觉得.{0,48}[呢吗？?]|你有什么(?:想法|看法|建议)|你说呢|你来(?:讲|聊|选|挑)|我想(?:听听|听)你的(?:看法|意见)|你能帮我|请(?:分析|告诉|解释|比较|整理|改写|回答|翻译|给我)|你来帮我|(?:给|帮)我.{0,12}(?:建议|分析|写|想|看看|翻译|总结|算|查|解释|改|挑|选)|(?:能不能|能否|可以|请你|麻烦你).{0,10}(?:帮|分析|解释|总结|教我|告诉我)|我该怎么办|怎么办[呢呀？?]|有什么建议|what (?:should i|do you think)|can you|could you|please (?:write|help|explain|analy[sz]e))/i;
const opening = /(?:听我|我得|我想)(?:继续|再)?(?:说个|讲个)事|(?:太开心了|激动死了|终于成功了|忍不住了).{0,16}[！!]|^(?:跟你|和你|给你)(?:分享|说件事|讲个事)|(?:有|遇到|发生了)(?:[二三四五两几]|[2-9])件事|我有(?:件|个)(?:大事|事|好消息|坏消息)(?:情)?(?:想|要)|(?:想|一定要|得|忍不住)(?:跟你|和你|给你|向你)(?:分享|说个|讲一?个|说一?件|讲一?件|讲一下|说好多|讲好多|说很多|讲很多|倾诉|吐槽)|(?:刚才|刚刚|今天|昨天).{0,8}发生了?一件.{0,12}事|我(?:今天|现在|真的|还有|还|特别|好|太|突然|一直|非常|很|有点|就是|好像|只|就|也|刚刚|其实|又|再|正好|忍不住|迫不及待)*(?:想(?:和你|跟你|给你|向你|对你)?(?:分享|倾诉|倾吐|吐槽|说说|讲讲|讲个|说件|讲件|聊聊|说好多|说很多|说一[下件堆])|有(?:很多|好多|一堆|太多).{0,8}(?:话|想说|想讲|想分享|要讲|要说|想[和跟]你说|想[和跟]你分享)|要(?:跟你|和你|给你)(?:分享|讲|说))|我跟你(?:说|讲)|你听我(?:说|讲)|说来话长|忍不住.{0,4}分享|表达欲.{0,4}(?:强|旺|爆)|i (?:really )?(?:want|need|have) to (?:share|tell you|vent)|let me tell you/i;
const follows = /^(?:第一件|另外|还有|然后|而且|再后来|后来|接下来|那天|当时|结果|接着|更[让令]|最[让令]|没想到|关键是|说到这|对了|其实|所以|但[是]?|第二|第三|再说|你知道吗|and then|then |also |but |so )/i;
const self = /(?:我|咱们|我们|我的|咱俩|\b(?:i|my|me|we|our)\b)/i;
const toldAll = /(?<!没)(?:我已经|我都|终于|我|好了[，, ]*我?)?(?:讲完|说完|发完)了(?:[，。！!、\s]|$)|现在轮到你|可以回答了|这就是全部|that['’]s all/i;
const reset = /^(?:你好|在吗|早上好|晚上好|好久不见|嗨|我回来了|晚安|谢谢|先这样|换个话题|不聊了|hi|hello|good night)[啊呀~。！？?!\s]*$/i;
const turnLength = (s: string) => s.replace(/\s/g, "").length;

function unquoted(text: string) {
  return text.trim().replace(/“[^”\n]{1,500}”|「[^」\n]{1,500}」|"[^"\n]{1,500}"/g, "…");
}

function starts(text: string) {
  if (opening.test(text)) return true;
  if (!self.test(text)) return false;
  const steps = text.match(/后来|结果|然后|当时|没想到|紧接着|最后|接下来|第一件|第二件|第三件|突然|居然|竟然|and then|finally/gi)?.length ?? 0;
  return turnLength(text) >= 85 || steps >= 2 || (turnLength(text) >= 34 && steps >= 1)
    || (text.split(/\n+/).filter(s => s.trim()).length >= 3);
}

// Read the user's turns directly. Indexing runs after the reply and may be
// late, disabled or unavailable, so it cannot be the owner of the floor.
export function listeningMode(text: string, history: ChatMessage[], now: number): Listening | undefined {
  // Reported speech inside quotes is not a command to stop listening.
  const user = unquoted(text);
  const explicit = holding.test(user);
  if (toldAll.test(user) && !/没(?:有)?(?:说|讲|发)完/.test(user)) return;
  if (reset.test(user) || /(?:先不聊了|不说这个了|换个话题|到此为止|打住|别再提)/.test(user) ||
      (!explicit && (release.test(user) || request.test(user) || asksMemory(user)))) return;
  if (explicit) {
    const last = user.split(/[。！!；;\n]/).map(s=>s.trim()).filter(Boolean).at(-1) ?? user;
    if (!holding.test(last) && (release.test(last) || request.test(last))) return;
    return "holding";
  }
  const beginning = starts(user);
  if (!beginning && /[?？]\s*$/.test(user) && !follows.test(user)) return;
  const previous = history.filter(m => m.role === "user").slice(-6).reverse();
  let next = now;
  let fragments = 0;
  let inherited = false;
  for (const message of previous) {
    const t = message.created_at ? Date.parse(message.created_at) : next;
    const prior = unquoted(message.content);
    if (!Number.isFinite(t) || next - t > 20 * 60_000 || now - t > 40 * 60_000 || reset.test(prior) || toldAll.test(prior) ||
        (!holding.test(prior) && (release.test(prior) || request.test(prior)))) break;
    if (holding.test(prior)) return "holding";
    if (starts(prior) && (fragments < 2 || follows.test(user) || self.test(user))) inherited = true;
    if (now - t <= 150_000 && self.test(prior)) fragments++;
    next = t;
  }
  if (beginning || inherited || (fragments >= 2 && self.test(user)) || (fragments && follows.test(user))) return "sharing";
}

// A related memory must be grounded in the speaker's own words and have a
// specific lexical match. Similarity alone cannot justify an aside.
export function relatedAside(text: string, entries: Entry[], mode: Listening): Entry[] {
  if (mode === "holding" || /别提|不要提|不想提|别扯|别翻|只听|只想说|don't mention/i.test(text)) return [];
  const input = text.toLowerCase();
  const matches = entries.filter(e => {
    if (e.kind !== "shared" || e.speaker !== "user") return false;
    const key = e.topic.toLowerCase().trim();
    return key.length >= 3 && !/^(?:我|今天|昨天|现在|之前|最近|刚刚|当时|后来|然后|其实|这件事|那个|还是|突然|还有|想说|you|and|the |my )/.test(key)
      && e.quote.toLowerCase().includes(key) && input.includes(key);
  });
  return matches.sort((a,b) => b.topic.length - a.topic.length).slice(0,1);
}

export function listeningGuide(mode: Listening) {
  return [
    "这段由对方主讲。接住刚说的一个具体细节和对方此刻的情绪，别替对方猜心里怎么想。",
    mode === "holding"
      ? "对方还没讲完，用一句简短实在的话接住，留出接着讲的空间。"
      : "用一两句实在的话回应眼前这件事，顺手接个具体点，别抢话、出主意或总结全篇。",
  ].join("\n");
}

// A final, pre-review limit on conversational space. Only retain whole
// declarative sentences, never splice a question into a statement.
const interrupt = /[?？]|(?:要不要|不如|你可以|你应该|你得|我建议|建议你|试试看|换个话题|说到这个|这让我想起|我也有过|我来给你|我最近|我正好|我突然想|我想分享|我想聊|听听我|我自己也|这倒让我|说回我|话说回来|说起这个|我给你讲|先说说我的|我倒想|然后呢|后来呢|继续说|快讲|接着说|你怎么想|你觉得呢|想听听|总之|总的来说)|^(?:那|所以)?(?:为什么|怎么|谁|你能|你想不想|你会不会)|\b(?:how about|do you|what if|you should|you could|i suggest|that reminds me|tell me more|let's talk|why don’t you)\b/i;
export function listeningReply(text: string, mode: Listening | undefined, locale: "zh" | "en") {
  if (!mode || !text.trim()) return text;
  const clean = text.trim().replace(/[，,]\s*(?:然后呢|后来呢|再后来呢|你怎么看|你觉得呢|想听听我的看法吗|要不要我.{0,24}|what happened next)[?？!！]*\s*$/i, locale === "zh" ? "。" : ".");
  const max = mode === "holding" ? 1 : 2;
  const limit = (locale === "zh" ? 64 : 150) * max;
  const result: string[] = [];
  let acknowledgement = "";
  for (const { raw, segment } of sentences(clean)) {
    const sentence = raw.trim();
    const visible = segment.trim();
    if (!sentence || /^[”’」"。！!]+$/.test(sentence)) continue;
    const ownWork = /(?:我(?:的|这边的|手上这组)(?:初稿|改稿|新作|作品|短篇|项目|创作)|我(?:正|正在|也在|刚|刚好|刚刚|又)(?:忙着|在)?(?:写|改|做|画|排版)|给你看(?:看)?我|my (?:own )?(?:draft|project|new story)\b)/i;
    if (interrupt.test(visible) || ownWork.test(visible) || /[吗嘛呢][。！!]*$/.test(visible)) {
      if (result.length) break;
      continue;
    }
    if (result.join("").length + sentence.length > limit) break;
    if (!result.length && /^(?:嗯+|好[的啊]?|我在听|我懂[了]?|明白[了]?|我理解|i hear you|i see)[。.!！]*$/i.test(sentence)) continue;
    // If she starts with a generic interjection, keep the concrete reaction
    // that follows instead of spending the whole turn on “wow”.
    if (!result.length && /^(?:哇+|天哪|天啊|好棒|太好了|真好|真棒|好耶|太棒了|真不容易|辛苦了|抱抱|wow|great|amazing)[。！!.]*$/i.test(sentence)) {
      acknowledgement ||= sentence;
      continue;
    }
    result.push(sentence);
    if (result.length === max) break;
  }
  return result.join(locale === "en" ? " " : "") || acknowledgement || (locale === "zh" ? "嗯，我在听。" : "I'm listening.");
}
