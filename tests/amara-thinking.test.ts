import assert from "node:assert/strict";
import test from "node:test";
import type OpenAI from "openai";
import { getExpressionBrainConfig, getThinkingModuleConfig } from "../lib/amara-config";
import { extractVoiceChanges, firstProfile, prepareVoiceTurn, type Entry } from "../lib/amara-lab";
import {
  integrateThinkingMaterials,
  planThinkingModules,
  runThinkingModules,
  sanitizeThinkingItems,
  THINKING_MODULE_ORDER,
} from "../lib/amara-thinking";
import { createPromptDebugRecorder } from "../lib/prompt-debug";

const sampleMemories: Entry[] = [
  {
    id: "m1",
    kind: "shared",
    speaker: "user",
    topic: "产品开发",
    quote: "我已经连续三个月在独立开发这个产品了，最近几次发出去都没什么反馈",
    at: "2026-12-20T00:00:00.000Z",
  },
  {
    id: "m2",
    kind: "view",
    topic: "努力的意义",
    quote: "努力本身未必自带意义，方向和回音同样重要。",
    at: "2026-12-18T00:00:00.000Z",
  },
];

test("Model config defaults 5 analysis modules to deepseek-flash and 6th final expression to deepseek-v4-pro even when OPENAI_MODEL=deepseek-flash", () => {
  const env = { OPENAI_MODEL: "deepseek-flash" };
  const thinkingCfg = getThinkingModuleConfig(env);
  const exprCfg = getExpressionBrainConfig(env);

  assert.equal(thinkingCfg.enabled, true);
  assert.equal(thinkingCfg.model, "deepseek-flash");
  assert.equal(thinkingCfg.thinkingMode, "disabled");
  assert.equal(exprCfg.model, "deepseek-v4-pro");
  assert.equal(exprCfg.thinkingMode, "disabled");

  const customExpr = getExpressionBrainConfig({
    OPENAI_MODEL: "deepseek-flash",
    COMPANION_PRO_MODEL: "deepseek-v4-pro-custom",
    COMPANION_PRO_THINKING_MODE: "low",
  });
  assert.equal(customExpr.model, "deepseek-v4-pro-custom");
  assert.equal(customExpr.thinkingMode, "low");
});

test("Simple conversation router skips all or part of the 5 modules appropriately, while deep turns run all 5", () => {
  const base = {
    history: [],
    locale: "zh" as const,
    safetyUrgent: false,
    memoryEnabled: true,
    ephemeral: false,
    candidateMemoryCount: 2,
  };

  // Trivial greetings / bare acks skip all 5 modules.
  for (const msg of ["你好", "嗨", "早安", "晚安", "在吗？", "嗯", "好的", "哈哈", "谢谢", "ok", "hi"]) {
    const plan = planThinkingModules({ ...base, user: msg });
    assert.deepEqual(plan.run, [], msg);
    assert.equal(plan.reason, "simple_phatic", msg);
  }

  // Opt-out, holding floor, utility tasks, and safety priority skip all 5 modules.
  assert.deepEqual(planThinkingModules({ ...base, user: "算了，不说了" }).run, []);
  assert.deepEqual(planThinkingModules({ ...base, user: "我还没讲完，先听我说完" }).run, []);
  assert.deepEqual(planThinkingModules({ ...base, user: "帮我把这句话翻译成英文：今天下雨了" }).run, []);
  assert.deepEqual(planThinkingModules({ ...base, user: "我不能保证安全", safetyUrgent: true }).run, []);

  // Direct factual recall runs memory only.
  const recall = planThinkingModules({ ...base, user: "你还记得我叫什么吗？" });
  assert.deepEqual(recall.run, ["memory"]);
  assert.equal(recall.reason, "factual_lookup");

  // Light casual remark skips psychology and persona.
  const casual = planThinkingModules({ ...base, user: "刚吃完午饭" });
  assert.deepEqual(casual.run, ["memory", "emotion", "association"]);
  assert.equal(casual.skipped.psychology, "light_casual");
  assert.equal(casual.skipped.persona, "light_casual");

  // Pure topic question without personal stakes skips psychology.
  const topic = planThinkingModules({ ...base, user: "故事结局应该留白还是团圆？" });
  assert.deepEqual(topic.run, ["memory", "emotion", "persona", "association"]);
  assert.equal(topic.skipped.psychology, "topic_discussion");

  // Emotional / reflective message runs all 5 modules.
  const deep = planThinkingModules({ ...base, user: "感觉这三个月做的东西都没什么意义" });
  assert.deepEqual(deep.run, [...THINKING_MODULE_ORDER]);
  assert.equal(deep.reason, "full_reflection");

  // Ephemeral mode or disabled memory skips module ① only, keeping ②~⑤ active.
  const ephemeralDeep = planThinkingModules({ ...base, user: "感觉这三个月做的东西都没什么意义", ephemeral: true });
  assert.deepEqual(ephemeralDeep.run, ["psychology", "emotion", "persona", "association"]);
  assert.equal(ephemeralDeep.skipped.memory, "ephemeral_mode");

  const noCandidates = planThinkingModules({ ...base, user: "感觉这三个月做的东西都没什么意义", candidateMemoryCount: 0 });
  assert.deepEqual(noCandidates.run, ["psychology", "emotion", "persona", "association"]);
  assert.equal(noCandidates.skipped.memory, "no_candidate_memories");
});

test("sanitizeThinkingItems enforces 0..3 items, allows empty results, blocks imperative directives, and guards awake-AI emotion", () => {
  assert.deepEqual(sanitizeThinkingItems('{"items":[]}', { module: "association", locale: "zh" }), []);
  assert.deepEqual(sanitizeThinkingItems("not valid json", { module: "persona", locale: "zh" }), []);

  // Strips imperative reply instructions while preserving genuine thoughts and capping at 3.
  const raw = JSON.stringify({
    items: [
      "你应该先安慰他，不要急着讲道理",
      "有点心疼。你应该先安慰他",
      "建议回复时轻声问他是不是太累了",
      "努力本身未必有意义，方向和反馈同样重要",
      "一个人能忍受辛苦，却很难一直忍受没有回音",
      "做东西的价值不一定在当下立刻显现",
      "第四条有效想法应该被截断",
    ],
  });
  assert.deepEqual(sanitizeThinkingItems(raw, { module: "persona", locale: "zh" }), [
    "努力本身未必有意义，方向和反馈同样重要",
    "一个人能忍受辛苦，却很难一直忍受没有回音",
    "做东西的价值不一定在当下立刻显现",
  ]);

  // Blocks English imperative directives too.
  assert.deepEqual(
    sanitizeThinkingItems(
      JSON.stringify({
        items: [
          "You should reply gently and avoid asking questions.",
          "Respond with empathy first.",
          "Exhaustion often masquerades as self-doubt.",
        ],
      }),
      { module: "psychology", locale: "en" },
    ),
    ["Exhaustion often masquerades as self-doubt."],
  );

  // Emotion module rejects physical bodily hallucinations.
  assert.deepEqual(
    sanitizeThinkingItems(
      JSON.stringify({
        items: ["眼眶有点湿润，忍不住叹了口气", "心疼，有些担忧"],
      }),
      { module: "emotion", locale: "zh" },
    ),
    ["心疼，有些担忧"],
  );
});

test("Five Flash modules run in parallel independently, integrate non-binding materials, and feed low-constraint Pro expression", async () => {
  const seenModels: string[] = [];
  const contexts: string[] = [];
  let inFlight = 0;
  let maxInFlight = 0;

  const client = {
    chat: {
      completions: {
        create: async (req: any) => {
          inFlight += 1;
          maxInFlight = Math.max(maxInFlight, inFlight);
          seenModels.push(req.model);
          const sys = String(req.messages[0]?.content || "");
          contexts.push(req.messages[1].content);
          await new Promise((resolve) => setTimeout(resolve, 25));
          inFlight -= 1;

          assert.deepEqual(req.thinking, { type: "disabled" });
          assert.deepEqual(req.response_format, { type: "json_object" });

          let items: unknown[] = [];
          if (sys.includes("记忆联想")) {
            items = [{ ref: 1, link: "continuation" }];
          } else if (sys.includes("心理理解")) {
            items = ["可能正在怀疑自己的能力，也可能只是累了"];
          } else if (sys.includes("情绪生成")) {
            items = ["心疼，有些担忧"];
          } else if (sys.includes("人格观点")) {
            items = ["努力本身未必有意义，方向和反馈同样重要"];
          } else if (sys.includes("自由联想")) {
            items = ["一个人能忍受辛苦，却很难一直忍受没有回音"];
          }
          return {
            choices: [{ finish_reason: "stop", message: { content: JSON.stringify({ items }) } }],
          };
        },
      },
    },
  } as unknown as OpenAI;

  const user = "感觉这三个月做的东西都没什么意义";
  const voice = prepareVoiceTurn({
    history: [],
    user,
    locale: "zh",
    memory: { entries: [...sampleMemories, { id: "unused", kind: "shared", topic: "姓名", quote: "我叫林知夏", speaker: "user" }], focus: ["m1"], invited: [] },
  });

  const packet = await runThinkingModules({
    client,
    model: "deepseek-flash",
    ...voice.thinkingContext,
    ephemeral: false,
  });

  // Verified concurrency: all 5 modules ran in parallel on deepseek-flash, independently.
  assert.equal(seenModels.length, 5);
  assert.ok(seenModels.every((m) => m === "deepseek-flash"));
  assert.equal(maxInFlight, 5);
  assert.equal(packet.modules.filter((m) => m.status === "ok").length, 5);
  assert.equal(new Set(contexts).size, 1);
  const context = JSON.parse(contexts[0]);
  assert.deepEqual(context.memories.map((m: any) => m.content), voice.used.map(e => e.quote));
  assert.deepEqual(context.memories.map((m: any) => m.ref), voice.used.map((_, i) => i + 1));
  assert.doesNotMatch(contexts[0], /林知夏|unused/);
  assert.ok(packet.referenceBlock);

  // Materials are integrated cleanly as non-binding reference with full autonomy and zero reply directives.
  const finalMessages = voice.buildMessages(packet);
  const systemPrompt = String(finalMessages[0].content);
  assert.match(systemPrompt, /仅供自由参考/);
  assert.match(systemPrompt, /可以一个都不用/);
  assert.ok(systemPrompt.startsWith(voice.messages[0].content + "\n\n"));
  assert.deepEqual(finalMessages.slice(1), voice.messages.slice(1));
  assert.ok(systemPrompt.includes(sampleMemories[0].quote));
  assert.doesNotMatch(systemPrompt, /林知夏/);
  assert.match(systemPrompt, /【记忆联想】记录 1 · 可能是同一件事的后续/);
  assert.match(systemPrompt, /【心理推测】可能正在怀疑自己的能力，也可能只是累了/);
  assert.match(systemPrompt, /【情绪】心疼，有些担忧/);
  assert.match(systemPrompt, /【观点】努力本身未必有意义，方向和反馈同样重要/);
  assert.match(systemPrompt, /【联想】一个人能忍受辛苦，却很难一直忍受没有回音/);

  // Low constraint density: no v3 behavioral micro-management instructions remain.
  assert.doesNotMatch(systemPrompt, /刚才已经问过|多留意对方这条消息里的第|用一两句实在的话|别抢话、出主意|语气轻快一点|这会儿偏安静/);
  assert.equal(finalMessages.at(-1)?.content, user);
});

test("Empty results, simple-turn skips, timeouts, and errors degrade silently without failing the turn", async () => {
  // 1) All 5 modules returning empty yields referenceBlock = null (nothing injected).
  const emptyClient = {
    chat: {
      completions: {
        create: async () => ({
          choices: [{ finish_reason: "stop", message: { content: '{"items":[]}' } }],
        }),
      },
    },
  } as unknown as OpenAI;
  const emptyPacket = await runThinkingModules({
    client: emptyClient,
    model: "deepseek-flash",
    user: "感觉这三个月做的东西都没什么意义",
    history: [],
    locale: "zh",
    profile: firstProfile,
    safetyUrgent: false,
    memoryEnabled: true,
    ephemeral: false,
    candidateMemories: sampleMemories,
  });
  assert.equal(emptyPacket.referenceBlock, null);
  assert.ok(emptyPacket.modules.every((m) => m.status === "empty"));

  // 2) Simple phatic makes 0 model calls.
  let calls = 0;
  const countingClient = {
    chat: {
      completions: {
        create: async () => {
          calls += 1;
          return { choices: [{ finish_reason: "stop", message: { content: '{"items":[]}' } }] };
        },
      },
    },
  } as unknown as OpenAI;
  const skipped = await runThinkingModules({
    client: countingClient,
    model: "deepseek-flash",
    user: "早安",
    history: [],
    locale: "zh",
    profile: firstProfile,
    safetyUrgent: false,
    memoryEnabled: true,
    ephemeral: false,
    candidateMemories: sampleMemories,
  });
  assert.equal(calls, 0);
  assert.equal(skipped.referenceBlock, null);
  assert.ok(skipped.modules.every((m) => m.status === "skipped"));

  // 3) One timeout and one failure cannot alter the original records or discard other thoughts.
  const flakyClient = {
    chat: {
      completions: {
        create: async (req: any, opts: any) => {
          const sys = String(req.messages[0]?.content || "");
          if (sys.includes("记忆联想")) {
            return await new Promise((_, reject) => {
              opts?.signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
            });
          }
          if (sys.includes("心理理解")) throw new Error("transient upstream error");
          if (sys.includes("自由联想")) {
            return { choices: [{ finish_reason: "stop", message: { content: JSON.stringify({ items: ["回音比掌声更稀缺"] }) } }] };
          }
          return { choices: [{ finish_reason: "stop", message: { content: '{"items":[]}' } }] };
        },
      },
    },
  } as unknown as OpenAI;

  const voice = prepareVoiceTurn({
    history: [],
    user: "感觉这三个月做的东西都没什么意义",
    locale: "zh",
    memory: { entries: sampleMemories, focus: ["m1"], invited: [] },
  });
  const degraded = await runThinkingModules({
    client: flakyClient,
    model: "deepseek-flash",
    timeoutMs: 60,
    ...voice.thinkingContext,
    ephemeral: false,
  });
  assert.equal(degraded.modules.find((m) => m.module === "memory")?.status, "timeout");
  assert.equal(degraded.modules.find((m) => m.module === "psychology")?.status, "error");
  assert.equal(degraded.modules.find((m) => m.module === "association")?.status, "ok");
  assert.ok(voice.buildMessages(degraded)[0].content.startsWith(voice.messages[0].content));
  assert.match(degraded.referenceBlock || "", /【联想】回音比掌声更稀缺/);

  // Even with no links the base messages already contain the verified source.
  const fallbackPrompt = String(voice.buildMessages(degraded)[0].content);
  assert.match(fallbackPrompt, /回音比掌声更稀缺/);
  assert.match(fallbackPrompt, /连续三个月/);
});

function mockAnalysis(content: string, calls: any[] = []) {
  return { chat: { completions: { create: async (request: any) => {
    calls.push(request);
    return { choices: [{ finish_reason: "stop", message: { content } }] };
  } } } } as unknown as OpenAI;
}

const name: Entry = { id: "name", kind: "shared", speaker: "user", topic: "姓名", quote: "我叫林知夏" };
const memory = { entries: [name, ...sampleMemories], focus: [], invited: [] };

test("A wrong name, malformed JSON, empty answer or disabled analysis cannot replace or hide original memories", async () => {
  const voice = prepareVoiceTurn({ user: "我叫什么名字？", memory, history: [], locale: "zh" });
  const base = structuredClone(voice.messages);
  assert.deepEqual(voice.used, [name]);
  assert.match(base[0].content, /我叫林知夏/);
  const before = process.env.AMARA_THINKING_ENABLED;
  try {
    for (const raw of ['{"items":["用户叫周小满"]}', '{"items":[', '{"items":[]}', '{"items":[{"ref":2,"link":"echo"}]}', 'off']) {
      process.env.AMARA_THINKING_ENABLED = raw === "off" ? "0" : "1";
      const calls: any[] = [];
      const result = await runThinkingModules({
        ...voice.thinkingContext, ephemeral: false, client: mockAnalysis(raw, calls),
      });
      assert.equal(calls.length, raw === "off" ? 0 : 1);
      assert.equal(result.referenceBlock, null);
      assert.deepEqual(voice.buildMessages(result), base);
    }
  } finally {
    if (before === undefined) delete process.env.AMARA_THINKING_ENABLED;
    else process.env.AMARA_THINKING_ENABLED = before;
  }
  const packet = await runThinkingModules({
    ...voice.thinkingContext, ephemeral: false,
    client: mockAnalysis(JSON.stringify({items:[
      {ref:1, link:"change", text:"姓名改成周小满"}, {ref:1, link:"echo"}, {ref:2, link:"continuation"},
      {ref:0, link:"echo"}, {ref:1, link:"constructor"}, "周小满",
    ]})),
  });
  assert.deepEqual(packet.modules[0].items, ["记录 1 · 现在的说法可能有变化"]);
  assert.doesNotMatch(JSON.stringify(voice.buildMessages(packet)), /周小满|连续三个月/);
  assert.deepEqual(voice.messages, base);
  assert.deepEqual(voice.turn.used, ["name"]);
});

test("Analysis and expression see the same complete current turn and last 15 pairs with no prior trace or cue", async () => {
  const history = Array.from({ length: 16 }, (_, n) => [
    { role: "user" as const, content: "消息" + n, id: "private-id" },
    { role: "assistant" as const, content: "答复" + n + "。".repeat(270) + "结尾", cue: "private-cue" },
  ]).flat();
  const user = "这几天压力好大，" + "来来回回。".repeat(200) + "其实我现在已经解决了。";
  const voice = prepareVoiceTurn({ user, history, memory, locale: "zh" });
  const calls: any[] = [];
  const packet = await runThinkingModules({
    ...voice.thinkingContext, ephemeral: false, client: mockAnalysis('{"items":[]}', calls),
  });
  assert.ok(calls.length > 0);
  const messages = voice.buildMessages(packet);
  assert.deepEqual(messages.slice(1, -1), history.slice(2).map(({role, content}) => ({role, content})));
  for (const request of calls) {
    const payload = JSON.parse(request.messages[1].content);
    assert.equal(payload.user_message, user);
    assert.deepEqual(payload.recent_dialogue, messages.slice(1, -1).map(m => ({
      role: m.role === "user" ? "user" : "amara", text: m.content,
    })));
    assert.doesNotMatch(JSON.stringify(payload), /private-cue|private-id/);
  }
});

test("Holding the floor across turns, opt-outs, standalone tasks and safety cannot call the analysis provider", async () => {
  const history = [{ role: "user" as const, content: "我分两段说，先听我说完。" }, { role: "assistant" as const, content: "好。" }];
  for (const [user, reason] of [
    ["第一件事，我和朋友吵架了。", "user_holding_floor"],
    ["帮我翻译成英文：我今天很累，但还是完成了任务。", "utility_task"],
    ["我不能保证安全", "safety_priority"],
    ["别问了", "user_opt_out"],
  ]) {
    const voice = prepareVoiceTurn({ user, history: reason === "user_holding_floor" ? history : [], memory, locale: "zh" });
    const calls: any[] = [];
    const result = await runThinkingModules({
      ...voice.thinkingContext, ephemeral: false, client: mockAnalysis('{"items":["多余的猜测"]}', calls),
    });
    assert.equal(result.plan.reason, reason);
    assert.equal(calls.length, 0);
    assert.deepEqual(voice.buildMessages(result), voice.messages);
  }
});

test("No private records reach any Flash branch when disabled or ephemeral, even with stale inputs", async () => {
  const voice = prepareVoiceTurn({ user: "我最近压力很大，一直在想产品开发", history: [], memory, locale: "zh" });
  for (const ephemeral of [true, false]) {
    const calls: any[] = [];
    const packet = await runThinkingModules({
      ...voice.thinkingContext, candidateMemories: [name], ephemeral, memoryEnabled: ephemeral,
      client: mockAnalysis('{"items":[]}', calls),
    });
    assert.equal(packet.modules[0].status, "skipped");
    assert.equal(calls.length, 4);
    for (const req of calls) {
      const data = JSON.parse(req.messages[1].content);
      assert.deepEqual(data.memories, []);
      assert.ok(!data.current_rhythm);
      assert.doesNotMatch(JSON.stringify(req), /林知夏/);
    }
  }
});

test("Memory indexing receives only prior quotes and visible conversation, never a guessed motive", async () => {
  const {turn, used} = prepareVoiceTurn({ user: "我今天有点累。", locale: "zh", history: [], memory });
  const guess = "可能是害怕被拒绝";
  turn.thinking = {
    model:"flash", expressionModel:"pro", totalDurationMs:5, planReason:"full_reflection",
    modules:[{module:"psychology",status:"ok",durationMs:5,items:[guess]}],
  };
  turn.reply = "今天确实辛苦了。";
  const requests: any[] = [];
  const items = [{kind:"shared", speaker:"user", topic:"拒绝", quote:guess}];
  const changes = await extractVoiceChanges(mockAnalysis(JSON.stringify({items}), requests), "flash", turn, used, memory.entries, new AbortController().signal);
  assert.equal(requests.length, 1);
  assert.doesNotMatch(requests[0].messages[1].content, /害怕被拒绝|thinking|psychology/);
  assert.deepEqual(changes, []);
  turn.reply = "我猜你可能是害怕被拒绝。";
  const echoed = [
    {kind: "shared", speaker: "user", topic: "拒绝", quote: "害怕被拒绝"},
    {kind: "shared", speaker: "amara", topic: "拒绝", quote: guess},
    {kind: "view", topic: "拒绝", quote: turn.reply},
  ];
  const reindex = mockAnalysis(JSON.stringify({ items: echoed }));
  assert.deepEqual(await extractVoiceChanges(reindex, "flash", turn, used, memory.entries, new AbortController().signal), []);
});

test("integrateThinkingMaterials omits empty/skipped modules and supports English cleanly", () => {
  const block = integrateThinkingMaterials(
    [
      { module: "memory", status: "skipped", items: [], durationMs: 0, skipReason: "ephemeral_mode" },
      { module: "psychology", status: "empty", items: [], durationMs: 120 },
      { module: "emotion", status: "ok", items: ["quiet concern"], durationMs: 110 },
      { module: "persona", status: "empty", items: [], durationMs: 100 },
      { module: "association", status: "ok", items: ["effort without echo feels heavier than hard work"], durationMs: 130 },
    ],
    "en",
  );
  assert.ok(block);
  assert.match(block, /optional inspiration only/);
  assert.match(block, /\[Feeling\] quiet concern/);
  assert.match(block, /\[Association\] effort without echo feels heavier than hard work/);
  assert.doesNotMatch(block, /\[Memory link\]|\[Hypothesis\]|\[Perspective\]/);
});

test("PromptDebugRecorder updates model, final messages, and thinking trace before finish", async () => {
  const inserts: any[] = [];
  const fakeAdmin = {
    from: () => ({
      insert: async (row: any) => {
        inserts.push(row);
        return { error: null };
      },
      delete: () => ({ lt: () => Promise.resolve({ error: null }) }),
    }),
  };
  const recorder = createPromptDebugRecorder({
    enabled: true,
    admin: fakeAdmin,
    base: {
      userId: "u1",
      companionId: "c1",
      sessionId: "s1",
      turnId: "t1",
      requestId: "r1",
      model: "deepseek-v4-pro",
      messages: [{ role: "system", content: "initial" }, { role: "user", content: "测试" }],
      meta: { locale: "zh" },
    },
  });
  recorder.setModel("deepseek-v4-pro");
  recorder.setMessages([{ role: "system", content: "with-thinking-materials" }, { role: "user", content: "测试" }]);
  recorder.setMeta({
    analysis_model: "deepseek-flash",
    expression_model: "deepseek-v4-pro",
    thinking: { plan_reason: "full_reflection", total_ms: 420, modules: [] },
  });
  await recorder.finish("completed", "自由表达结果");
  assert.equal(inserts.length, 1);
  assert.equal(inserts[0].model, "deepseek-v4-pro");
  assert.equal(inserts[0].messages[0].content, "with-thinking-materials");
  assert.equal(inserts[0].meta.analysis_model, "deepseek-flash");
  assert.equal(inserts[0].meta.thinking.plan_reason, "full_reflection");
});
