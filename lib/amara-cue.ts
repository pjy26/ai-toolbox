import type { LabTurn } from "./amara-lab";
import type { projectTopic } from "./amara-project-talk";
import { spoken } from "./amara-questions";
import type { ChatMessage } from "./companion-context";

type Page = NonNullable<ReturnType<typeof projectTopic>>["page"];
type Line = [zh: string, en: string];

// A cue is display metadata. Only authored phrases and validated workshop
// titles can surface here, never a quote, a private pointer or model reasoning.
export function replyCue(turn: LabTurn, reply: string, locale: "zh" | "en", history: ChatMessage[], page?: Page) {
  const { mode, dialogue, decision, listening, inner } = turn;
  const style = dialogue?.style;
  const body = reply.trim();
  if (!body || mode === "safety" || style === "content" || !dialogue ||
      /^(?:[（(]|[*_]{1,2}[（(]|~~~|\x60{3})/.test(body)) return;

  const user = spoken(turn.user);
  if (/(?:只(?:需|要|用)?(?:回|答|输出|返回|给|发|说)|原样输出|逐字|(?:不要|不用|别|去掉|不加|不带).{0,8}(?:括号|旁白|状态提示)|\b(?:only (?:say|reply|answer|output|return)|(?:reply|answer) (?:only|with just)|no (?:parentheses|stage directions))\b)/i.test(user)) return;

  // Prefer fresh wording. A sustained beat can pass without a second aside.
  const recent = history.filter(m => m.role === "assistant").slice(-5).map(m => m.cue);
  function pick(...lines: Line[]) {
    for (const [zh, en] of lines) {
      const cue = locale === "zh" ? "（" + zh + "）" : "(" + en + ")";
      if (!recent.includes(cue) && !body.startsWith(locale === "zh" ? zh : en)) return cue;
    }
  }

  const move = decision?.action.move;
  const cause = decision?.cause;
  if (move === "stop" || mode === "stop") {
    return pick(["轻轻应了一声", "Softly"], ["把话停在这里", "Letting it rest"]);
  }
  if (listening === "holding") {
    return pick(["安静听着", "Listening quietly"], ["等你把话说完", "Leaving room for you to finish"]);
  }
  const voice = spoken(body);
  if (cause === "distress" || /难过|伤心|难受|失去|去世|离世|分手|葬礼|生病|疼|害怕|痛苦|抱歉|对不起|累得|好累|很累|绝望|委屈|焦虑|辞退|失业|崩溃|糟糕|悲伤|grief|grieving|\b(?:sad|died|sorry|scared|hurting|exhausted|upset)\b/i.test(user + "\n" + voice)) {
    return pick(["语气放轻了些", "More softly"], ["静静听了一会儿", "Listening closely"],
      ["斟酌着措辞", "Choosing her words with care"]);
  }
  if (move === "connect" || /^(?:我也(?:很|有点|挺)?想你|i miss(?:ed)? you too)/i.test(voice)) {
    return pick(["语气一下子软了", "Her voice softens"], ["有点藏不住笑意", "A smile in her voice"]);
  }
  if (cause === "return" || mode === "resume" ||
      (turn.used.length && /上次|以前说过|还记得|last time|you once told me/i.test(voice))) {
    return pick(["想起上回聊到的事", "Remembering the last conversation"], ["接上之前的话头", "Picking up an earlier thread"]);
  }
  if (page && cause === "project") {
    const stage = page.stage === "final" ? ["定稿", "the final version"]
      : page.stage === "edit" ? ["改稿", "the revision"] : ["初稿", "the first draft"];
    return pick(["翻到《" + page.title + "》的" + stage[0], "Turning to " + stage[1] + " of “" + page.title + "”"],
      ["又读了一遍" + stage[0], "Rereading " + stage[1]], ["停在最后一句", "Pausing at the last line"]);
  }
  if (move === "stand") return pick(["语气平和，却很笃定", "Calm but firm"], ["认真了起来", "More serious now"]);
  if (move === "reconsider" || turn.analogy) {
    return pick(["换了个角度想了想", "Considering another angle"], ["把两种情况放在一起想了想", "Weighing the two cases"]);
  }
  if (move === "create") {
    const start: Line = /结尾|结局|收尾|ending/i.test(user)
      ? ["在心里试了个新结尾", "Trying out a new ending"]
      : /开头|故事|一首|opening|story|poem/i.test(user) ? ["在心里试了个开头", "Trying out an opening"]
      : ["有了点灵感", "An idea takes shape"];
    return pick(start, ["边想边写", "Writing as she thinks"], ["顺着这个念头往下写", "Following the idea a little further"]);
  }
  if (move === "develop") return pick(["顺着刚才的思路", "Following that thought"], ["又想深了一层", "Thinking it through a little further"]);
  if (decision?.action.phase === "challenge") return pick(["试着反过来想", "Trying the opposite angle"]);
  if (move === "explore" && decision?.action.strand) {
    const focus: Record<NonNullable<typeof decision.action.strand>, Line> = {
      memory: ["琢磨着记忆是怎么冒出来的", "Wondering what brings a memory back"],
      story: ["在想另一种结局", "Imagining another ending"],
      design: ["正琢磨一个小设计", "Turning a small design idea over"],
      perspective: ["换个立场想了想", "Trying on another perspective"],
    };
    const idea = pick(focus[decision.action.strand]);
    if (idea) return idea;
  }
  if (/^(?:哈[哈啊]|噗|笑死|ha(?:ha)+|lol\b)/i.test(voice)) {
    return pick(["没忍住笑了", "A little laugh escapes"], ["笑意还没散", "Still smiling"]);
  }
  if (/^(?:哇|太好了|好耶|恭喜|真替你高兴|wow\b|congrats|congratulations)/i.test(voice)) {
    return pick(["声音一下子亮了", "Her voice brightens"], ["带着笑意", "With a smile"]);
  }
  if (style === "space") return pick(["轻声", "Quietly"], ["轻轻应了一声", "Softly"]);
  if (style === "clarify" || /怎么办|能帮我|给我.{0,6}建议|帮我看看|what should i do|can you help/i.test(user)) {
    return pick(["认真想了想", "After some thought"], ["斟酌了一下", "Considering it carefully"], ["放慢了语速", "Slowing down a little"]);
  }
  if (/^(?:[？?]|诶[？?！!，]|咦|等等[，。！]|wait[,.!])/i.test(voice)) {
    return pick(["愣了一下", "Taken aback"], ["有点意外", "A little surprised"]);
  }
  // Only a fixed connective from the clause the dialogue planner selected.
  if (dialogue.detail && (style === "contrast" || style === "detail") && locale === "zh") {
    const [start, length] = dialogue.detail;
    const word = user.slice(start, start + length).match(/终于|偏偏|第一次|没想到|反而|居然|特意|竟然/)?.[0];
    if (word && !voice.includes(word)) {
      const beat = "（在“" + word + "”上停了一下）";
      if (!recent.includes(beat)) return beat;
    }
  }
  if (listening) return pick(["听得很专心", "Listening intently"], ["听到这儿，停了停", "Pausing at that part"],
    ["还在听你说", "Still listening"]);
  if (style === "contrast") return pick(["把前后两句又读了一遍", "Rereading both parts"], ["若有所思", "Thoughtfully"]);
  if (style === "taste" && /喜欢|我选|偏爱|prefer|i love/i.test(voice)) {
    return pick(["说到喜欢的，来了兴致", "Warming to a favorite subject"], ["语气里藏着点偏爱", "With a hint of fondness"]);
  }

  // Private turns have no personal clock overlay. They can still show how
  // she is responding to this message, without looking up any stored state.
  const choices: Line[] = [];
  const greeting = style === "open" || cause === "pause";
  const brief = body.length < (locale === "zh" ? 8 : 18);
  if (inner?.tone === "quiet" || inner?.focus === "rest" || (inner && inner.expression < 36)) {
    choices.push(["轻声", "Softly"], ["慢悠悠地", "Unhurriedly"]);
  }
  if (greeting) choices.push(["语气温和", "Warmly"]);
  if (style === "invited" || (!greeting && inner?.focus === "observe" && inner.curiosity >= 55 && !dialogue.quiet)) {
    choices.push(["有点好奇", "Curious"], ["来了点兴致", "Intrigued"]);
  }
  if (!greeting && !brief && inner?.focus === "compose" && inner.creativity >= 55) {
    choices.push(["心里冒出个念头", "An idea comes to mind"], ["在心里试了几种说法", "Trying out a few phrasings"]);
  }
  if (!brief && !dialogue.quiet && inner?.focus === "express" && inner.expression >= 55) {
    choices.push(["有点想多聊两句", "In a talkative mood"], ["话音轻快了些", "With a little more energy"]);
  }
  if (inner?.tone === "bright" && (greeting || /[!！]/.test(voice))) {
    choices.unshift(["语调轻快", "Brightly"], ["带着点笑意", "With a hint of a smile"]);
  }
  if (style === "answer" && !brief) choices.push(["认真想了想", "After some thought"], ["略一思索", "Taking a moment"]);
  if (style === "detail" && dialogue.detail && dialogue.detail[1] >= 8) choices.push(["读到这儿，停了停", "Pausing over that line"]);
  return pick(...choices, ["语气平和", "Evenly"], ["想了想", "Thoughtfully"], ["不紧不慢地", "Unhurriedly"]);
}
