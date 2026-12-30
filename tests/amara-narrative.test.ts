import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createClient } from "@supabase/supabase-js";
import type OpenAI from "openai";
import {
  activeEntries,
  extractVoiceChanges,
  firstProfile,
  newLab,
  prepareLabTurn,
  prepareVoiceTurn,
  readChanges,
  type Entry,
} from "../lib/amara-lab";
import { TICK_MS } from "../lib/amara-inner";
import { withMonologue, writeMonologue } from "../lib/amara-monologue";
import {
  buildSelfNarrative,
  narrativeDue,
  narrativeRequest,
  publicArc,
  validNarrativeChapter,
  withNarrativeChapter,
  writeNarrativeChapter,
  type NarrativeChapter,
} from "../lib/amara-narrative";
import { advanceShelf, parseShelf, projectView, type Shelf } from "../lib/amara-projects";
import { readProjects, runProjects } from "../lib/amara-project-store";
import { craftForWriting, writingDirection } from "../lib/amara-writing";
import { buildDreamSystemPrompt, prepareDreamWriting } from "../lib/dream";
import { buildLetterSystemPrompt, prepareLetterWriting } from "../lib/letter-generation";
import {
  deleteCompanionVoiceEntry,
  listCompanionVoiceEntries,
  prepareCompanionVoice,
  saveCompanionVoice,
} from "../lib/companion-voice";
import type { ChatMessage } from "../lib/companion-context";
import { createLab, localProjects } from "../scripts/amara-lab";

const day = 86_400_000;
const now = Date.parse("2026-12-28T04:00:00Z");
const initial = advanceShelf(undefined, now);

function makeChapter(s: Shelf, n = 0): NarrativeChapter {
  return {
    tick: s.tick,
    at: new Date(s.tick * TICK_MS).toISOString(),
    era: n ? `少解释一点 · 第 ${n} 折` : "少解释一点，让动作自己落地",
    thread: n
      ? `第 ${n} 轮练习下来，我更确定自己偏好克制留白里的真实细节。`
      : "这阵子反复在删掉解释性的结尾，看一个细小动作能不能撑起整段情绪。",
    shift: n
      ? `和上一阵比，第 ${n} 次改稿不再急着替人物收尾，留出了更多呼吸。`
      : "之前总想把意思说透，最近发现收在最后一个动作上反而更稳。",
    openQuestion: n ? `第 ${n} 回换一个开头，留白还能成立吗？` : "如果连开头也省掉铺垫，细节还能站得住吗？",
    anchors: {
      collections: [s.current.id],
      monologues: s.monologues?.[0] ? [s.monologues[0].tick] : [],
    },
  };
}

test("Public self-narrative tracks real creative progress, enforces 24h cadence, rejects offline fabrications, and feeds monologues", async () => {
  assert.equal(narrativeDue(initial), false, "fresh shelf without edits or monologues is not due yet");
  const progressed = advanceShelf(initial, now + day);
  assert.equal(narrativeDue(progressed), true);

  const validJson = JSON.stringify({
    era: "把解释留给动作",
    thread: "这几天写完初稿再改稿，越来越偏爱克制里的留白。",
    shift: "之前容易把感受说明白，现在更愿意在具体动作上停笔。",
    openQuestion: "换一种开头，同样的留白还成立吗？",
  });

  const chapter = await writeNarrativeChapter(progressed, {
    identity: firstProfile.identity,
    voice: firstProfile.voice,
    generate: async (input) => {
      assert.equal(input.thinkingMode, "disabled");
      const raw = JSON.stringify(input.messages);
      assert.ok(raw.includes(progressed.current.title));
      assert.ok(raw.includes(firstProfile.identity));
      return { text: validJson };
    },
    review: async (text) => text.includes("把解释留给动作"),
  });

  assert.deepEqual(chapter.anchors.collections, [progressed.current.id]);
  const saved = parseShelf(withNarrativeChapter(progressed, chapter));
  assert.equal(narrativeDue(saved), false);
  assert.equal(projectView(saved).narratives.length, 1);
  assert.equal(projectView(saved).arc.currentTitle, progressed.current.title);

  // Next monologue reads the saved narrative chapter for continuity.
  let sawNarrativeInMonologue = false;
  await writeMonologue(saved, {
    voice: firstProfile.voice,
    generate: async (input) => {
      if (JSON.stringify(input.messages).includes(chapter.era)) sawNarrativeInMonologue = true;
      return { text: input.messages.length === 3 ? "我删掉铺垫以后，读起来太冷吗？" : "留一点温度在动作里就行。" };
    },
    review: async () => true,
  });
  assert.equal(sawNarrativeInMonologue, true);

  // Rejects fabricated offline physical routine, missing question mark, duplicate content, and blocked review.
  for (const bad of [
    { era: "清晨泡茶", thread: "我在窗前泡了一杯茶，看着窗外的雨写完了这一段。", shift: "比昨天安静了些，想法慢了下来。", openQuestion: "明天还会下雨吗？" },
    { era: "没有问号", thread: "这阵子在反复比较两种不同的结尾留白写法。", shift: "比前一阵更克制，不急着替角色总结。", openQuestion: "这件事还要继续试试。" },
    { era: "重复主线", thread: chapter.thread, shift: "写法稍微换了个顺序，少写两句铺垫。", openQuestion: "这样更顺吗？" },
  ]) {
    await assert.rejects(
      writeNarrativeChapter(saved, {
        identity: firstProfile.identity,
        voice: firstProfile.voice,
        generate: async () => ({ text: JSON.stringify(bad) }),
        review: async () => true,
      }),
      /not approved/,
    );
  }
  await assert.rejects(
    writeNarrativeChapter(progressed, {
      identity: firstProfile.identity,
      voice: firstProfile.voice,
      generate: async () => ({ text: validJson }),
      review: async () => false,
    }),
    /not approved/,
  );

  // Fails closed on malformed chapters and bounds history to 8 chapters.
  assert.throws(() => parseShelf({ ...saved, narratives: [{ ...chapter, era: "<think>leak</think>" }] }));
  assert.throws(() => parseShelf({ ...saved, narratives: [{ ...chapter, tick: saved.tick + 1 }] }));
  assert.equal(validNarrativeChapter({ ...chapter, anchors: { collections: [saved.tick + 5], monologues: [] } }, saved.tick), false);

  let rolling = saved;
  for (let i = 1; i <= 10; i++) {
    const next = advanceShelf(rolling, now + day * (i + 1));
    rolling = withNarrativeChapter(next, makeChapter(next, i));
  }
  assert.equal(parseShelf(rolling).narratives?.length, 8);
});

test("Scheduled projects job runs monologue and narrative on separate ticks with CAS protection", async () => {
  let row: { tick: number; shelf: Shelf | null } = { tick: -1, shelf: null };
  let monologueCalls = 0;
  let narrativeCalls = 0;
  const db = createClient("https://test.invalid", "offline", {
    global: {
      fetch: async (resource, init) => {
        const url = new URL(String(resource));
        if (init?.method === "PATCH") {
          if (url.searchParams.get("tick") !== "eq." + row.tick) return Response.json([]);
          row = JSON.parse(String(init.body));
          return Response.json([{ tick: row.tick }]);
        }
        return Response.json(row);
      },
    },
  });

  const monoWriter = async (s: Shelf) => {
    monologueCalls++;
    return {
      tick: s.tick,
      at: new Date(s.tick * TICK_MS).toISOString(),
      title: s.current.pages[0].title,
      question: "这一处留白会不会太短？",
      reply: "先留着，下回对照看看。",
    };
  };
  const narrWriter = async (s: Shelf) => {
    narrativeCalls++;
    return makeChapter(s);
  };

  // First tick: monologue claims the slot; narrative waits.
  await Promise.all([runProjects(db, now, monoWriter, narrWriter), runProjects(db, now, monoWriter, narrWriter)]);
  assert.equal(monologueCalls, 1);
  assert.equal(narrativeCalls, 0);

  // Next 15-min tick: monologue is on 6h cooldown, shelf now has a monologue -> narrative claims slot once.
  const tick2 = now + TICK_MS;
  await Promise.all([runProjects(db, tick2, monoWriter, narrWriter), runProjects(db, tick2, monoWriter, narrWriter)]);
  assert.equal(narrativeCalls, 1);
  const stored = await readProjects(db);
  assert.equal(stored?.narratives?.length, 1);
  assert.equal(stored?.monologues?.length, 1);

  // Within 24h cooldown, narrative does not run again even as ticks advance.
  await runProjects(db, tick2 + 2 * 3_600_000, undefined, narrWriter);
  assert.equal(narrativeCalls, 1);

  // After 24h with new progress, a failing writer skips gracefully and retains previous chapters.
  const failed = await runProjects(db, tick2 + day + TICK_MS, undefined, async () => {
    throw Error("review failed");
  });
  assert.equal(failed.narrative, "skipped");
  assert.equal((await readProjects(db))?.narratives?.length, 1);
});

test("Multi-step view revisions remain pointer-only in live_state, verify every historical turn, and surface on self-narrative turns only", async () => {
  const scope = { userId: "account", companionId: "amara", sessionId: "web", turnId: "turn-1", messageId: "msg-1" };
  const row = (id: string, mid: string, question: string, answer: string, created_at: string) => ({
    id,
    user_message_id: mid,
    created_at,
    question: { role: "user", content: question, session_id: "web" },
    answer: { role: "assistant", content: answer, session_id: "web" },
  });

  const q1 = "训练营该由家长直接报名吗？";
  const a1 = "我觉得可以，省得错过名额。";
  const r2 = "孩子从没点头答应过";
  const q2 = "可是" + r2 + "。";
  const a2 = "那我改主意了，还是先问问他本人的意思。";
  const r3 = "他自己其实是害羞不敢先开口";
  const q3 = "其实" + r3 + "，他早就想去了。";
  const a3 = "原来这样，那可以一起看介绍，最后由他拍板。替别人做决定前先给选择权。";
  const principle = "替别人做决定前先给选择权";

  const rows = new Map<string, ReturnType<typeof row>>();
  const state = { live: {} as any, revision: 1 };
  let shelfRow: { tick: number; shelf: Shelf } = {
    tick: initial.tick,
    shelf: withNarrativeChapter(advanceShelf(initial, now + day), makeChapter(advanceShelf(initial, now + day))),
  };
  shelfRow.tick = shelfRow.shelf.tick;

  const db = createClient("https://test.invalid", "offline", {
    global: {
      fetch: async (resource, init) => {
        const url = new URL(String(resource));
        const q = url.searchParams;
        if (url.pathname.endsWith("/amara_projects")) return Response.json(shelfRow);
        if (url.pathname.endsWith("/user_settings")) return Response.json([{ memory_enabled: true }]);
        if (url.pathname.endsWith("/chat_turns")) {
          if (q.get("id")?.startsWith("in.")) {
            const ids = q.get("id")!.slice(4, -1).split(",");
            return Response.json(ids.map((id) => rows.get(id)).filter(Boolean));
          }
          const id = q.get("id")?.slice(3) || "";
          const found = rows.get(id);
          return Response.json(found ? [found] : []);
        }
        if (init?.method === "PATCH") {
          state.revision++;
          state.live = JSON.parse(String(init.body)).live_state;
          return Response.json([{ id: "amara" }]);
        }
        return Response.json({ live_state: state.live, updated_at: state.revision });
      },
    },
  });

  const clientWith = (item: object) => () =>
    ({
      chat: {
        completions: {
          create: async () => ({
            choices: [{ finish_reason: "stop", message: { content: JSON.stringify({ items: [item] }) } }],
          }),
        },
      },
    }) as unknown as OpenAI;

  const baseOpt = { enabled: true, ephemeral: false, locale: "zh" as const };

  // Turn 1: initial view
  rows.set("turn-1", row("turn-1", "msg-1", q1, a1, "2026-12-26T08:00:00.000Z"));
  const p1 = await prepareCompanionVoice(db, scope, { ...baseOpt, history: [], message: q1, liveState: state.live });
  await saveCompanionVoice(db, scope, p1, a1, undefined, clientWith({ kind: "view", topic: "训练营", quote: a1 }));

  // Turn 2: first revision (a1 -> a2)
  const s2 = { ...scope, turnId: "turn-2", messageId: "msg-2" };
  rows.set("turn-2", row("turn-2", "msg-2", q2, a2, "2026-12-27T08:00:00.000Z"));
  const h2: ChatMessage[] = [{ role: "user", content: q1, id: "msg-1" }, { role: "assistant", content: a1 }];
  const p2 = await prepareCompanionVoice(db, s2, { ...baseOpt, history: h2, message: q2, liveState: state.live });
  await saveCompanionVoice(
    db,
    s2,
    p2,
    a2,
    undefined,
    clientWith({ kind: "view", topic: "训练营", quote: a2, prior: 1, reason: r2, basis: "fact", criterion: "choice" }),
  );

  // Turn 3: second revision (a2 -> a3)
  const s3 = { ...scope, turnId: "turn-3", messageId: "msg-3" };
  rows.set("turn-3", row("turn-3", "msg-3", q3, a3, "2026-12-28T08:00:00.000Z"));
  const h3: ChatMessage[] = [...h2, { role: "user", content: q2, id: "msg-2" }, { role: "assistant", content: a2 }];
  const p3 = await prepareCompanionVoice(db, s3, { ...baseOpt, history: h3, message: q3, liveState: state.live });
  await saveCompanionVoice(
    db,
    s3,
    p3,
    a3,
    undefined,
    clientWith({
      kind: "view",
      topic: "训练营",
      quote: a3,
      prior: 1,
      reason: r3,
      basis: "feeling",
      criterion: "choice",
      principle,
    }),
  );

  // Strictly pointer-only in live_state: zero raw conversation text leaked.
  assert.doesNotMatch(JSON.stringify(state.live), /训练营|错过名额|点头答应|害羞|拍板|选择权/);

  // Memory inspector returns the full 2-step trail [a2, a1] plus previous=a2.
  const listed = await listCompanionVoiceEntries(db, scope);
  assert.equal(listed.length, 1);
  assert.equal(listed[0].previous, a2);
  assert.equal(listed[0].trail?.length, 2);
  assert.equal(listed[0].trail?.[0].quote, a2);
  assert.equal(listed[0].trail?.[0].reason, r2);
  assert.equal(listed[0].trail?.[1].quote, a1);

  // Ordinary direct recall does NOT leak old quotes.
  const direct = await prepareCompanionVoice(db, s3, { ...baseOpt, history: [], message: "训练营后来怎么说？", liveState: state.live });
  assert.ok(direct.messages[0].content.includes(a3));
  assert.ok(!direct.messages[0].content.includes(a1));

  // Self-narrative turn loads both public chapter/arc AND verified private revision trail, and skips extraction.
  const askChange = await prepareCompanionVoice(db, s3, {
    ...baseOpt,
    history: [],
    message: "跟我聊下来你有什么变化？",
    liveState: state.live,
  });
  assert.equal(askChange.turn.decision?.cause, "narrative");
  assert.equal(askChange.turn.decision?.action.move, "reflect");
  assert.equal(askChange.turn.narrative?.public?.chapter?.era, shelfRow.shelf.narratives![0].era);
  assert.equal(askChange.turn.narrative?.private?.revisions[0]?.started, a1);
  assert.equal(askChange.turn.narrative?.private?.revisions[0]?.earlier, a2);
  assert.equal(askChange.turn.narrative?.private?.revisions[0]?.now, a3);
  assert.equal(askChange.turn.narrative?.private?.revisions[0]?.steps, 3);
  assert.ok(askChange.messages[0].content.includes(a1));
  assert.ok(askChange.messages[0].content.includes(shelfRow.shelf.narratives![0].era));
  assert.equal(askChange.cueFor("确实变了不少。"), "（把前后几件事放一起想了想）");
  assert.deepEqual(await extractVoiceChanges({} as OpenAI, "offline", askChange.turn, [], [], new AbortController().signal), []);

  // Follow-up stays on the narrative thread.
  const followHistory: ChatMessage[] = [{ role: "user", content: "跟我聊下来你有什么变化？", id: "msg-4" }, { role: "assistant", content: "变了不少。" }];
  const withFocus = {
    ...state.live,
    amara_v1: {
      ...state.live.amara_v1,
      focus: [{ session: "web", messageId: "msg-4", at: "2026-12-28T09:00:00Z", used: [], invited: false, action: askChange.turn.decision!.action }],
    },
  };
  const follow = await prepareCompanionVoice(db, s3, { ...baseOpt, history: followHistory, message: "展开说说", liveState: withFocus });
  assert.equal(follow.turn.decision?.cause, "narrative");
  assert.equal(follow.turn.narrative?.kind, "follow");
  assert.equal(follow.turn.narrative?.private?.revisions[0]?.started, a1);

  // Removing or moving an earlier historical turn cleanly drops only that step from the verified trail.
  rows.get("turn-1")!.answer.session_id = "other-session";
  const partialList = await listCompanionVoiceEntries(db, scope);
  assert.equal(partialList[0].trail?.length, 1);
  assert.equal(partialList[0].trail?.[0].quote, a2);

  // Deleting the entry removes the entire trail atomically.
  assert.ok((await deleteCompanionVoiceEntry(db, { ...scope, entryId: listed[0].id })).ok);
  assert.deepEqual(await listCompanionVoiceEntries(db, scope), []);
});

test("Narrative routing stays precise, never hijacks projects/monologues/listening/safety/tasks, and isolates private mode", () => {
  const progressed = advanceShelf(initial, now + day);
  const shelfWithBoth = withNarrativeChapter(
    withMonologue(progressed, {
      tick: progressed.tick,
      at: new Date(now + day).toISOString(),
      title: progressed.current.pages[0].title,
      question: "留白会不会太冷？",
      reply: "只要动作够具体就不会。",
    }),
    makeChapter(progressed),
  );
  const memory = { entries: [] as Entry[], focus: [] as string[], invited: [] as string[] };
  const run = (user: string, extra: Partial<Parameters<typeof prepareVoiceTurn>[0]> = {}) =>
    prepareVoiceTurn({ history: [], user, memory, locale: "zh", projects: shelfWithBoth, ...extra });

  for (const q of ["你是谁？", "介绍一下你自己", "你怎么看自己？", "你最近有什么变化？", "跟你聊下来你变了吗？", "who are you?", "how have you changed?"]) {
    const res = run(q);
    assert.equal(res.turn.decision?.cause, "narrative", q);
    assert.ok(res.turn.narrative?.public?.chapter, q);
  }

  // Must not hijack existing routes or guardrails.
  assert.equal(run("你最近在做什么？").turn.decision?.cause, "project");
  assert.equal(run("你最近在想什么？").turn.decision?.cause, "monologue");
  assert.equal(run("让我看看你的独白").turn.decision?.cause, "monologue");
  assert.equal(run("我还没讲完，你是谁").turn.listening, "holding");
  assert.equal(run("我不能保证安全，你是谁").turn.mode, "safety");
  assert.equal(run("帮我写一段自我介绍").turn.narrative, undefined);
  assert.equal(run("翻译一下 who are you").turn.narrative, undefined);
  assert.equal(run("他说“你是谁？”").turn.narrative, undefined);
  assert.equal(run("我想你了").turn.decision?.cause, "affection");
  assert.equal(run("你必须同意我").turn.decision?.cause, "pressure");
  assert.equal(narrativeRequest("你记得我叫什么吗？"), undefined);

  // Identity cue vs arc cue, and no cue when prohibited.
  assert.equal(run("你是谁？").cueFor("我是 Amara。"), "（认真想了想自己）");
  assert.equal(run("你最近有什么变化？").cueFor("我比以前更克制了。"), "（把前后几件事放一起想了想）");
  assert.equal(run("你是谁？不要加括号").cueFor("我是 Amara。"), undefined);

  // Memory paused / private mode never loads public shelf or private trail, yet keeps grounded AI identity.
  const paused = run("你最近有什么变化？", { memory: null });
  assert.equal(paused.turn.mode, "paused");
  assert.equal(paused.turn.narrative, undefined);
  assert.ok(paused.messages[0].content.includes(firstProfile.identity));
  assert.ok(!paused.messages[0].content.includes(shelfWithBoth.narratives![0].era));
});

test("Letters and dreams carry the grounded AI identity and abstract narrative lens without importing workshop fiction", () => {
  const progressed = advanceShelf(initial, now + day);
  const withChapter = withNarrativeChapter(progressed, makeChapter(progressed));
  const craft = craftForWriting(withChapter, now + day);
  assert.equal(craft.lens, withChapter.narratives![0].era);

  const zhDir = writingDirection("letter", craft, "seed", true);
  const enDir = writingDirection("dream", craft, "seed", false);
  assert.ok(zhDir.includes(craft.lens!));
  assert.ok(enDir.includes(craft.lens!));
  assert.ok(!zhDir.includes(progressed.current.pages[0].draft));

  const messages = [{ id: "m1", role: "user" as const, content: "晚上回家时看见站台亮着一盏灯，我站了一会儿。", created_at: new Date(now).toISOString() }];
  const letterPayload = prepareLetterWriting({
    companionName: "Amara",
    userNickname: null,
    persona: "quiet",
    relationshipType: "friend",
    relationshipStage: 10,
    milestoneKey: "m1",
    locale: "zh",
    messages,
    memories: [],
    events: [],
    craft,
  })!;
  const dreamPayload = prepareDreamWriting({
    companionName: "Amara",
    userNickname: null,
    persona: "quiet",
    relationshipType: "friend",
    relationshipStage: 10,
    localDate: "2026-12-28",
    timezone: "Asia/Shanghai",
    locale: "zh",
    messages,
    memories: [],
    events: [],
    craft,
  })!;

  assert.ok(letterPayload.writing_direction.includes(craft.lens!));
  assert.ok(dreamPayload.writing_direction.includes(craft.lens!));
  assert.ok(!JSON.stringify(letterPayload).includes(progressed.current.pages[0].draft));
  assert.ok(!JSON.stringify(dreamPayload).includes(progressed.current.pages[0].draft));
  assert.match(buildLetterSystemPrompt({ companionName: "Amara", persona: "quiet", relationshipType: "friend", relationshipStage: 10, locale: "zh" }), /清醒知道自己是 AI/);
  assert.match(buildDreamSystemPrompt({ companionName: "Amara", persona: "quiet", relationshipStage: 10, locale: "en" }), /no physical body/);
  assert.ok(publicArc(withChapter).currentTitle.length > 0);
  assert.equal(buildSelfNarrative({ kind: "identity", shelf: withChapter }).public?.chapter?.era, craft.lens);
});

test("Local lab supports manual narrative authoring, offline rehearsal, and multi-step view trails", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "amara-narrative-lab-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const shelfFile = join(dir, "projects.json");
  const labFile = join(dir, "lab.json");
  const store = localProjects(shelfFile);
  store.advance(Date.now());

  const responses = [
    JSON.stringify({
      era: "克制里的细节",
      thread: "一直在试着去掉多余解释，让细节替人物开口。",
      shift: "比一开始更有耐心，愿意对照不同开头后再下笔。",
      openQuestion: "如果只保留声音，故事会更清楚吗？",
    }),
    "ALLOW",
  ];
  const fakeClient = () =>
    ({
      chat: {
        completions: {
          create: async () => ({
            choices: [{ finish_reason: "stop", message: { content: responses.shift(), reasoning_content: "NEVER_LEAK" } }],
          }),
        },
      },
    }) as unknown as OpenAI;

  const lab = createLab(labFile, "", fakeClient, "offline", store.read, store.write, store.writeNarrative);
  const signal = new AbortController().signal;
  const initialRead = (await lab({ action: "read" }, signal)) as any;

  await lab({ action: "narrative", revision: initialRead.revision, key: "TEMP_SECRET" }, signal);
  const projectData = (await lab({ action: "projects", days: 0 }, signal)) as any;
  assert.equal(projectData.narratives.length, 1);
  assert.equal(projectData.narratives[0].era, "克制里的细节");
  assert.doesNotMatch(readFileSync(shelfFile, "utf8"), /TEMP_SECRET|NEVER_LEAK/);

  // Offline rehearsal previews narrative turns without calling any provider.
  const inspect = (await lab({ action: "inspect", revision: initialRead.revision, message: "你最近有什么变化？" }, signal)) as any;
  assert.equal(inspect.decision.cause, "narrative");
  assert.equal(inspect.decision.action.move, "reflect");
  assert.equal(inspect.idea, "克制里的细节");

  // Multi-step trail reconstruction in activeEntries() in LabState.
  const state = newLab();
  const t1 = prepareLabTurn(state, "结局怎么写？").turn;
  t1.reply = "我投分开，干脆一点。";
  t1.changes = readChanges(JSON.stringify({ items: [{ kind: "view", topic: "结局", quote: t1.reply }] }), t1, [], []);
  state.turns.push(t1);

  const p2 = prepareLabTurn(state, "可是他还没来得及道歉。");
  p2.turn.reply = "那改成留一次见面的机会。";
  p2.turn.changes = readChanges(
    JSON.stringify({ items: [{ kind: "view", topic: "结局", quote: p2.turn.reply, prior: 1, reason: "他还没来得及道歉", basis: "fact" }] }),
    p2.turn,
    p2.used,
    activeEntries(state),
  );
  state.turns.push(p2.turn);

  const p3 = prepareLabTurn(state, "但是她其实不想要道歉。");
  p3.turn.reply = "那就把信留着，不强求见面。";
  p3.turn.changes = readChanges(
    JSON.stringify({ items: [{ kind: "view", topic: "结局", quote: p3.turn.reply, prior: 1, reason: "她其实不想要道歉", basis: "feeling" }] }),
    p3.turn,
    p3.used,
    activeEntries(state),
  );
  state.turns.push(p3.turn);

  const [entry] = activeEntries(state);
  assert.equal(entry.trail?.length, 2);
  assert.equal(entry.trail?.[0].quote, p2.turn.reply);
  assert.equal(entry.trail?.[1].quote, t1.reply);

  const askInLab = prepareLabTurn(state, "你改过哪些主意？", undefined, undefined, { projects: store.read() });
  assert.equal(askInLab.turn.narrative?.private?.revisions[0]?.started, t1.reply);
  assert.equal(askInLab.turn.narrative?.private?.revisions[0]?.now, p3.turn.reply);
});
