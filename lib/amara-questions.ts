import type { ChatMessage } from "./companion-context";

// Replace quoted speech and code with an equal number of code units, so cuts
// always reference the original string. Quoted questions aren't aimed at us.
export function spoken(text: string) {
  return text.replace(/```[\s\S]*?```|`[^`\n]+`|“[^”]*”|「[^」]*」|『[^』]*』|《[^》]*》|"[^"\n]*"|https?:\/\/[^\s，。！？]+/g,
    span => "□".repeat(span.length));
}

const requestMore = /(?:^|[，,。！!；;：:\s])(?:那|再|也|能不能|可以|不如|来|要不|你|就|快|跟我|给我|和我|请|能|方便|愿意|多){0,6}(?:展开(?:说|讲|聊)|细说|细讲|说来听听|说说|讲讲|说下去|接着说|继续讲|继续说|多说点|多讲点|多说几句|多说一[点些]|讲给我听|告诉我(?!的|了|过)|分享一下|透露一下|具体说说|详细说说|举个例子)|(?:我(?:还|也|倒|挺|很|有点|更|特别|真的|蛮){0,4}好奇|我(?:还|也|更|倒|挺|很|特别|真){0,4}想(?:听听|知道|听你)).{0,16}(?:你|后来|后面|当时|原因|发生|那个|细节|下文|过程|更多|哪|为什么|怎么|什么|谁)|\b(?:tell me more|tell me about|go on|care to share|i(?:'d| would) love to hear|i(?:'m| am) curious (?:about|what|how|why)|can you elaborate)\b/i;
const implicit = /^(?:(?:那|所以|然后|再|可|还有|但|不过|嗯|也|对了|其实)[，, ]*)*(?:(?:你|您|后来|接下来|最后|当时|然后|结果|现在|再后来|具体)呢|(?:你|你当时|你现在|你自己|你们)?(?:为什么|为啥|怎么想|怎么看|怎么了|会不会|有没有|想不想|要不要|愿不愿意|是不是|能不能|觉得呢|说呢|还好吗|最喜欢哪|更喜欢哪|选哪|在想什么|做了什么)|(?:后来|然后|当时)?发生了什么|是因为什么|谁啊|哪一个|什么感觉)|^(?:and |so )?(?:what about you|how about you|what happened|how did you|why did you|do you|did you|are you|would you|could you|what do you|how do you)\b/i;
const questionEnd = /(?:吗|是吧|对吧|好不好|行不行|愿意么|可以么|好吗|好么|呢)[。！!…~～\s]*$/u;
const interrogative = /^(?:(?:那|所以|后来|然后|当时|现在|刚才|再后来|其实|最后|最[近后]|说起来|对了)[，, ]*){0,3}(?:(?:你|您|他|她|对方|你们|那次|这次|那天|那时候|这件事|最让你|是什么|是什么让你|有什么|还有什么|想问下).{0,22}(?:什么|怎样|哪[个次里种一]|为什么|怎么|多久|多长|几[次个天年]|多少|谁|有没有|是不是|会不会|要不要|想不想|愿意吗)|哪里|是谁|哪天|什么让你|什么样|怎么会|有多|多久|干嘛)/;

const speculation = /^(?:那|所以)?(?:我(?:大胆|有点|在|瞎)?猜(?:一猜|一下)?[，, ]*(?:你|是因为)|你(?:其实|心里|肯定|一定|是不是|一定是).{0,24}(?:对吧|没说|瞒着|藏着|原因吧)|是想.{1,24}吧|想听听你|可以多说一点|有没有可能你)|^(?:i bet you|let me guess)\b/i;

function isQuestion(text: string) {
  const s = text.trim();
  if (!s) return false;
  if (/[?？]/.test(s)) return true;
  if (speculation.test(s)) return true;
  if (/(?:没关系|都(?:行|可以|好)|也可以|不用说|不必解释|也没事|也无妨|很正常)[。！!…~～\s]*$/.test(s)) return false;
  if (/^(?:你|她|他)(?:也|还|并|就|又|都|却)*(?:没(?:有)?|不曾|不用|不必|不需要|不敢)(?:问|说|解释|在意|管|告诉)/.test(s)) return false;
  if (/(?:知道|明白|记得|理解|懂得|没说|没有说|没解释|没有解释|告诉我了|在想|想清楚|不在乎|不管|无论).{0,10}(?:为什么|什么|怎么|谁|哪|多少|是不是|有没有)/.test(s) && !questionEnd.test(s)) return false;
  if (/^(?:我(?:在|还在|也在|正|偏|才|可)|我都|挺|还挺|那可是|这可是|可真|真是|谁说)/.test(s)) return false;
  return implicit.test(s) || interrogative.test(s) || questionEnd.test(s);
}

// Read what was actually said, including punctuation-free prompts. This
// works before indexing, with private mode on, and after retrying a turn.
export function questionDistance(history: ChatMessage[]) {
  let distance = 0;
  for (let i = history.length - 1; i >= 0 && distance < 3; i--) {
    if (history[i].role !== "assistant") continue;
    distance++;
    const text = spoken(history[i].content);
    if (requestMore.test(text) || text.split(/[。！!\n，,；;]+/).some(isQuestion)) return distance;
  }
  return 0;
}

const comma = /[，,；;：:—…]+[ \t]*/g;
function declarativePrefix(masked: string, original: string, period: string) {
  // Keep a complete reaction before a trailing probe, never turn an
  // interrogative or speculation into a statement by removing the '?'.
  for (const m of masked.matchAll(comma)) {
    const start = m.index! + m[0].length;
    const left = masked.slice(0,m.index).trim();
    const right = masked.slice(start).trim();
    if (!left || isQuestion(left) || requestMore.test(left)) return "";
    if (!isQuestion(right) && !requestMore.test(right)) continue;
    if (!/^(?:那|你|您|然后|后来|当时|怎么|为什么|具体|谁|哪|还|接下来|再|是|有没有|要不要|所以|我(?:也|很|还|想|好奇)|能|可以|说|讲|想|展开|给|和|跟|方便|愿意|如果|what|how|why|did|do|tell|and|are|would|could|can)/i.test(right)
        && !requestMore.test(right)) continue;
    if (/^(?:如果|要是|既然|比如|我想知道|我很好奇|if |when |(?:那|所以|当时|当时的你|听起来|你说|对了|那天|这时候|话说|嗯|那你|你愿意的话|如果愿意的话|你方便的话|so|and|well)$)/i.test(left)) return "";
    if (/(?:什么|为什么|怎么|吗|哪[个种]|有没有|是不是|(?:想|愿意|可以)的话)$/.test(left)) return "";
    return original.slice(0,m.index).trimEnd() + period;
  }
  return "";
}

export function* sentences(text: string) {
  const masked = spoken(text);
  let start = 0;
  for (const end of masked.matchAll(/[。！？!?]+[ \t]*|\.(?=\s|$)[ \t]*|\n+|$/g)) {
    const stop = end.index! + end[0].length;
    if (stop <= start) continue;
    const segment = masked.slice(start,stop);
    const raw = text.slice(start,stop);
    start = stop;
    yield { raw, segment };
  }
}

// In ordinary chat a question mark can signal a reaction. After a recent
// question, look for an actual request for information before cutting it.
const passBack = /^(?:那|所以|然后|还有)?(?:你呢|您呢|后来呢|然后呢|再后来呢|你觉得呢|你说呢|你怎么看|为什么|为啥|what about you|how about you|and you|what happened next|why)[啊呀嘛吧。！!？?…~～\s]*$/i;
function asksForMore(clause: string) {
  const plain = clause.replace(/[?？]/g,"").trim();
  return isQuestion(plain) || /哪|几点|多少|多久|为啥|怎么|什么|谁|啥|^(?:who|what|when|where|why|which|how|can|could|are|do|did|is|was|were|have|would|will)\b/i.test(plain);
}

// 0 and 1 keep the strict rules for boundaries and explicitly invited questions.
export function limitQuestions(text: string, policy: 0 | 1 | "chat" | "rest", locale: "zh" | "en") {
  const chat = policy === "chat" || policy === "rest";
  let budget = policy === 0 ? 0 : 1;
  let result = "";
  // A leading surprised “?” belongs to the sentence that follows it.
  let lead = chat ? text.match(/^\s*[?？]+[ \t]*(?=[^?？\s])/)?.[0] ?? "" : "";
  for (const sentence of sentences(text.slice(lead.length))) {
    const raw = lead + sentence.raw;
    const segment = " ".repeat(lead.length) + sentence.segment;
    lead = "";
    const parts = segment.split(comma).map(s=>s.trim());
    const ask = parts.some(isQuestion);
    const push = requestMore.test(segment) || (chat && parts.some(s =>
      speculation.test(s) || passBack.test(s) || (policy === "rest" && ask && asksForMore(s))));
    if (!ask && !push) { result += raw; continue; }
    if (ask && budget && !push) {
      const clauses = Array.from(segment.matchAll(comma));
      const first = clauses.find(m => isQuestion(segment.slice(0,m.index)));
      const rest = first && segment.slice(first.index! + first[0].length);
      const cut = rest && isQuestion(rest) && !/^(?:还是|或者|or\b)/i.test(rest);
      result += cut ? raw.slice(0,first.index).trimEnd() + (locale === "zh" ? "？" : "?") : raw;
      budget = 0;
    } else {
      result += declarativePrefix(segment,raw,locale === "zh" ? "。" : ".");
    }
  }
  return result.trim();
}
