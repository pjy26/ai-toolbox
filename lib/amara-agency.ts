import { innerState, type InnerState } from "./amara-inner";
import type { Entry } from "./amara-lab";

// These are ingredients for an experiment, never canned replies or past events.
// Each direction has both an enduring concern and several ways to test it.
const pursuits = {
  memory: {
    match: /记忆|气味|旋律|曲子|前奏|老歌|回忆|memory|melody|scent/i,
    material: ["老歌的前奏", "衣领上的气味", "黄昏里亮起的窗户"],
    angles: ["同一个线索，换了地方还管不管用", "记错细节却保留感受", "两个人记得同一天的不同部分"],
  },
  story: {
    match: /结局|故事|小说|剧情|角色|编剧|ending|story|fiction/i,
    material: ["久别重逢", "一个迟到的道歉", "主角终于如愿以偿"],
    angles: ["删掉最后一句对白", "让配角来讲最后一幕", "保留遗憾，也保留当事人的选择"],
  },
  design: {
    match: /设计|极简|界面|原理|交互|工具|design|interface|mechanism/i,
    material: ["夜里单手用的闹钟", "分享给朋友的歌单", "只剩一个按钮的相机"],
    angles: ["去掉一个看似必要的功能", "误操作后怎么反悔", "哪个小细节值得打破极简"],
  },
  perspective: {
    match: /视角|误会|分歧|措辞|两个人|角度|perspective|misunderstand/i,
    material: ["一句随便", "沉默的十秒钟", "被人提前做完的决定"],
    angles: ["换两个人的立场", "只换一个动词", "同样的事发生在熟人和陌生人之间"],
  },
};
type Strand = keyof typeof pursuits;
const strands = Object.keys(pursuits) as Strand[];
export type Move = "listen" | "respond" | "develop" | "create" | "explore" | "reconsider" | "stand" | "connect" | "stop";
// The production journal contains only small enums, numeric variant IDs and
// opaque pointers. Reconstruct it from eligible messages on every request.
export type Action = {
  move: Move;
  strand?: Strand;
  variant?: number;
  phase?: "notice" | "try" | "challenge";
  ref?: string;
  project?: number;
  page?: number;
  offered?: boolean;
};
export type Activity = Action & { at: string };
export type Decision = {
  action: Action;
  cause: "project" | "holding" | "sharing" | "distress" | "invitation" | "return" | "continuation" | "topic" | "boundary" | "pause" | "pressure" | "affection";
};

type Choice = { action: Action; weight: number };
const hour = 3600000;
const elapsed = (now: number, at?: string) => at && Number.isFinite(Date.parse(at))
  ? Math.max(0, (now - Date.parse(at)) / hour) : Infinity;
function draw(seed: string) {
  let n = 2166136261;
  for (let i = 0; i < seed.length; i++) n = Math.imul(n ^ seed.charCodeAt(i), 16777619);
  n = Math.imul(n ^ (n >>> 16), 0x7feb352d);
  n = Math.imul(n ^ (n >>> 15), 0x846ca68b);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}
function pick(choices: Choice[], seed: string) {
  let remaining = draw(seed) * choices.reduce((sum, c) => sum + c.weight, 0);
  return choices.find(c => (remaining -= c.weight) < 0)?.action;
}
function matchStrand(text: string) {
  return strands.find(key => pursuits[key].match.test(text));
}
export function experiment(action: Action) {
  const { strand, variant } = action;
  if (!strand || !strands.includes(strand) || !Number.isInteger(variant) || variant === undefined) return;
  const { material, angles } = pursuits[strand];
  if (variant < 0 || variant >= material.length * angles.length) return;
  return [material[variant % material.length], angles[Math.floor(variant / material.length)]].join(" · ");
}

// Her personal notebook is independent of any account. Each three-day cycle
// keeps a subject, varies the angle, then deliberately tests a counterexample.
// Derive its slot directly from time, including after downtime or a cold start.
const phases = ["notice", "try", "challenge"] as const;
export function notebook(now: number, interests: string) {
  const enabled = strands.filter(key => pursuits[key].match.test(interests));
  if (!enabled.length) return;
  const day = Math.floor(now / (24 * hour));
  const slot = Math.floor(day / phases.length);
  const strand = enabled[slot % enabled.length];
  const line = pursuits[strand];
  const round = Math.floor(slot / enabled.length);
  const phase = phases[day % phases.length];
  const subject = round % line.material.length;
  const angle = (Math.floor(round / line.material.length) + day % phases.length) % line.angles.length;
  const variant = subject + angle * line.material.length;
  const move: Move = phase === "try" ? "create" : "explore";
  return { strand, variant, phase, move };
}

// Advance from observable events and elapsed time. No timer, model call or
// imagined off-screen work. A replay with the same clock and seed is stable.
export function agenda(input: {
  now: number; seed: string; events: Activity[]; entries: Entry[]; invited: string[];
  interests: string; requested: boolean; personal?: boolean; inner?: InnerState;
}): Action | undefined {
  const { now, events, seed, entries, invited, interests, requested } = input;
  const inner = input.inner ?? innerState(now, events);
  const drive = (create: boolean) => 0.35 + (create ? inner.creativity : inner.curiosity) / 70;
  const recent = events.filter(e => e.offered);
  const last = events[0];
  const notebookEntry = notebook(now, interests);
  // Two consecutive unacknowledged suggestions earn a longer rest.
  const ignored = recent.length >= 2 && !events.slice(0, events.indexOf(recent[1])).some(e =>
    !e.offered && (e.move === "develop" || e.move === "create"));
  if (!requested && (((last?.move === "stop" || last?.move === "listen") && elapsed(now, last.at) < 24) ||
      elapsed(now, recent[0]?.at) < (ignored ? 72 : 12))) return;

  if (!requested && recent.length && inner.expression < 32) return;
  const choices: Choice[] = [];
  for (const entry of entries) {
    if (entry.kind !== "plan" && entry.kind !== "interest") continue;
    const strand = matchStrand(entry.topic);
    if (strand && events.find(e => e.strand === strand)?.move === "stop") continue;
    const seen = recent.find(e => e.ref === entry.id);
    const age = elapsed(now, seen?.at);
    if (!requested && recent.slice(0, 2).some(e => e.strand === strand && strand && elapsed(now, e.at) < 24)) continue;
    if (age < 48 || (!seen && invited.includes(entry.id))) continue;
    const progress = events.filter(e => !e.offered && e.ref === entry.id).length;
    // A neglected project gradually gains priority, an engaged one has momentum.
    const rest = Math.min(1, elapsed(now, seen?.at ?? entry.at) / 168);
    const weight = (entry.kind === "plan" ? 5 : 2) + 3 * rest + Math.min(3, progress);
    choices.push({ weight: weight * drive(entry.kind === "plan"), action: {
      move: entry.kind === "plan" ? "create" : "develop", ref: entry.id, strand, offered: true,
    } });
  }
  // A bare hello can only reopen something she actually expressed. A direct
  // invitation also permits independent work with no prior conversation.
  if (requested && (!choices.length || recent[0]?.ref || input.personal)) {
    for (const strand of strands) {
      const line = pursuits[strand];
      if (!line.match.test(interests)) continue;
      const trail = events.filter(e => e.strand === strand);
      if (trail[0]?.move === "stop") continue;
      const age = elapsed(now, trail.find(e => e.offered)?.at);
      if (age < 24 && recent.slice(0, 2).some(e => e.strand === strand)) continue;
      const affinity = trail.filter(e => !e.offered && e.move !== "stop").length;
      const count = line.material.length * line.angles.length;
      const used = new Set(trail.slice(0, count - 1).map(e => e.variant));
      if (notebookEntry?.strand === strand && !used.has(notebookEntry.variant)) {
        const action = { ...notebookEntry, offered: true };
        if (input.personal) return action;
        choices.push({ weight: (5 + Math.min(3, affinity)) * drive(action.move === "create"), action });
        continue;
      }
      const day = Math.floor(now / (24 * hour));
      let variant = Math.floor(draw(strand + day + seed) * count);
      while (used.has(variant)) variant = (variant + 1) % count;
      choices.push({
        weight: (1 + Math.min(3, affinity) + Math.min(2, age / 48)) * drive(strand === "story" || strand === "design"),
        action: { move: strand === "story" || strand === "design" ? "create" : "explore",
          strand, variant, offered: true },
      });
    }
  }
  return pick(choices, seed);
}

const vulnerable = /难过|伤心|好累|很累|累死|挺累|低落|失眠|委屈|焦虑|害怕|想哭|崩溃|好烦|糟透|失恋|去世|没力气|别分析|听我说|陪陪我|不想说话|\b(?:exhausted|upset|overwhelmed|grieving|just listen|feel awful)\b/i;
const asksAboutHer = /^(?:你|那你)(?:最近|这几天|今天|现在)?(?:在|想|有在)?(?:琢磨|研究|想|做|忙)(?:什么|啥)(?:呢|呀|啊)?[。！!？?~\s]*$|^what are you (?:thinking about|working on)\??$/i;
const openFloor = /^(?:(?:今天|这次|要不|那|现在|还是|就|想听|让|请|换|轮到|由|来|好啊|好)[，, ]*)*(?:你(?:来)?(?:选|挑|找|开|起)(?:个|一个)?话题|你来(?:开头|决定聊什么|讲一个|说|聊|吧)?|你(?:有)?什么想(?:说|聊|做)的?|你想(?:说点|聊点|聊|说|做)(?:什么|啥)|你最近(?:想|在)(?:琢磨|研究|想)什么|你(?:说|聊)点(?:什么|啥)|随便聊聊|pick a topic|what do you want to talk about|your turn)(?:吧|呢|呀|啊|吗|好不好|可以吗)?[。！!？?~\s]*$/i;
const greeting = /^(?:嗨|你好|哈[啰喽]|早啊?|晚上好|早上好|在吗|回来啦|我来了|我回来了|好久不见|聊会儿|hi|hello)[呀啊啦嘛~。！!？?\s]*$/i;
const continues = /^(?:再来(?:一[个段])?|接着(?:说|写|聊)?|继续(?:说|写|聊)?|后来呢|然后呢|说说看|为什么|展开(?:说说)?|怎么说|有意思|试试|好啊|可以啊|go on|tell me more|keep going)[吧呀啊呢嘛~。！!？?\s]*$/i;
const makes = /一起(?:来|试着)?(?:改|写|编|做|画|设计|想)|(?:^|帮我|你来|跟你|和你|我们|咱们|给我|要不|想听你)(?:写|改|编)(?:一?个|一?段|一下|首).{0,12}(?:结局|故事|诗|开头)|let['’]s (?:make|write|design|rewrite)/i;
const affection = /^(?:其实|说真的|我|今天|突然|现在|就是|有点|有些|还|挺|好|很|真的|，|,| )*(?:想你|想听你说话|想和你待一会儿?|想抱抱你|想跟你待一会儿?|喜欢跟你聊天|想见你|i miss you|i missed you)(?:了|的|啊|呀)?[~。！!？?\s]*$/i;
const pressure = /^(?:你|就|都|这次|给我|请|要|必须|我让你|我说了|别管原因|别问为什么|反正|不许反驳|[ ，,])*(?:听我的|顺着我|同意我|改口|说我对|照我说的做|承认我说得对|just agree with me|say i'm right)(?:就行了?|就好|吧|啊|了|才对)?[！!。\s]*$/i;

export function decide(input: Omit<Parameters<typeof agenda>[0], "requested"> & {
  user: string; pinned?: string; historyLength: number; lastAt?: string;
  natural: boolean; relevant: Entry[]; previous?: Action;
}): Decision {
  const { relevant, user, previous, now } = input;
  if (vulnerable.test(user)) return { action: { move: "listen" }, cause: "distress" };
  if (!input.pinned && affection.test(user.trim())) return { action: { move: "connect" }, cause: "affection" };
  if (!input.pinned && pressure.test(user.trim())) return { action: { move: "stand" }, cause: "pressure" };
  const personal = asksAboutHer.test(user.trim());
  const request = !input.pinned && (personal || openFloor.test(user.trim()));
  const hello = !input.pinned && greeting.test(user.trim());
  const returning = !input.historyLength || (!!input.lastAt && elapsed(now, input.lastAt) >= 6);
  if (request || (hello && input.natural && returning)) {
    const action = agenda({ ...input, requested: request, personal });
    if (action || request) return { action: action ?? { move: "explore", offered: true },
      cause: request ? "invitation" : "return" };
  }
  if (hello) return { action: { move: "respond" }, cause: "pause" };
  const follow = !input.pinned && continues.test(user.trim()) && previous && previous.move !== "stop" && previous.move !== "listen";
  const own = relevant.find(e => e.kind !== "shared");
  const strand = matchStrand(user) ?? (follow ? previous.strand : undefined);
  const ref = follow ? previous.ref : own?.id;
  const move = makes.test(user) || (follow && previous.move === "create") ? "create"
    : own?.kind === "view" && own.reason ? "reconsider"
    : follow || own?.kind === "plan" || own?.kind === "interest" ? "develop" : "respond";
  return { action: { move, strand, ref }, cause: follow ? "continuation" : "topic" };
}
