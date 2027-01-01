import type { Entry } from "./amara-lab";
import { displayMemoryText } from "./memory-display";
import { listMemoryRecords, type ConsoleMemoryRecord } from "./memory-records";
import { isExpiredTransientMemory, isUserScopedMemoryText } from "./memory-reliability";
import { normalizePeopleList, type ImportantPerson } from "./people-records";

// A profile field and a colloquial question often have no shared bigram.
// Use aliases for matching only, never as extra claims in the prompt.
const drinkEvidence = /drink:|喝|咖啡|饮料|茶|drink|coffee/i;
const drinkRequest = /我.{0,8}(?:喜欢|爱|常).{0,4}喝|喝什么|饮品|饮料|\bdrink\b/i;
const drinkAliases = ["喝","咖啡","茶","饮品","饮料","drink"];
const fields: [RegExp, RegExp][] = [
  [/我叫(?:什么|啥)|我是谁|(?:^|我)(?:之前|当时|最初|上次)(?:我|是)?怎么(?:自我介绍|介绍自己的)|how did i introduce myself|我的?(?:名字|姓名)|我的?名(?:叫|字)|my (?:full )?name|who am i/i, /^(?:name|姓名|名字)\s*[:：]|(?:我|用户)(?:的名字是|叫|名叫|名字叫)|my name is/i],
  [/叫我|称呼我|我的?(?:昵称|外号)|call me|my nickname/i, /nickname:|昵称|称呼|叫我|喊我|call me/i],
  [/生日|出生|我(?:是|要)?(?:哪天|何时|什么时候|几月几号).{0,4}吹蜡烛|birthday|born/i, /birthday:|生日|出生|born/i],
  [/多大|几岁|我的?年龄|how old am i|my age/i, /age:|年龄|\d+\s*岁|years old/i],
  [/我(?:现在|目前)?(?:家|住|在|来自|搬到|搬去).{0,5}(?:哪|什么地方)|我的?(?:常住地|现居地|住处|住所)|哪个城市|where (?:do i live|am i (?:from|based))/i, /(?:city|location):|城市|常住|现居|住在|搬到|搬去了|家在|来自|居住|live in|from /i],
  [/我的?工作|职业|我做什么|我(?:现在|目前)?(?:是)?(?:做|干|从事)的?(?:哪一?行|什么行业)|what (?:do i do for|line of work am i in)|my job/i, /occupation:|职业|工作|从事|上班|job|work as/i],
  [/我.{0,8}(?:喜欢|爱|常|不|不能).{0,4}吃|忌口|过敏|不能碰|吃什么|\b(?:food|eat|allerg(?:y|ic))\b/i, /food:|口味|忌口|过敏|不能碰|吃|海鲜|香菜|辣|food|eat|allerg(?:y|ic)/i],
  [drinkRequest, drinkEvidence],
  [/我的?爱好|我平时|我喜欢什么|我的?兴趣|my hobbies|what do i like/i, /hobb(?:y|ies):|兴趣|爱好|喜欢|偏爱|热爱|enjoy|i like/i],
  [/我(?:家)?(?:的|养的)?(?:宠物|毛孩子|猫|狗)(?:叫|是|多大|几岁|什么品种)|我养(?:了|着|过|的是)(?:什么|啥|几只)|(?:记得|知道|忘了).{0,6}我(?:家)?(?:养的|的)?(?:宠物|猫|狗)|(?:what|which|remember).{0,15}my (?:pet|cat|dog)|my (?:pet|cat|dog)(?:'s)? name|what (?:pet|cat|dog) do i have/i, /pet:|宠物|毛孩子|养(?:了|着|过)?|猫|狗|金毛|柯基|布偶|橘猫|柴犬|\b(?:cat|dog|pet)\b/i],
  [/我(?:读|上|念|考|毕业)(?:的是|的|在|于|过)?(?:哪|什么|啥).{0,4}(?:学校|大学|学院|专业)|我的?(?:学校|大学|母校|专业)(?:是|叫|在)(?:什么|啥|哪)|(?:记得|知道|忘了).{0,6}我(?:的|读的|上的)?(?:学校|大学|专业)|(?:what|which|remember).{0,18}my (?:school|major|university|college)|what (?:school|university|college|major) (?:do|did|am) i/i, /school:|major:|大学|学院|专业|就读|毕业|考研|考公|\b(?:school|major|university|college)\b/i],
  [/(?:记得|知道|提过|说过).{0,6}(?:重要的人|身边的人)|我(?:提过|说过)?(?:哪些|什么)?(?:重要的人|身边的人)|important people in my life/i, /重要的人:|Important person:/i],
];
// An explicit relationship or pet is stronger evidence than a single
// character. Keep the aliases specific so asking about a cat won't boost a dog.
const personalSubjects: Array<[RegExp,RegExp,string[]]> = [
  [/我(?:家)?(?:的|养的)?(?:那只|小)?猫(?!腻|步|眼)|\bmy cat\b/i, /猫(?!腻|步|眼)|布偶|英短|美短|\bcat\b/i, ["猫","布偶","英短","美短","cat"]],
  [/我(?:家)?(?:的|养的)?(?:那只|小)?狗(?!血|腿)|\bmy dog\b/i, /狗(?!血|腿)|金毛|柯基|柴犬|\bdog\b/i, ["狗","金毛","柯基","柴犬","dog"]],
  [/我的?姐(?!夫)/, /姐姐|我姐(?!夫)|堂姐|表姐/, ["姐姐","我姐"]],
  [/我的?妹(?!夫)/, /妹妹|我妹(?!夫)|堂妹|表妹/, ["妹妹","我妹"]],
  [/我的?哥/, /哥哥|我哥|堂哥|表哥/, ["哥哥","我哥"]],
  [/我的?弟/, /弟弟|我弟/, ["弟弟","我弟"]],
  [/我的?(?:妈|母亲)/, /妈妈|我妈|母亲/, ["妈妈","我妈","母亲"]],
  [/我的?(?:爸|父亲)/, /爸爸|我爸|父亲/, ["爸爸","我爸","父亲"]],
];
function personalSubject(message: string) {
  const explicit = /(?:叫(?:什么|啥)|名字|是谁|在哪|多大|几岁|还记得|记不记得|怎么样了|\b(?:what|which|remember|name)\b)/i.test(message);
  return personalSubjects.find(([ask]) => {
    const match = ask.exec(message);
    if (!match) return false;
    // “我的猫呢” is a query. “我妈还在住院呢” is a disclosure.
    return explicit || /^(?:猫|咪|狗|妈|爸|姐|妹|哥|弟)?呢[？?。！!\s]*$/.test(message.slice(match.index + match[0].length));
  });
}

// Treat a request for a personal recommendation as a retrieval hint only.
// It should not switch a conversational request to factual Q&A.
function wantsUsualDrink(text: string) {
  return /(?:饮品|饮料|喝的|点杯|选杯|咖啡|奶茶|drink)/i.test(text) &&
    /(?:按|照|根据).{0,3}我.{0,6}(?:口味|习惯|偏好|喜好)|我(?:平时|以前|常点|惯喝)|my usual|based on my taste/i.test(text);
}

const aboutMe = /(?:你|还|都)?记得(?:关于)?我(?:的)?(?:什么|哪些|多少|啥|吗|嘛|的事)|关于我.{0,5}(?:记得|知道|了解)|你对我(?:了解|知道)|你(?:还)?记(?:住|下)了(?:我|什么|哪些)|what (?:else )?do you (?:know|remember) about me|do you remember me/i;
export const asksMemory = (message: string) => aboutMe.test(message) || !!personalSubject(message) ||
  /(?:你|还|能|都|可|不)记得|记不记得|你忘了|remember me|do you remember/i.test(message) ||
  (/[?？]|什么|几|哪|啥|谁|多少|怎么|吗|多大|how|what|where/i.test(message) && fields.some(([ask]) => ask.test(message)));

// Expand common questions for the database shortlist as well as final ranking.
export function recallAliases(message: string) {
  const subject = personalSubject(message);
  if (subject) return subject[2];
  const aliases = [
    ["我叫","名字","my name"], ["叫我","称呼","call me"], ["生日","出生","birthday"],
    ["岁","years old"], ["住在","常住","现居","搬到","搬去","家在","来自","live in"],
    ["工作","职业","上班","work as"], ["吃","过敏","忌口","口味","food","allergy"],
    drinkAliases, ["爱好","喜欢","兴趣","enjoy"],
    ["宠物","毛孩子","猫","狗","养","宠物犬","布偶","金毛","柯基","pet","cat","dog"], ["学校","大学","专业","school","major"],
    ["重要的人","Important person"],
  ];
  const drink = wantsUsualDrink(message);
  return fields.flatMap(([ask], i) => ask.test(message) || (ask === drinkRequest && drink) ? aliases[i] : []);
}

// When an exact, current fact already answers a single-field question,
// don't let partial matches like a relative's new job fill the spare slots.
const directFacts: [RegExp, string][] = [
  [/^我(?:的)?(?:职业|工作)(?:是|叫)?(?:什么|啥)$|^我(?:现在|目前)?是?(?:做|干|从事)的?(?:哪一?行|什么行业)的?$|^what do i do for (?:work|a living)$/i, "occupation"],
  [/^我(?:现在|目前)?住在?哪(?:儿|里|个城市)?$|^我的?(?:常住地|现居地)是?哪(?:儿|里|个城市)?$|^where do i live$/i, "city"],
  [/^我叫(?:什么|啥)(?:名字)?$|^我的名字是(?:什么|啥)$|^what(?:'s| is) my name$/i, "name"],
  [/^我的?生日是?(?:哪天|几月几号|什么时候)$|^when(?:'s| is) my birthday$/i, "birthday"],
];

export function directVoiceFact(message: string, entries: Entry[]) {
  const simple = message.trim().replace(/^(?:你还记得|你知道|还记得)/, "")
    .replace(/(?:来着|吗|呢)?[？?。！!]*$/, "");
  const field = directFacts.find(([re]) => re.test(simple))?.[1];
  return field && entries.find(e => e.kind === "shared" && e.speaker === "user" && e.factKey === field);
}

export function currentVoiceFacts(entries: Entry[]) {
  // Some legacy profile clocks describe an entire profile, so a later unrelated
  // edit isn't evidence that an individual field supersedes a first-hand quote.
  const key = (entry: Entry) => {
    if (entry.factKey) return entry.factKey;
    if (entry.kind !== "shared" || entry.speaker !== "user") return;
    const label = /^(name|姓名|名字|nickname|昵称|city|城市|birthday|生日|occupation|职业|工作)\s*[:：]/i.exec(entry.quote)?.[1]?.toLowerCase();
    if (label) return ({姓名:"name", 名字:"name", 昵称:"nickname", 城市:"city", 生日:"birthday", 职业:"occupation", 工作:"occupation"} as Record<string,string>)[label] || label;
    const text = entry.quote.trim().replace(/^(?:(?:对了|其实|顺便说一下|顺便一提|嗯|那个|by the way|actually)[，,、\s]+)+/i, "");
    if (/[？?]|什么|吗|么|如果|假如|可能|以前|曾经|哪里|哪儿|哪座|谁|[，,。].+/.test(text)) return;
    if (/^(?:(?:现在|目前)?我(?:现在|目前|已经)?(?:住在|搬到|搬去了)|(?:现在|目前)(?:已经)?(?:住在|搬到|搬去了)|i (?:now )?live in )/i.test(text)) return "city";
    if (/^(?:我叫(?!他|你|她|人|了)|我的名字是|我名叫|my name is )/i.test(text)) return "name";
    if (/^(?:我的?生日是|my birthday is )/i.test(text)) return "birthday";
    if (/^(?:以后)?(?:请)?(?:叫我|称呼我|call me )/i.test(text)) return "nickname";
    if (/^(?:我的?(?:工作|职业)是|i work as )/i.test(text)) return "occupation";
  };
  const current = new Map<string,Entry>();
  for (const entry of entries) {
    const field = key(entry);
    if (!field) continue;
    const prior = current.get(field);
    const time = (e: Entry) => e.note === "profile" ? -1 : Date.parse(e.at || "") || 0;
    if (!prior || time(entry) > time(prior)) current.set(field, entry);
  }
  return entries.filter(entry => {
    const field = key(entry);
    return !field || current.get(field) === entry;
  });
}

export function recallScorer(user: string) {
  const subject = personalSubject(user);
  const matches = asksMemory(user) ? fields.filter(([question]) => question.test(user)) : [];
  const drink = wantsUsualDrink(user);
  const broad = aboutMe.test(user);
  return (entry: Entry) => {
    if (entry.kind !== "shared") return 0;
    if (subject) return subject[1].test(entry.quote) || subject[1].test(entry.topic) ? 32 : 0;
    if (drink && entry.speaker === "user" && drinkEvidence.test(entry.quote)) return 24;
    if (matches.some(([, pattern]) => pattern.test(entry.quote) || pattern.test(entry.topic))) {
      return entry.speaker === "user" && entry.factKey ? 36 : 32;
    }
    return broad ? (entry.speaker === "user" ? 6 : 2) : 0;
  };
}

function formatPersonNote(person: ImportantPerson, locale: "zh" | "en"): Entry | null {
  const name = person.name.trim();
  if (!name) return null;
  const relation = person.relation?.trim() || "";
  const latestUpdate = person.updates.map((u) => u.text.trim()).find(Boolean) || "";
  const extra = person.extraDetails.map(([label, value]) => `${label}: ${value}`).slice(0, 2).join(" / ");
  const detail = [latestUpdate, extra].filter(Boolean).join(" · ");
  const quote = locale === "zh"
    ? `重要的人: ${name}${relation ? `（${relation}）` : ""}${detail ? ` · ${detail}` : ""}`
    : `Important person: ${name}${relation ? ` (${relation})` : ""}${detail ? ` · ${detail}` : ""}`;
  if (!isUserScopedMemoryText(quote)) return null;
  return {
    id: "note:person:" + person.id,
    kind: "shared",
    speaker: "user",
    note: "profile",
    at: person.updated_at || undefined,
    topic: name.slice(0, 18),
    quote: quote.slice(0, 500),
  };
}

type WebScope = {userId:string; companionId:string; sessionId:string};

// A legacy profile can mix manually entered people with chat-derived updates.
// Never treat a derived note as manual just because its container is a profile.
async function eligibleWebPeople(raw: unknown[], admin: any, scope: WebScope, signal: AbortSignal) {
  const people = raw.flatMap(item => {
    const parent = item && typeof item === "object" ? (item as {source_message_id?:unknown}).source_message_id : null;
    return normalizePeopleList([item]).map(person => ({
      person, source:typeof parent === "string" && parent.trim() ? parent : undefined,
    }));
  });
  const sources = new Set<string>();
  const voiceTurns = new Set<string>();
  for (const {person,source} of people) {
    if (source) sources.add(source);
    for (const update of person.updates) {
      if (update.source_message_id) sources.add(update.source_message_id);
      if (update.voice_turn_id) voiceTurns.add(update.voice_turn_id);
    }
  }
  const ids = [...sources];
  const verified = new Set<string>();
  for (let i=0; i<ids.length && !signal.aborted; i+=80) {
    try {
      const batch = ids.slice(i,i+80);
      const {data,error} = await admin.from("chat_turns")
        .select("user_message_id,session_id,chat_sessions!inner(title)")
        .eq("user_id",scope.userId).eq("companion_id",scope.companionId).eq("session_id",scope.sessionId)
        .eq("excluded",false).eq("is_ephemeral",false).eq("allow_memory",true)
        .not("assistant_message_id","is",null).in("user_message_id",batch).abortSignal(signal);
      if (!error && Array.isArray(data)) for (const row of data) {
        if (row.session_id===scope.sessionId && batch.includes(row.user_message_id) &&
            typeof row.chat_sessions?.title==="string" && !/^QQ\s*·/i.test(row.chat_sessions.title)) {
          verified.add(row.user_message_id);
        }
      }
    } catch { /* Unverified updates stay out. Independent manual records remain available. */ }
  }
  const voiceIds = [...voiceTurns];
  const verifiedVoiceTurns = new Set<string>();
  for (let i=0; i<voiceIds.length && !signal.aborted; i+=80) {
    try {
      const batch = voiceIds.slice(i,i+80);
      const runQuery = (withPaused: boolean) => {
        let q = admin.from("chat_turns")
          .select("id,session_id,chat_sessions!inner(title)")
          .eq("user_id",scope.userId).eq("companion_id",scope.companionId).eq("session_id",scope.sessionId)
          .eq("excluded",false).eq("is_ephemeral",false).eq("allow_memory",false);
        if (withPaused) q = q.eq("memory_paused",false);
        return q.not("assistant_message_id","is",null).in("id",batch).abortSignal(signal);
      };
      let res = await runQuery(true);
      if (res.error?.code === "42703" || res.error?.code === "PGRST204") res = await runQuery(false);
      if (!res.error && Array.isArray(res.data)) for (const row of res.data) {
        if (row.session_id===scope.sessionId && batch.includes(row.id) &&
            typeof row.chat_sessions?.title==="string" && !/^QQ\s*·/i.test(row.chat_sessions.title)) {
          verifiedVoiceTurns.add(row.id);
        }
      }
    } catch { /* Unverified updates stay out. */ }
  }
  return people.flatMap(({person,source}) => {
    const updates = person.updates.filter(u => {
      if (u.voice_turn_id) return verifiedVoiceTurns.has(u.voice_turn_id);
      const origin = u.source_message_id || source;
      return !origin || verified.has(origin);
    });
    const hidden = !!(source && !verified.has(source)) || updates.length !== person.updates.length;
    if (hidden && !updates.length) return [];
    // Relation and extra fields have no per-field source on a mixed record.
    return [{...person,updates,...(hidden && {relation:"",extraDetails:[],updated_at:updates[0]?.at || null})}];
  });
}

// Only web calls with an authenticated, owner-scoped client supply these notes.
// A legacy chat-derived fact must still have a usable, non-private source.
// Manual edits and flattened profile values are independent records.
export async function readWebNotes(webDb: any, admin: any, scope: WebScope,
  now: Date, locale: "zh" | "en", recallIds?: () => Promise<string[] | null>): Promise<Entry[]> {
  const signal = AbortSignal.timeout(1800);
  const rawPeople: unknown[] = [];
  const records = await listMemoryRecords(webDb, [scope.companionId], now, undefined, signal, {
    recallIds,
    onRawPeople: (cid,people) => { if (cid===scope.companionId) rawPeople.push(...people); },
  });
  const [eligible, people] = await Promise.all([
    eligibleWebNotes(records,admin,scope,now,signal),
    eligibleWebPeople(rawPeople,admin,scope,signal),
  ]);
  const peopleEntries = people.slice(0,20).flatMap(person => formatPersonNote(person,locale) ?? []);
  const noteEntries: Entry[] = eligible.map(r => ({
    id: "note:" + r.id, kind: "shared", speaker: "user",
    note: r.record_type === "profile" ? "profile" : r.provenance === "user_edit" ? "manual" : "archive",
    pinned: !!r.is_pinned, at: r.effective_at || r.updated_at,
    topic: displayMemoryText(r.summary, locale).split(" · ")[0].slice(0, 18), quote: r.summary.slice(0, 500),
  }));
  return [...noteEntries, ...peopleEntries];
}

function isWebNoteExpired(r: ConsoleMemoryRecord, now: Date): boolean {
  // Pinned core memories never decay from heuristic transient text rules,
  // while an explicit past valid_until timestamp still retires cleanly.
  if (r.is_pinned) {
    if (!r.valid_until) return false;
    const untilMs = Date.parse(r.valid_until);
    return Number.isFinite(untilMs) && now.getTime() > untilMs;
  }
  return isExpiredTransientMemory(
    r.summary, r.effective_at || r.updated_at, now, undefined,
    { eventDate: r.event_date, validUntil: r.valid_until },
  );
}

// Keep management badges and production retrieval on the same eligibility rules.
export async function eligibleWebNotes(input: ConsoleMemoryRecord[], admin: any,
  scope: { userId: string; companionId: string }, now: Date, signal: AbortSignal) {
  const records = input.filter(r => r.companion_id === scope.companionId && !isWebNoteExpired(r, now));
  const direct = (r: ConsoleMemoryRecord) => r.record_type === "profile" || r.provenance === "user_edit";
  const derived = records.filter(r => !direct(r) && r.source_message_id && r.source_session_id);
  const verified = new Set<string>();
  // Keep each request URL well under common gateway limits, and verify batches concurrently.
  const batches: ConsoleMemoryRecord[][] = [];
  for (let i = 0; i < derived.length; i += 80) batches.push(derived.slice(i, i + 80));
  if (batches.length && !signal.aborted) {
    const results = await Promise.all(
      batches.map(async (batch) => {
        if (signal.aborted) return [];
        const { data, error } = await admin.from("chat_turns")
          .select("user_message_id,session_id,chat_sessions!inner(title)")
          .eq("user_id", scope.userId).eq("companion_id", scope.companionId)
          .eq("excluded", false).eq("is_ephemeral", false).eq("allow_memory", true)
          .not("assistant_message_id", "is", null)
          .in("user_message_id", batch.map(r => r.source_message_id)).abortSignal(signal);
        return !error && Array.isArray(data) ? data : [];
      }),
    );
    for (const rows of results) {
      for (const row of rows) {
        if (typeof row.chat_sessions?.title === "string" && !/^QQ\s*·/i.test(row.chat_sessions.title))
          verified.add(row.session_id + "/" + row.user_message_id);
      }
    }
  }
  return records.filter(r => direct(r) || verified.has(r.source_session_id + "/" + r.source_message_id));
}
