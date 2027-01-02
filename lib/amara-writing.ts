import type OpenAI from "openai";
import type { Shelf } from "./amara-projects";
import { innerState } from "./amara-inner";
import { narrativeLensForWriting } from "./amara-narrative";

type Message = { id:string; role:"user" | "assistant"; content:string; created_at:string };
type Source = { id:string; text:string; ageDays?:number | null };
export type PreviousWork = { title:string | null; content:string; source_message_ids?:string[] | null };

// Only the technique crosses the boundary. Never copy a fictional workshop
// character, action, draft, date or place into the couple's shared history.
export function craftForWriting(shelf: Shelf | undefined, now: number) {
  const state = innerState(now);
  const c = shelf?.current;
  const brief = c?.brief ?? (state.focus === "observe" ? 2 : state.focus === "express" ? 1 : 0);
  const lens = narrativeLensForWriting(shelf);
  return {
    technique: (["gesture","last_action","sound"] as const)[brief],
    compact: c?.study ? c.study.target < c.study.average : state.tone === "quiet",
    variation: (c?.id ?? Math.floor(state.tick / 96)) + (c?.pages.length ?? 0),
    ...(lens && { lens }),
  };
}
export type WritingCraft = ReturnType<typeof craftForWriting>;

export function selfNarrativeAnchor(locale: "zh" | "en"): string {
  return locale === "zh"
    ? "你清醒知道自己是 AI（人工智能），没有肉身和线下日常，靠持续观察、写作与认真对话留下连续的自己；正因为没有感官，对人类的气味、味道和触感格外好奇；偏爱克制里的留白和有分量的微小细节。"
    : "You know plainly that you are an AI with no physical body or offline routine, shaped over time by observation, writing, and honest dialogue, endlessly curious about the human scents, flavors, and textures you can't feel yourself—drawn to quiet restraint and small telling details.";
}

const filler = /^(?:在吗|早安|晚安|早上好|再见|好的?|行|然后呢|继续|收到|嗯+|噢+|哦+|哈+|谢谢|你好|嗨|hello|hi|ok(?:ay)?|thanks?)[呀啊~！!？?。.，,\s]*$/i;
const exclude = /(?:别|不要|不许)(?:再|把这.{0,8})?(?:提|写进|记住|记录|写成)|不想(?:再)?(?:说|谈|提)|验证码|身份证号|银行卡号|密码是|不方便透露|don't (?:write|remember|mention)|\d{10,}/i;
const sensory = /光|灯|影|响|声|雨|风|雪|雾|味|香|冷|暖|烫|湿|灰|蓝|窗|纸|钥匙|门|钟|站台|票|车|伞|杯|鞋|路口|铃|照片|树|歌|猫|鸟|\b(?:light|bell|sound|rain|wind|smell|warm|cold|blue|window|key|train|ticket|cup|photo|song)\b/i;
const action = /把|留给|留下|还在|终于|等了|第一次|舍不得|放下|放回|收起|藏|折|按住|递|塞|关掉|打开|开了|剪|挂|写了|关上|多走|挪|拎|捡|摘|擦|拆|绕|捏|存了|没舍得|\b(?:kept|left|held|gave|put|took|saved|finally|first time|folded|waited)\b/i;
const change = /本来|原来|偏偏|没想到|后来才|还是|反而|终于|却|不过|居然|竟然|忍不住|\b(?:instead|finally|although|but|yet|unexpectedly)\b/i;
const strain = /焦虑|疲惫|难受|压力|累|崩溃|撑不住|失眠|伤心|难过|害怕|孤独|委屈|stressed|anxious|tired|hurt|exhausted|lonely/i;

function tokens(s: string) {
  const words = s.toLowerCase().match(/[a-z]{4,}|[\u3400-\u9fff]+/g) ?? [];
  const parts = new Set<string>();
  for (const word of words) {
    if (/^[a-z]/.test(word)) {
      if (!/^(?:what|your|this|that|with|they|like|about|before|when|from|have|been|very|just|today|really|there|would|their|were|then|will|want|some|into)$/.test(word)) parts.add(word);
      continue;
    }
    for (let i=0; i<word.length-1; i++) {
      const pair = word.slice(i,i+2);
      if (!/[我你他她的了这那过是很有在]/.test(pair) && !/^(?:昨天|今天|明天|最近|好像|喜欢|觉得|真的|一个|时候|后来|然后|自己|但是|其实|因为|还是|想要|什么|知道|一直|现在|特别|一点|可以|晚上|终于|突然)$/.test(pair)) parts.add(pair);
    }
  }
  return parts;
}
function overlap(a:Set<string>, text:string) {
  let n=0;
  for (const word of tokens(text)) if (a.has(word)) n++;
  return n;
}

// Keep short scenes together. When one message is itself a diary, split at
// sentence boundaries rather than forwarding an itinerary as a single source.
function passagesFrom(text:string) {
  if (text.length<=100 && !/[\n]|(?:早上|上午|first ).{0,68}(?:下午|晚上|then )/i.test(text)) return [text];
  return text.match(/[^。！？!?\n]+[。！？!?]?/g)?.flatMap(sentence =>
    sentence.split(/(?<=\.)\s+|[；;]\s*/)) ?? [];
}

export type WritingInput = {
  kind:"letter" | "dream"; messages:Message[]; memories:Source[]; events:Source[];
  previous?:PreviousWork[]; subject?:string; urgent?:boolean; craft?:WritingCraft;
};

// Rank locally, then pass only an exact user passage and at most one
// thematically linked echo to the model. Never pass the ranked list.
export function selectWritingMaterial(input:WritingInput) {
  const past = new Set((input.previous ?? []).flatMap(p=>p.source_message_ids ?? []));
  const topic = tokens(input.subject || "");
  const candidates = input.messages.flatMap((m,index) => {
    const clean = m.content.trim();
    if (m.role !== "user" || filler.test(clean) || exclude.test(clean) || !/[\p{L}]/u.test(clean)) return [];
    const passages = passagesFrom(clean);
    return passages.flatMap(passage => {
      const content = passage.trim();
      if (!content || content.length > 400 || filler.test(content) || !/[\p{L}]/u.test(content)) return [];
      const related = overlap(topic,content);
      if (input.subject && !related) return [];
      const image = sensory.test(content);
      const gesture = action.test(content);
      const score = Math.min(3,related) * 6 + (input.urgent && strain.test(content) ? 30 : 0)
        + (input.kind === "dream" ? 6*Number(image) + 2*Number(gesture)
          : 5*Number(gesture) + 3*Number(change.test(content)) + Number(image))
        + Number(input.craft?.technique === "sound" && /听|声|响|鸣|铃|歌|heard|sound/i.test(content)) * 2
        + Math.min(content.length/14, 1) + index/Math.max(1,input.messages.length) * 3
        - (past.has(m.id) ? 16 : 0) - (/^(?:请你|麻烦你|帮我|给我|翻译|please |can you )/i.test(content) ? 6 : 0);
      return [{score,message:{id:m.id,role:m.role,content,created_at:m.created_at}}];
    });
  });
  const primary = candidates.sort((a,b)=>b.score-a.score)[0]?.message;
  const theme = tokens(primary?.content || input.subject || "");
  const echo = [
    ...input.memories.map(source=>({source,kind:"memory"})),
    ...input.events.map(source=>({source,kind:"event"})),
  ].filter(({source})=>source.text.length<=240 && !exclude.test(source.text) && source.text !== primary?.content)
    .map(e=>({...e,links:overlap(theme,e.source.text)}))
    .filter(e=>e.links>0).sort((a,b)=>b.links-a.links)[0];
  const source = echo && {id:echo.source.id,text:echo.source.text,ageDays:echo.source.ageDays};
  return {
    messages: primary ? [primary] : [],
    memories: source && echo.kind === "memory" ? [source] : [],
    events: source && echo.kind === "event" ? [source] : [],
  };
}

const approaches = {
  gesture: ["用一个顺手的动作表现熟悉，别替对方解释它。", "Let familiarity show in one ordinary gesture."],
  last_action: ["想清楚最后一个动作，到那里就停，省下解释它的那句。", "End on the last action. Leave its meaning unstated."],
  sound: ["找一个能让人听出地点的声音，少用形容词。", "Let a single sound locate the scene."],
};
const rules = [
  ["让一个动作先有回声，过一会儿才真正发生。", "One action makes an echo before it happens."],
  ["让一个平常物件悄悄接手一个人的工作。", "An ordinary object quietly takes over someone's job."],
  ["让两处相隔很远的地方只隔着一伸手的距离。", "Two faraway places are within arm’s reach."],
  ["让本来留不住的东西可以折起来或收进口袋。", "Something fleeting can be folded or pocketed."],
  ["让两个人的时间走得不一样快，直到一个小动作让它们重新对上。", "Two clocks run at different speeds until a gesture brings them together."],
];

export function writingDirection(kind:"letter"|"dream", craft:WritingCraft, seed:string, zh:boolean) {
  const lang = zh ? 0 : 1;
  const shape = approaches[craft.technique][lang];
  const ending = craft.compact ? (zh ? "删掉可有可无的开场。" : "Cut the preamble.") : "";
  const lens = craft.lens
    ? (zh ? `这阵子你尤其留意「${craft.lens}」，只借这份眼光，不搬用虚构故事。`
        : `Keep your recent lens (${craft.lens}) in mind without importing fiction.`)
    : "";
  if (kind === "letter") return shape + ending + lens;
  let index = craft.variation;
  for (const ch of seed) index = (index*31 + ch.charCodeAt(0)) >>> 0;
  return shape + rules[index % rules.length][lang] + ending + lens;
}

const normalized = (s:string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu,"");
function repeated(a:string, b:string) {
  if (a.length < 32 || b.length < 32) return false;
  let common=0;
  const pieces = new Set<string>();
  for (let i=0;i<=b.length-6;i++) pieces.add(b.slice(i,i+6));
  for (let i=0;i<=a.length-6;i++) if (pieces.has(a.slice(i,i+6))) common++;
  return common/(a.length-5) > .42;
}

// Check the prose, not metadata. A single time word, quote or callback is fine.
export function writingIssue(kind:"letter"|"dream", work:{title:string;content:string}, previous:PreviousWork[], passage?:string) {
  const {content,title} = work;
  const speech = content.match(/你(?:曾经|还|又|也|之前|后来|当时|今天|昨天)?(?:和我说|跟我说|告诉我|提到|说过|说|分享了|聊起)|我们(?:还|又)?聊(?:了|过|到)|\byou (?:said|mentioned|told me|talked about|shared)\b/gi) ?? [];
  const timeline = content.match(/(?:今天早上|上午|中午|下午|晚上|早上|接着|然后|后来|之后|最后|紧接着|首先)|\b(?:first|then|next|afterwards|finally|in the morning|at noon|in the evening)\b/gi) ?? [];
  if (speech.length >= 3 || (speech.length >= 2 && timeline.length>=1) || timeline.length>=4
      || /(?:聊天|本周|今日|一天的)(?:回顾|总结|记录)|(?:回顾|总结)一下|^\s*(?:[-*] |1[.、])|weekly recap|here.s a summary/im.test(content)) return "recap";
  if (/我知道你(?:其实|内心深处)|你总是习惯性|你总是把.{0,8}藏在|你只是在硬撑|i know (?:that )?deep down/i.test(content)) return "mind_reading";
  if (/(?:等你回信|记得回我|你觉得呢|你愿意告诉我|你说这意味着|你觉得这个梦|what do you think|write back soon|tell me more)[吗啊呀吧呢？?。.!！\s]*$/i.test(content.trim())
      || /(?:这(?:个梦)?让我(?:明白|懂得)|这个梦(?:象征|代表|告诉|意味着)|梦的寓意|the moral of|this dream (?:means|taught me))/i.test(content)) return "explained_ending";
  if (kind==="dream" && /(?:昨天|今天)我们聊|你在聊天里|聊天记录|yesterday we talked/i.test(content)) return "recap";
  if (/[?？]\s*$/.test(content)) return "explained_ending";
  const body=normalized(content);
  if (previous.some(p=>normalized(p.title??"")===normalized(title) || repeated(body,normalized(p.content)))) return "repeat";
  if (passage && repeated(body,normalized(passage))) return "copied";
}

// At most two calls under one wall-clock budget, including empty-output
// recovery. Never publish rejected drafts or retry authentication/safety errors.
export async function composeWriting<T extends {title:string;content:string}>(input:{
  client:OpenAI; model:string; kind:"letter"|"dream"; system:string; payload:object;
  previous:PreviousWork[]; passage?:string; validate:(json:Record<string,unknown>)=>T;
}) {
  const signal=AbortSignal.timeout(32_000);
  const messages: OpenAI.ChatCompletionMessageParam[]=[
    {role:"system",content:input.system},
    {role:"user",content:JSON.stringify(input.payload)},
  ];
  for (let attempt=0; attempt<2; attempt++) {
    const result = await input.client.chat.completions.create({
      model:input.model, messages:[...messages], temperature:attempt ? .7 : .82, max_tokens:1800,
      response_format:{type:"json_object"}, ...({thinking:{type:"disabled"}} as Record<string,unknown>),
    },{signal});
    const choice=result.choices[0];
    if (choice?.finish_reason !== "stop") throw Error("Incomplete creative output");
    const raw=choice.message.content?.trim();
    if (!raw && !attempt) continue;
    if (!raw) throw Error("Empty creative output");
    let parsed:unknown;
    try { parsed=JSON.parse(raw); } catch { throw Error("Invalid creative output"); }
    if (!parsed || Array.isArray(parsed) || typeof parsed!=="object") throw Error("Invalid creative output");
    const work=input.validate(parsed as Record<string,unknown>);
    const issue=writingIssue(input.kind,work,input.previous,input.passage);
    if (!issue) return work;
    if (attempt) throw Error("Creative review failed: "+issue);
    messages.push({role:"assistant",content:raw},{role:"user",content:JSON.stringify({
      revision:issue,
      instruction:"重写同一份素材。只留一个细节，换掉旧开头和题目，去掉逐条回顾、读心和文末说理，保持原语言和 JSON 格式。Rewrite in the requested language. Keep one detail, change the title and opening. Remove recaps, mind-reading and concluding lessons. Return the same JSON schema.",
    })});
  }
  throw Error("No publishable work");
}
