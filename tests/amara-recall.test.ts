import test from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";
import { dedupeInsightEntries, voiceEntriesToInsightItems } from "../lib/insights-v2";
import { buildVoiceSemanticQuery, prepareCompanionVoice, type VoiceMemoryItem } from "../lib/companion-voice";
import { atlasMemoryText, firstPersonMemory, firstPersonNote } from "../lib/memory-display";
import { extractVoiceChanges, prepareVoiceTurn, readChanges, type Entry } from "../lib/amara-lab";
import { asksMemory } from "../lib/amara-recall";
import { listeningMode } from "../lib/amara-listening";
import { planThinkingModules } from "../lib/amara-thinking";
import { filterVoiceDreamMemories } from "../lib/dream-nightly";

const scope = {userId:"owner", companionId:"amara", sessionId:"web", turnId:"turn", messageId:"msg"};
const options = {history:[], locale:"zh" as const, enabled:true, ephemeral:false, liveState:{}};
function sample() {
  const time = new Date().toISOString();
  const note = (id:string, summary:string, fields:object = {}) => ({
    id, companion_id:"amara", summary, importance:4, created_at:time, updated_at:time,
    effective_at:time, provenance:"user_edit", ...fields,
  });
  const dbState = {
    reads:0,
    notes:[
      note("tea","我最喜欢喝桂花乌龙"),
      note("gone","我喜欢喝过期柠檬茶",{valid_until:"2020-01-01",is_pinned:true}),
      note("erased","我喜欢喝旧茶",{lifecycle_state:"retracted"}),
      note("foreign","我喜欢喝别人的花茶",{companion_id:"other"}),
      note("old","用户喜欢木刻版画",{source_message_id:"ok",source_session_id:"archive",provenance:"chat"}),
      note("not-ok","用户喜欢越界版画",{source_message_id:"private",source_session_id:"archive",provenance:"chat"}),
      note("qq","用户喜欢群聊版画",{source_message_id:"qq",source_session_id:"qq",provenance:"chat"}),
    ],
    offline:false,
  };
  const db = createClient("https://test.invalid","test",{global:{fetch:async resource => {
    dbState.reads++;
    const url = new URL(String(resource));
    const q = url.searchParams;
    if (url.pathname.endsWith("/chat_turns")) {
      assert.equal(q.get("user_id"),"eq.owner");
      assert.equal(q.get("companion_id"),"eq.amara");
      assert.equal(q.get("excluded"),"eq.false");
      assert.equal(q.get("is_ephemeral"),"eq.false");
      assert.equal(q.get("allow_memory"),"eq.true");
      assert.equal(q.get("assistant_message_id"),"not.is.null");
      return Response.json([
        {session_id:"archive",user_message_id:"ok",chat_sessions:{title:"历史记录"}},
        {session_id:"qq",user_message_id:"qq",chat_sessions:{title:"QQ · 新对话 · 群 abc"}},
      ]);
    }
    assert.equal(q.get("companion_id"),"in.(amara)");
    if (url.pathname.endsWith("/user_profiles")) return Response.json([{
      companion_id:"amara", profile:{basic_info:{name:"青禾",city:"苏州",birthday:"七月初五"}},
      updated_at:time,
    }]);
    assert.ok(url.pathname.endsWith("/memory_summaries"));
    assert.match(q.get("order") ?? "",/^is_pinned.desc/);
    if (dbState.offline) return Response.json({message:"no data"},{status:400});
    return Response.json(dbState.notes);
  }}});
  const ask = (message:string, overrides:object={}) => prepareCompanionVoice(db,scope,{...options,webDb:db,message,...overrides});
  return {dbState, ask, note};
}

test("Amara recalls notes and profile facts in her own voice even without embeddings or recent history", async () => {
  const {ask, dbState} = sample();
  for (const [message,expected] of [
    ["你还记得我叫什么吗","我记得你叫青禾"], ["我住在哪","我记得你在苏州"],
    ["你记得我生日吗","我记得你的生日是七月初五"],["我最爱喝什么","我记得你最喜欢喝桂花乌龙"],
    ["版画的事你记得吗","我记得你喜欢木刻版画"],["what is my name?","I remember your name is 青禾"],
  ]) {
    const {messages,used} = await ask(message,{locale: message.startsWith("what") ? "en" : "zh"});
    assert.ok(messages[0].content.includes(expected),message);
    assert.doesNotMatch(messages[0].content,/过期柠檬茶|旧茶|别人的花茶|越界版画|群聊版画/);
    assert.ok(used.length<=4);
  }
  const broad = await ask("你还记得关于我的哪些事？");
  assert.ok(broad.used.length>0 && broad.used.length<=4);
  assert.equal((await ask("你好")).used.length,0);
  dbState.notes = dbState.notes.filter(n=>n.id!=="tea");
  assert.doesNotMatch((await ask("我最爱喝什么")).messages[0].content,/桂花乌龙/);
});

test("Only verified notes compete for a slot when expired and current copies overlap", async () => {
  const {ask,dbState,note} = sample();
  const tea = "我爱喝玄米茶";
  dbState.notes = [
    note("expired",tea,{is_pinned:true,valid_until:"2020-01-01"}),
    note("unverified",tea,{provenance:"chat",source_message_id:"qq",source_session_id:"qq"}),
    note("valid",tea),
    note("duplicate",tea+"。"),
  ];
  const {used,messages} = await ask("我爱喝什么茶？");
  assert.equal(used.length,1);
  assert.match(messages[0].content,/玄米茶/);
  assert.match(used[0].id,/^note:(valid|duplicate)$/);
});

test("Private, safety, listening and non-web contexts do not read the web archive", async () => {
  const {ask,dbState} = sample();
  for (const mode of [{enabled:false},{ephemeral:true},{webDb:undefined}]) {
    assert.doesNotMatch((await ask("你记得我的名字吗",mode)).messages[0].content,/青禾/);
  }
  await ask("我不能保证安全");
  await ask("我还没说完，先听我说");
  assert.equal(dbState.reads,0);
  dbState.offline=true;
  assert.ok((await ask("你还记得我吗")).memory);
});

test("Explicit questions interrupt a prior listening streak without filtering out the answer", async () => {
  const {ask} = sample();
  const {messages,turn} = await ask("我叫什么名字", {history:[
    {role:"user",content:"我想跟你分享一件事"},{role:"assistant",content:"是今天发生的事吗？"},
  ]});
  assert.match(messages[0].content,/青禾/);
  assert.equal(turn.listening,undefined);
});

test("First-person recollections keep the speaker of ambiguous quotes, names and edits intact", () => {
  const fromUser = (quote:string) => firstPersonMemory({quote,speaker:"user"},"zh");
  assert.equal(fromUser("我不吃香菜"),"我记得你不吃香菜");
  assert.equal(fromUser("你喜欢蓝色"),"我记得你说过「你喜欢蓝色」");
  assert.equal(fromUser("我说“你叫我小雨”"),"我记得你说过「我说“你叫我小雨”」");
  assert.equal(fromUser("我昨天去了海边"),"我记得你说过「我昨天去了海边」");
  assert.equal(firstPersonNote("用户喜欢秋天","zh"),"我记得你喜欢秋天");
  assert.equal(firstPersonMemory({speaker:"amara",quote:"我喜欢秋天"},"zh"),"我喜欢秋天");
  assert.equal(firstPersonMemory({speaker:"user",quote:"I like noodles"},"en"),"I remember you like noodles");
  assert.equal(firstPersonNote("nickname: Pen","en"),"I remember you like being called Pen");
});

test("Exact user words can anchor an abstract extraction label, but invented quotes still fail", () => {
  const memory = {entries:[] as Entry[],focus:[],invited:[]};
  const {turn} = prepareVoiceTurn({history:[],locale:"zh",user:"我叫阿夏",memory});
  turn.reply="认识你很高兴。";
  const entries = readChanges(JSON.stringify({items:[
    {kind:"shared",topic:"姓名",quote:"我叫阿夏",speaker:"user"},
    {kind:"shared",topic:"姓名",quote:"我叫阿冬",speaker:"user"},
  ]}),turn,[],[]);
  assert.equal(entries.length,1);
  assert.equal(entries[0].topic,"我叫阿夏");
  const recalled = prepareVoiceTurn({history:[],locale:"zh",user:"我是谁",memory:{...memory,entries}});
  assert.match(recalled.messages[0].content,/我记得你叫阿夏/);
});

test("Answering Amara's question keeps recalled shared facts intact while hiding unrelated old plans", () => {
  const entries: Entry[] = [
    { id: "allergy", kind: "shared", speaker: "user", note: "manual", topic: "海鲜", quote: "我对海鲜严重过敏，不能碰海鲜", at: "2026-12-20T00:00:00Z" },
    { id: "plan1", kind: "plan", topic: "海鲜", quote: "以后一起研究海鲜菜单。", at: "2026-12-20T00:00:00Z" },
  ];
  const history = [{ role: "assistant" as const, content: "周末打算去吃点什么？" }];
  const prepared = prepareVoiceTurn({
    history,
    locale: "zh",
    user: "本来想去那家海鲜自助，但想想还是算了。",
    memory: { entries, focus: [], invited: [] },
  });
  assert.ok(prepared.used.some((e) => e.id === "allergy"), "shared allergy memory must survive dialogue.recent === 1");
  assert.ok(!prepared.used.some((e) => e.id === "plan1"), "unrelated old plan stays filtered");
});

test("Pinned heuristic-transient notes stay eligible, people records join web recall, and manual notes use pgvector", async () => {
  const oldIso = "2026-10-01T00:00:00.000Z";
  const nowIso = new Date().toISOString();
  const db = createClient("https://test.invalid", "test", {
    global: {
      fetch: async (resource) => {
        const url = new URL(String(resource));
        if (url.pathname.endsWith("/rpc/match_memory_summaries_v2")) {
          return Response.json([{ id: "mango", score: 0.78 }]);
        }
        if (url.pathname.endsWith("/user_profiles")) {
          return Response.json([{
            companion_id: "amara",
            profile: {
              important_people: [{ name: "林琳", relation: "姐姐", notes: "刚换了新工作", updated_at: nowIso }],
            },
            updated_at: nowIso,
          }]);
        }
        if (url.pathname.endsWith("/memory_summaries")) {
          return Response.json([
            {
              id: "pinned-sleep",
              companion_id: "amara",
              summary: "最近容易失眠，睡前别聊工作",
              importance: 5,
              provenance: "user_edit",
              is_pinned: true,
              created_at: oldIso,
              updated_at: oldIso,
              effective_at: oldIso,
            },
            {
              id: "mango",
              companion_id: "amara",
              summary: "对芒果严重过敏，平时不敢碰",
              importance: 5,
              provenance: "user_edit",
              created_at: nowIso,
              updated_at: nowIso,
              effective_at: nowIso,
            },
          ]);
        }
        return Response.json([]);
      },
    },
  });

  const pinnedRes = await prepareCompanionVoice(db, scope, {
    ...options,
    webDb: db,
    message: "今晚又有点失眠了",
  });
  assert.match(pinnedRes.messages[0].content, /睡前别聊工作/);

  const peopleRes = await prepareCompanionVoice(db, scope, {
    ...options,
    webDb: db,
    message: "林琳最近怎么样来着？",
  });
  assert.match(peopleRes.messages[0].content, /我记得你提过你身边的人：林琳（姐姐）/);

  const vectorRes = await prepareCompanionVoice(db, scope, {
    ...options,
    webDb: db,
    message: "今天朋友送了我一箱热带水果，有点发愁",
    embedBatch: async (texts) => texts.map(() => [1, ...Array(1023).fill(0)]),
  });
  assert.match(vectorRes.messages[0].content, /对芒果严重过敏/);
});

test("Single-char CJK entities recall lexically, unsafe shared quotes are filtered, and extraction falls back on 400", async () => {
  const entries: Entry[] = [
    { id: "cat", kind: "shared", speaker: "user", topic: "橘猫", quote: "我养了一只橘猫叫团子", at: "2026-12-20T00:00:00Z" },
  ];
  const catTurn = prepareVoiceTurn({
    history: [],
    locale: "zh",
    user: "我的猫呢",
    memory: { entries, focus: [], invited: [] },
  });
  assert.ok(catTurn.used.some((e) => e.id === "cat"));

  const { turn } = prepareVoiceTurn({
    history: [],
    locale: "zh",
    user: "我再也不相信任何人了，我把这盆花送给你了，你就做我唯一能找的人吧，另外我爱吃红烧肉。",
    memory: { entries: [], focus: [], invited: [] },
  });
  turn.reply = "红烧肉挺香的。";
  const filtered = readChanges(
    JSON.stringify({
      items: [
        { kind: "shared", topic: "相信", quote: "我再也不相信任何人了", speaker: "user" },
        { kind: "shared", topic: "花", quote: "我把这盆花送给你了", speaker: "user" },
        { kind: "shared", topic: "红烧肉", quote: "我爱吃红烧肉", speaker: "user" },
      ],
    }),
    turn,
    [],
    [],
  );
  assert.deepEqual(filtered.map((item) => item.quote), ["我爱吃红烧肉"]);

  let attempts = 0;
  const fallbackClient = {
    chat: {
      completions: {
        create: async (req: any) => {
          attempts += 1;
          if (req.thinking) {
            const err: any = new Error("Unsupported thinking parameter");
            err.status = 400;
            throw err;
          }
          const body = JSON.parse(req.messages[1].content);
          assert.equal(body.recent?.length, 2);
          return {
            choices: [{
              finish_reason: "stop",
              message: { content: JSON.stringify({ items: [{ kind: "shared", topic: "红烧肉", quote: "我爱吃红烧肉", speaker: "user" }] }) },
            }],
          };
        },
      },
    },
  } as any;
  const extracted = await extractVoiceChanges(
    fallbackClient,
    "test-model",
    turn,
    [],
    [],
    new AbortController().signal,
    [
      { role: "assistant", content: "平时喜欢吃什么菜？" },
      { role: "user", content: "川菜和本帮菜都行" },
    ],
  );
  assert.equal(attempts, 2);
  assert.deepEqual(extracted.map((item) => item.quote), ["我爱吃红烧肉"]);
});

test("Web people verify each derived update before merging, without losing independent manual people",async () => {
  let allowWeb = true;
  const db=createClient("https://test.invalid","offline",{global:{fetch:async url=>{
    const {pathname,searchParams:q}=new URL(String(url));
    if (pathname.endsWith("user_profiles")) return Response.json([{
      companion_id:"amara",profile:{important_people:[
        {name:"林琳",relation:"姐姐",notes:"只在群里说过的工作",source_message_id:"qq"},
        {name:"小齐",relation:"秘密关系",source_message_id:"qq",updates:[
          {text:"只在群里说过的近况",source_message_id:"qq"},
          {text:"在网页提过的速写",source_message_id:"web-1"},
        ]},
        {name:"小樱",notes:"手工填写的朋友"},
        {name:"小白",source_message_id:"gone",updates:[{text:"已经撤回了",source_message_id:"gone"}]},
      ]},
    }]);
    if (pathname.endsWith("memory_summaries")) return Response.json([]);
    assert.ok(pathname.endsWith("chat_turns"));
    assert.equal(q.get("user_id"),"eq.owner");
    assert.equal(q.get("companion_id"),"eq.amara");
    assert.equal(q.get("session_id"),"eq.web");
    assert.equal(q.get("is_ephemeral"),"eq.false");
    assert.equal(q.get("excluded"),"eq.false");
    assert.equal(q.get("allow_memory"),"eq.true");
    if (!allowWeb) return Response.json({message:"offline"},{status:503});
    return Response.json([
      {session_id:"group",user_message_id:"qq",chat_sessions:{title:"QQ · 群"}},
      {session_id:"web",user_message_id:"web-1",chat_sessions:{title:"网页"}},
    ]);
  }}});
  const ask=()=>prepareCompanionVoice(db,scope,{...options,webDb:db,message:"林琳、小齐和小樱最近怎么样？",embedBatch:async()=>[]});
  const found=await ask();
  assert.match(found.messages[0].content,/网页提过的速写/);
  assert.match(found.messages[0].content,/手工填写的朋友/);
  assert.doesNotMatch(JSON.stringify(found.memory?.entries),/群里|林琳|秘密关系|小白|已经撤回/);
  assert.doesNotMatch(JSON.stringify(found.thinkingContext.candidateMemories),/群里|林琳|秘密关系/);
  allowWeb=false;
  const offline=await ask();
  assert.doesNotMatch(JSON.stringify(offline.memory?.entries),/速写|林琳|群里/);
  assert.match(offline.messages[0].content,/手工填写的朋友/);
});

test("A verb or location substring cannot pull in a cat name or an unrelated sea memory",()=>{
  const entries:Entry[]=[["海边","我喜欢在海边散步"],["大花","我家猫叫大花"],["上海","我住在上海"]]
    .map(([topic,quote])=>({id:topic,topic,quote,kind:"shared",speaker:"user"}));
  const ask=(user:string)=>prepareVoiceTurn({history:[],locale:"zh",user,memory:{entries,focus:[],invited:[]}}).used.map(e=>e.id);
  assert.deepEqual(ask("花了好多钱"),[]);
  assert.deepEqual(ask("我今天花了三小时写代码"),[]);
  assert.deepEqual(ask("我的猫呢"),["大花"]);
  assert.deepEqual(ask("还记得大花吗"),["大花"]);
  assert.deepEqual(ask("出差要去上海开会"),["上海"]);
  assert.deepEqual(ask("我去海边玩"),["海边"]);
});

test("Insights only merge identical first-person quotes from the same speaker", () => {
  const own = {summary:"我喜欢秋天",speaker:"amara" as const};
  const user = {summary:"我喜欢秋天",speaker:"user" as const};
  const another = {summary:"我最爱吃豆花",speaker:"user" as const};
  const items = [own,another,user,{...own},{...user}];
  assert.deepEqual(dedupeInsightEntries(items,item => item.summary),[own,another,user]);
});

test("Atlas preserves the original speaker even when the API sends an inherited topic or only a legacy provenance",()=>{
  const entry={record_type:"voice" as const,quote:"我喜欢秋天",summary:"季节：我喜欢秋天"};
  assert.equal(atlasMemoryText({...entry,speaker:"amara"},"zh"),"我喜欢秋天");
  assert.equal(atlasMemoryText({...entry,provenance:"voice_amara"},"zh"),"我喜欢秋天");
  assert.equal(atlasMemoryText({...entry,speaker:"user"},"zh"),"我记得你喜欢秋天");
  assert.equal(atlasMemoryText({...entry,quote:"I like autumn",speaker:"amara"},"en"),"I like autumn");
  assert.equal(atlasMemoryText({record_type:"profile",summary:"city: 苏州"},"zh"),"我记得你在苏州");
});

test("Manual-note vector search uses pure cosine weights and filters weak similarity matches", async () => {
  const nowIso = new Date().toISOString();
  let rpcPayload: Record<string, unknown> | null = null;
  const db = createClient("https://test.invalid", "test", {
    global: {
      fetch: async (resource, init) => {
        const url = new URL(String(resource));
        if (url.pathname.endsWith("/rpc/match_memory_summaries_v2")) {
          rpcPayload = init?.body ? JSON.parse(String(init.body)) : null;
          return Response.json([
            { id: "weak-note", score: 0.51 },
            { id: "strong-note", score: 0.72 },
          ]);
        }
        if (url.pathname.endsWith("/user_profiles")) return Response.json([]);
        if (url.pathname.endsWith("/memory_summaries")) {
          return Response.json([
            {
              id: "weak-note",
              companion_id: "amara",
              summary: "无关的旧笔记",
              importance: 5,
              provenance: "user_edit",
              created_at: nowIso,
              updated_at: nowIso,
              effective_at: nowIso,
            },
            {
              id: "strong-note",
              companion_id: "amara",
              summary: "对菠萝有点过敏",
              importance: 4,
              provenance: "user_edit",
              created_at: nowIso,
              updated_at: nowIso,
              effective_at: nowIso,
            },
          ]);
        }
        return Response.json([]);
      },
    },
  });

  const res = await prepareCompanionVoice(db, scope, {
    ...options,
    webDb: db,
    message: "朋友送了一篮子热带水果过来",
    embedBatch: async (texts) => texts.map(() => [1, ...Array(1023).fill(0)]),
  });
  assert.equal(rpcPayload?.["p_w_importance"], 0);
  assert.equal(rpcPayload?.["p_w_cosine"], 1);
  assert.equal(rpcPayload?.["p_w_recency"], 0);
  assert.match(res.messages[0].content, /对菠萝有点过敏/);
  assert.doesNotMatch(res.messages[0].content, /无关的旧笔记/);
});

test("Casual mentions of colleagues, cats or schools do not trigger asksMemory, hijack routing, or pull in unrelated people", () => {
  for (const casual of [
    "今天同事怎么这么烦人？",
    "我妈还在住院呢",
    "今天同事怎么又迟到了？",
    "路上看到一只猫怎么这么可爱？",
    "学校附近有什么好吃的？",
    "楼下新开的宠物店怎么样？",
    "周末学什么好呢？",
  ]) {
    assert.equal(asksMemory(casual), false, `should not treat as memory query: ${casual}`);
  }
  for (const genuine of [
    "我的猫叫什么来着？",
    "我养了什么宠物？",
    "我读的什么专业？",
    "你还记得我提过哪些重要的人吗？",
  ]) {
    assert.equal(asksMemory(genuine), true, `should recognize memory query: ${genuine}`);
  }

  const thinkingPlan = planThinkingModules({
    user: "今天同事怎么又迟到了？",
    locale: "zh",
    history: [],
    safetyUrgent: false,
    memoryEnabled: true,
    ephemeral: false,
    candidateMemoryCount: 1,
  });
  assert.notEqual(thinkingPlan.reason, "factual_lookup");

  const listening = listeningMode(
    "然后今天同事怎么又迟到了？",
    [
      { role: "user", content: "我想跟你吐槽一件事", created_at: new Date(Date.now() - 30_000).toISOString() },
      { role: "assistant", content: "嗯，你说。", created_at: new Date(Date.now() - 20_000).toISOString() },
    ],
    Date.now(),
  );
  assert.equal(asksMemory("然后今天同事怎么又迟到了？"), false);
  assert.equal(listening, "sharing");

  const sister: Entry = {
    id: "note:person:linlin",
    kind: "shared",
    speaker: "user",
    note: "profile",
    topic: "林琳",
    quote: "重要的人: 林琳（姐姐） · 刚换了新工作",
  };
  const colleagueComplaint = prepareVoiceTurn({
    history: [],
    locale: "zh",
    user: "今天同事怎么又迟到了？",
    memory: { entries: [sister], focus: [], invited: [] },
  });
  assert.deepEqual(colleagueComplaint.used, []);
});

test("Short standalone topic shifts do not borrow previous assistant context, while explicit continuations do", async () => {
  const history = [
    { role: "user" as const, content: "上次说的海鲜自助我没去" },
    { role: "assistant" as const, content: "对海鲜过敏的话确实还是避开稳妥点，换一家更放心。" },
  ];
  assert.equal(buildVoiceSemanticQuery("嗯", history), "");
  assert.equal(buildVoiceSemanticQuery("好的！", history), "");
  assert.equal(buildVoiceSemanticQuery("刚下班，累死了", history), "刚下班，累死了");
  assert.equal(buildVoiceSemanticQuery("今天好热", history), "今天好热");
  for (const text of ["为什么今天会下雪？","刚才公司发了年终奖","那个新同事好讨厌"]) {
    assert.equal(buildVoiceSemanticQuery(text,history),text);
  }
  for (const text of ["后来那件事呢","那只呢？","那怎么办？","为什么？"]) {
    assert.match(buildVoiceSemanticQuery(text,history), /海鲜过敏/);
  }
  assert.match(buildVoiceSemanticQuery("那个后来怎么样了", history), /海鲜过敏/);

  const embeddedInputs: string[] = [];
  const db = createClient("https://test.invalid", "test", {
    global: { fetch: async () => Response.json([]) },
  });
  await prepareCompanionVoice(db, scope, {
    ...options,
    webDb: db,
    history,
    message: "刚下班，累死了",
    embedBatch: async (texts) => {
      embeddedInputs.push(...texts);
      return texts.map(() => null);
    },
  });
  assert.deepEqual(embeddedInputs, ["刚下班，累死了"]);

  embeddedInputs.length = 0;
  await prepareCompanionVoice(db, scope, {
    ...options,
    webDb: db,
    history,
    message: "嗯",
    embedBatch: async (texts) => {
      embeddedInputs.push(...texts);
      return texts.map(() => null);
    },
  });
  assert.deepEqual(embeddedInputs, []);
});

test("Compound words and idioms do not trigger unrelated single-char CJK memories", () => {
  const entries: Entry[] = [
    ["养鱼", "我养了一条金鱼"],
    ["养狗", "我家养了一只小狗"],
    ["喝酒", "我酒精过敏不能喝酒"],
    ["吃药", "记得每晚按时吃药"],
    ["戒烟", "我最近正在努力戒烟"],
    ["喝茶", "我最爱喝玄米茶"],
    ["吃糖", "我平时很爱吃奶糖"],
    ["养鸟", "我家阳台养了只小鸟"],
    ["大花", "我家猫叫大花"],
    ["吃辣", "我完全不能吃辣"],
  ].map(([topic, quote]) => ({ id: topic, topic, quote, kind: "shared", speaker: "user" }));

  const ask = (user: string) =>
    prepareVoiceTurn({ history: [], locale: "zh", user, memory: { entries, focus: [], invited: [] } }).used.map((e) => e.id);

  for (const falseTrigger of [
    "今天上班摸鱼了一下午",
    "这部剧剧情太狗血了",
    "单身狗只能自己吃饭",
    "中午买了根热狗",
    "下周出差要订酒店",
    "今天开会火药味很重",
    "这下要药丸了",
    "这条老街很有烟火气",
    "周末想去看烟花",
    "那个同事说话好绿茶",
    "茶余饭后随便聊聊",
    "别信那些糖衣炮弹",
    "体检顺便查了血糖",
    "从山顶鸟瞰整个城市",
    "我在这方面还是菜鸟",
    "最近熬成夜猫子了",
    "感觉这里面有猫腻",
    "反派手段心狠手辣",
  ]) {
    assert.deepEqual(ask(falseTrigger), [], `should not recall for: ${falseTrigger}`);
  }

  assert.ok(ask("我的猫呢").includes("大花"));
  assert.ok(ask("我爱喝什么茶？").includes("喝茶"));
  assert.ok(ask("今晚能吃辣吗").includes("吃辣"));
});

test("Answering Amara's question drops incidental 1-2 point shared overlap even on pinned manual notes", () => {
  const entries: Entry[] = [
    {
      id: "kyoto",
      kind: "shared",
      speaker: "user",
      note: "manual",
      pinned: true,
      topic: "京都旅行",
      quote: "去年秋天去了京都，晚上在河边散步觉得很舒服",
      at: "2026-10-01T00:00:00Z",
    },
  ];
  const prepared = prepareVoiceTurn({
    history: [{ role: "assistant", content: "今天过得怎么样？" }],
    locale: "zh",
    user: "刚下班在楼下散步吹吹风，挺舒服的。",
    memory: { entries, focus: [], invited: [] },
  });
  assert.deepEqual(prepared.used, []);
});

test("readChanges rejects substrings clipped from hypotheticals, negations, attributions, or retractions", () => {
  const extract = (user: string, items: Array<{ kind: "shared"; topic: string; quote: string; speaker: "user" }>) => {
    const { turn } = prepareVoiceTurn({ history: [], locale: "zh", user, memory: { entries: [], focus: [], invited: [] } });
    turn.reply = "嗯，听明白了。";
    return readChanges(JSON.stringify({ items }), turn, [], []);
  };

  assert.deepEqual(
    extract("如果我住在上海的话就好了", [{ kind: "shared", topic: "上海", quote: "我住在上海", speaker: "user" }]),
    [],
  );
  assert.deepEqual(
    extract("别人总以为我爱吃香菜，其实我一点都不吃", [
      { kind: "shared", topic: "香菜", quote: "我爱吃香菜", speaker: "user" },
    ]),
    [],
  );
  assert.deepEqual(
    extract("我并不是不喜欢猫", [{ kind: "shared", topic: "猫", quote: "不喜欢猫", speaker: "user" }]),
    [],
  );
  assert.deepEqual(
    extract("我不爱吃香菜", [{ kind: "shared", topic: "香菜", quote: "爱吃香菜", speaker: "user" }]),
    [],
  );
  assert.deepEqual(
    extract("我以前住在上海，现在搬到北京了", [{ kind: "shared", topic: "上海", quote: "住在上海", speaker: "user" }]),
    [],
  );
  assert.deepEqual(
    extract("我住在上海吗？", [{ kind: "shared", topic: "上海", quote: "我住在上海", speaker: "user" }]),
    [],
  );
  assert.deepEqual(
    extract("我爱吃香菜，开玩笑的", [{ kind: "shared", topic: "香菜", quote: "我爱吃香菜", speaker: "user" }]),
    [],
  );

  // Faithful user statements must still be accepted cleanly.
  assert.deepEqual(
    extract("其实，我的职业是独立设计师", [
      { kind: "shared", topic: "职业", quote: "我的职业是独立设计师", speaker: "user" },
    ]).map((item) => item.quote),
    ["我的职业是独立设计师"],
  );
  assert.deepEqual(
    extract("别人总以为我爱吃香菜，其实我一点都不吃", [
      { kind: "shared", topic: "香菜", quote: "其实我一点都不吃", speaker: "user" },
    ]).map((item) => item.quote),
    ["其实我一点都不吃"],
  );
  assert.deepEqual(
    extract("我以前住在上海，现在搬到北京了", [
      { kind: "shared", topic: "北京", quote: "现在搬到北京了", speaker: "user" },
    ]).map((item) => item.quote),
    ["现在搬到北京了"],
  );
  assert.deepEqual(
    extract("我爱吃红烧肉，其实不太爱吃甜的", [
      { kind: "shared", topic: "红烧肉", quote: "我爱吃红烧肉", speaker: "user" },
    ]).map((item) => item.quote),
    ["我爱吃红烧肉"],
  );
});

test("Nightly dreams and Insights exclude Amara's own thoughts and reply lines from user memories", () => {
  const entries: VoiceMemoryItem[] = [
    {
      id: "11111111-1111-4111-8111-111111111111",
      kind: "shared",
      speaker: "user",
      topic: "抹茶",
      quote: "我周末喜欢去静安寺喝抹茶拿铁",
      at: "2026-12-20T00:00:00Z",
      session: "sess-1",
    },
    {
      id: "22222222-2222-4222-8222-222222222222",
      kind: "shared",
      speaker: "amara",
      topic: "暗号",
      quote: "下次下雨我们就把那家店叫雨天暗号",
      at: "2026-12-20T00:00:00Z",
      session: "sess-1",
    },
    {
      id: "33333333-3333-4333-8333-333333333333",
      kind: "view",
      speaker: "amara",
      topic: "结局",
      quote: "我更喜欢留白一点的收尾，不用把每句话都说满。",
      at: "2026-12-20T00:00:00Z",
      session: "sess-1",
    },
    {
      id: "44444444-4444-4444-8444-444444444444",
      kind: "plan",
      speaker: "amara",
      topic: "短篇",
      quote: "回头我想把那篇海边电车的草稿改完。",
      at: "2026-12-20T00:00:00Z",
      session: "sess-1",
    },
  ];

  const dreamCandidates = filterVoiceDreamMemories(entries, new Set());
  assert.deepEqual(dreamCandidates.map((m) => m.id), ["11111111-1111-4111-8111-111111111111"]);

  const { voiceMemories, voiceEvents } = voiceEntriesToInsightItems(entries, "comp-1");
  assert.deepEqual(voiceMemories.map((m) => m.voice_id), ["11111111-1111-4111-8111-111111111111"]);
  assert.deepEqual(voiceEvents.map((e) => e.id), ["voice:11111111-1111-4111-8111-111111111111"]);
});

test("Span checks distinguish statements, quoted characters, conditions, questions and corrections", () => {
  for (const [user,quote,expected] of [
    ["假如有一天，我住在上海，你会来看我吗？","我住在上海",false],
    ["如果我住在上海的话就好了","如果我住在上海的话就好了",false],
    ["我住在上海吗？","我住在上海吗？",false],
    ["我叫小雨。开玩笑的，我叫阿夏。","我叫小雨",false],
    ["我叫小雨。开玩笑的，我叫阿夏。","我叫阿夏",true],
    ["我住在上海。刚才说的都是玩笑，我一直住在北京","我住在上海",false],
    ["朋友说：“我住在上海。”","我住在上海",false],
    ["在小说里，男主说：“我叫陈哲。”","我叫陈哲",false],
    ["我妈说她喜欢喝茶","喜欢喝茶",false],
    ["我妈妈喜欢喝茶","喜欢喝茶",false],
    ["我不喜欢吃香菜","吃香菜",false],
    ["我叫阿夏夏","我叫阿夏",false],
    ["如果你想知道我的名字，我叫阿夏","我叫阿夏",true],
    ["我喜欢吃辣，其实我一点都不喜欢吃甜","我喜欢吃辣",true],
    ["我喜欢吃辣，其实我一点都不喜欢吃辣","我喜欢吃辣",false],
    ["他以前住在上海，现在搬到北京了","现在搬到北京了",false],
    ["我以前住在上海，现在搬到北京了","现在搬到北京了",true],
    ["If I move away, I live in London.","I live in London",false],
    ["I live in London. Just kidding!","I live in London",false],
    ["I live in London. Where do you live?","I live in London",true],
  ] as const) {
    const {turn}=prepareVoiceTurn({history:[],locale:"zh",user,memory:{entries:[],focus:[],invited:[]}});
    turn.reply="听到了。";
    const items=[{kind:"shared",quote,topic:quote.slice(-2),speaker:"user"}];
    assert.equal(readChanges(JSON.stringify({items}),turn,[],[]).length,Number(expected),user+" / "+quote);
  }
});

test("Personal pet and family questions are distinct from passing mentions and figurative tea", () => {
  const entries:Entry[] = [
    ["奶球","我养的布偶猫叫奶球"],["团团","我养了条狗叫团团"],
    ["林琳","重要的人: 林琳（姐姐）"],["阿芳","重要的人: 阿芳（母亲）"],
    ["绿茶","我爱喝绿茶"],["大学","我在清华大学读书"],
  ].map(([topic,quote])=>({id:topic,topic,quote,kind:"shared",speaker:"user"}));
  const ask=(user:string)=>prepareVoiceTurn({user,history:[],locale:"zh",memory:{entries,focus:[],invited:[]}}).used.map(e=>e.topic);
  for (const [user,topic] of [
    ["我的猫呢","奶球"],["我的猫呢？","奶球"],["我家狗叫什么？","团团"],
    ["我姐叫什么？","林琳"],["我妈妈叫什么？","阿芳"],["我的学校在哪？","大学"],
  ]) {
    assert.ok(asksMemory(user),user);
    assert.deepEqual(ask(user),[topic],user);
  }
  assert.deepEqual(ask("路上看到一只猫怎么这么可爱？"),[]);
  assert.deepEqual(ask("单位里那个同事好绿茶"),[]);
  assert.ok(ask("想喝杯绿茶").includes("绿茶"));
});

test("Weak pinned notes do not crowd out a qualified reply, and an unrelated restriction stays out", () => {
  const entries:Entry[] = ["书房","餐厅","客厅","书桌","公园"].map(topic=>({
    id:topic,kind:"shared",speaker:"user",topic,quote:topic+"附近散步",pinned:true,note:"manual",
  }));
  entries.push({id:"focus",kind:"shared",speaker:"user",topic:"桂花",quote:"我喜欢桂花香"});
  entries.push({id:"allergy",kind:"shared",speaker:"user",topic:"过敏",quote:"我对花生过敏"});
  const history=[{role:"assistant" as const,content:"今天过得怎么样？"}];
  const ans=prepareVoiceTurn({user:"散步时闻到了桂花",history,locale:"zh",memory:{entries,focus:[],invited:[]}});
  assert.deepEqual(ans.used.map(e=>e.id),["focus"]);
});

test("A shared grammatical prefix never promotes a restriction unrelated to the user's answer", () => {
  const entries:Entry[]=["我不吃香菜","我不喝咖啡","我不能碰猫毛","我对虾过敏","我害怕打雷"].map(
    quote=>({id:quote,quote,topic:"饮食",speaker:"user",kind:"shared"}));
  const history=[{role:"assistant" as const,content:"你今天想做什么？"}];
  const ask=(user:string)=>prepareVoiceTurn({user,history,locale:"zh",memory:{entries,focus:[],invited:[]}}).used.map(e=>e.quote);
  for (const text of ["我不太开心","我不去看电影了","我不能去","我对程序有兴趣","我不会游泳"]) {
    assert.deepEqual(ask(text),[],text);
  }
  assert.deepEqual(ask("来份虾饺"),["我对虾过敏"]);
  assert.deepEqual(ask("想喝咖啡"),["我不喝咖啡"]);
  assert.deepEqual(ask("给我加点香菜"),["我不吃香菜"]);
});
