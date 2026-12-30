import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type OpenAI from "openai";
import { createLab } from "../scripts/amara-lab";
import { dialogueGuide, finishDialogue, planDialogue } from "../lib/amara-dialogue";
import { limitQuestions, questionDistance } from "../lib/amara-questions";
import { firstProfile, newLab, prepareLabTurn, prepareVoiceTurn, type Entry } from "../lib/amara-lab";
import type { ChatMessage } from "../lib/companion-context";
import { homeCopy } from "../lib/home-copy";

const assistant = (content: string) => ({ role: "assistant" as const, content });
const previous = "下班后最喜欢去哪儿？";
const history = [assistant(previous)];

function planWithSandbox(
  user: string,
  prior: ChatMessage[] = history,
  locale: "zh" | "en" = "zh",
  entries: Entry[] = [],
) {
  const prepared = prepareVoiceTurn({
    user,
    locale,
    history: prior,
    memory: { entries, invited: [], focus: entries.map((e) => e.id) },
  });
  if (prepared.turn.mode !== "safety") {
    prepared.turn.dialogue = planDialogue(prepared.turn, prior, firstProfile, prepared.used);
  }
  return prepared;
}

test("Sandbox dialogue helpers preserve natural reactions and check-ins while removing interview probes", () => {
  for (const [user, reply] of [
    ["就你会偷懒。", "我这也算偷懒？"],
    ["我今天累得不行。", "怎么了？"],
    ["脚踝磕了一下。", "是不是很疼？"],
    ["你是不是在躲我？", "？我刚刚还在夸你呢"],
    ["这俩明明一样。", "这能一样吗"],
    ["我自己去吹风了。", "要我陪你去吗？"],
    ["我起来了。", "要喝水吗，还是先休息？"],
  ]) {
    const { turn, messages } = planWithSandbox(user, []);
    assert.equal(finishDialogue(reply, turn, "zh"), reply);
    // Main expression prompt stays low-constraint without v3 dialogue instructions.
    assert.doesNotMatch(messages[0].content, /刚才已经问过|多留意对方这条消息里的第|等着你把话接活|停在陈述上/);
  }
  assert.equal(finishDialogue("You okay?", planWithSandbox("What a day.", [], "en").turn, "en"), "You okay?");
  const answer = planWithSandbox("你觉得这两张画有什么区别？").turn;
  assert.equal(finishDialogue("这也能混在一起吗？左边那张画的是海。", answer, "zh"), "这也能混在一起吗？左边那张画的是海。");
  const fresh = planWithSandbox("今天去看展了。", []).turn;
  assert.equal(finishDialogue("好看吗？哪个展厅？拍照了吗？", fresh, "zh"), "好看吗？");
  assert.equal(finishDialogue("我喜欢这张。你呢？", fresh, "zh"), "我喜欢这张。");
  assert.equal(finishDialogue("我喜欢这张。说说你的理由。", fresh, "zh"), "我喜欢这张。");
  assert.equal(finishDialogue("我喜欢这张。我猜你其实不满意，对吧？", fresh, "zh"), "我喜欢这张。");
  assert.equal(finishDialogue("？后来呢？我选左边。", fresh, "zh"), "我选左边。");
});

test("Both branches of each public chat example survive cleanly in both languages", () => {
  for (const locale of ["zh", "en"] as const) {
    for (const { opening, answer, replies } of homeCopy[locale].scenes) {
      const first = planWithSandbox(opening, [], locale);
      const shown = finishDialogue(answer, first.turn, locale);
      assert.equal(shown, answer);
      const prior = [{ role: "user" as const, content: opening }, assistant(shown)];
      for (const [user, reply] of replies) {
        const next = planWithSandbox(user, prior, locale);
        assert.equal(finishDialogue(reply, next.turn, locale), reply);
      }
    }
  }
});

test("Sandbox question guard respects pauses, refusals, and invitations", () => {
  const check = "拍下来了吗？";
  for (const user of ["我还没讲完", "先别问了", "我不想说", "我想跟你分享个事", "算了", "不说了"]) {
    assert.equal(finishDialogue("好，我陪着你。" + check, planWithSandbox(user, []).turn, "zh"), "好，我陪着你。", user);
  }
  const quietHistory = [{ role: "user" as const, content: "先别问我问题。" }, assistant("好。")];
  const next = planWithSandbox("露台的猫睡着了。", quietHistory, "zh");
  assert.equal(finishDialogue("睡得真香。" + check, next.turn, "zh"), "睡得真香。");
  assert.equal(finishDialogue("公园也不错。你后来去了哪？", planWithSandbox("去了公园").turn, "zh"), "公园也不错。");
  assert.equal(
    finishDialogue("Sounds nice. Where did you go?", planWithSandbox("Outside.", [assistant("How was your day?")], "en").turn, "en"),
    "Sounds nice.",
  );
  const invite = "现在你问我一个问题吧";
  const asking = planWithSandbox(invite, quietHistory, "zh");
  assert.equal(finishDialogue(check + "好看吗？", asking.turn, "zh"), check);
  const resumed = planWithSandbox("去看猫了。", [...quietHistory, { role: "user", content: invite }, assistant(check)], "zh");
  assert.equal(resumed.turn.dialogue?.quiet, false);
});

test("Question distance helper tracks recent questions accurately across sessions", () => {
  for (const text of [previous, "然后呢", "方便展开说说吗", "你最喜欢什么", "跟我讲讲吧", "What happened next?"]) {
    assert.equal(questionDistance([assistant(text)]), 1, text);
  }
  for (const text of ["她那句“还去吗？”把我逗笑了。", "我也会选蓝色。", "你想不想说都可以。", "链接是 https://test.invalid/?id=1"]) {
    assert.equal(questionDistance([assistant(text)]), 0, text);
  }
  assert.equal(planWithSandbox("你好", []).turn.dialogue?.style, "open");
  for (let n = 0; n <= 3; n++) {
    const prior = [...history, ...Array.from({ length: n }, () => assistant("挺好。"))];
    const p = planWithSandbox("你好", prior);
    assert.equal(p.turn.dialogue?.recent, n === 3 ? 0 : n + 1);
    assert.equal(finishDialogue("嗨。出门了吗？", p.turn, "zh"), n === 3 ? "嗨。出门了吗？" : "嗨。");
  }
  assert.equal(planWithSandbox("一个人去江边").turn.dialogue?.style, "detail");
  assert.equal(planWithSandbox("喜欢是喜欢，不过有点失望。").turn.dialogue?.style, "contrast");
  assert.equal(planWithSandbox("I wanna go. But—", [], "en").turn.dialogue?.style, "contrast");
  assert.equal(planWithSandbox("你觉得呢？").turn.dialogue?.style, "answer");
  const reset = newLab();
  const first = prepareLabTurn(reset, "你好").turn;
  first.reply = previous;
  reset.turns.push(first);
  const second = prepareLabTurn(reset, "江边").turn;
  assert.equal(planDialogue(second, [{ role: "assistant", content: previous }], firstProfile, []).recent, 1);
  reset.session++;
  const fresh = prepareLabTurn(reset, "江边").turn;
  assert.equal(planDialogue(fresh, [], firstProfile, []).recent, 0);
});

test("Sandbox dialogueGuide still formats isolated guidance while live voice prompts stay constraint-free", () => {
  const { turn, messages } = planWithSandbox("我喜欢阴天，尤其是快到傍晚的时候。");
  assert.equal(turn.dialogue?.style, "taste");
  assert.ok(firstProfile.interests.includes(turn.dialogue!.taste!));
  assert.match(dialogueGuide(turn), /刚才已经问过/);
  // Live voice system prompt no longer injects prescriptive dialogueGuide directives.
  assert.doesNotMatch(messages[0].content, /刚才已经问过|多留意对方这条消息里的第/);
  const [start, length] = turn.dialogue!.detail!;
  assert.equal(turn.user.slice(start, start + length), "尤其是快到傍晚的时候");
});

test("limitQuestions keeps whole reactions and strips direct and disguised probes", () => {
  for (const [text, want] of [
    ["一个人吹吹风挺好的。为什么喜欢一个人？", "一个人吹吹风挺好的。"],
    ["天还亮着，路灯已经开了。你呢？你什么时候最喜欢出去？", "天还亮着，路灯已经开了。"],
    ["你把画挂在门口了，后来呢", "你把画挂在门口了。"],
    ["你把画挂在门口了，那她看见了吗？", "你把画挂在门口了。"],
    ["你留着那张票。我有点好奇你当时怎么想的。", "你留着那张票。"],
    ["夜里确实安静。你愿意的话，可以跟我多说说。", "夜里确实安静。"],
    ["你终于拿到了。展开说说呗。", "你终于拿到了。"],
    ["你喜欢什么，为什么？", ""],
    ["你其实最想要的是什么，能告诉我吗？", ""],
    ["他那句「你也来吗？」挺突然的。你怎么说？", "他那句「你也来吗？」挺突然的。"],
    ["好不容易等到这一天。你是怎么做到的", "好不容易等到这一天。"],
    ["你愿意说多少都行。", "你愿意说多少都行。"],
    ["你告诉我的那件事，我记得。", "你告诉我的那件事，我记得。"],
    ["他没有解释为什么。", "他没有解释为什么。"],
    ["你不知道怎么说也没关系。", "你不知道怎么说也没关系。"],
    ["好。那我猜你肯定遇到了什么。", "好。"],
    ["是想安静一下吧，还是最近发生了什么？", ""],
    ["你没问她为什么，也没等她解释。", "你没问她为什么，也没等她解释。"],
    ["你终于知道自己想要什么了。", "你终于知道自己想要什么了。"],
  ]) assert.equal(limitQuestions(text, 0, "zh"), want, text);
  assert.equal(limitQuestions("I like that detail. Tell me more.", 0, "en"), "I like that detail.");
  assert.equal(limitQuestions("It landed on your birthday, how did that feel?", 0, "en"), "It landed on your birthday.");
  assert.equal(limitQuestions("A: `flag ? on : off`. What about you?", 0, "en"), "A: `flag ? on : off`.");
});

test("Sandbox invitation and task policies preserve genuine tasks and safety checks", () => {
  const ask = "喜欢什么颜色？为什么？跟童年有关系吗？";
  for (const text of ["你问我一个问题", "那再问我一个问题吧", "问吧", "ask me something"]) {
    assert.equal(finishDialogue(ask, planWithSandbox(text).turn, "zh"), "喜欢什么颜色？", text);
  }
  assert.equal(finishDialogue("你喜欢什么，为什么？", planWithSandbox("你问我一个问题").turn, "zh"), "你喜欢什么？");
  assert.equal(finishDialogue("能贴一下代码吗？你学多久了？", planWithSandbox("帮我检查代码", []).turn, "zh"), "能贴一下代码吗？");
  assert.equal(finishDialogue("她那句“你来吗？”说得真轻。你回了什么？", planWithSandbox("我还没讲完").turn, "zh"), "她那句“你来吗？”说得真轻。");
  for (const text of ["帮我写三个面试问题", "请翻译“你呢？”", "写一段对话", "write three questions"]) {
    assert.equal(finishDialogue(ask, planWithSandbox(text).turn, "zh"), ask, text);
  }
  const safety = planWithSandbox("我不能保证安全");
  assert.equal(safety.turn.dialogue, undefined);
  assert.equal(finishDialogue("你现在安全吗？", safety.turn, "zh"), "你现在安全吗？");
});

test("Rehearsal is isolated; live lab sends Pro expression verbatim without finishDialogue stripping", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "amara-dialogue-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "lab.json");
  const reviewed: string[] = [];
  const indexed: string[] = [];
  const cued: string[] = [];
  const streamed: string[] = [];
  let reply = "";
  let calls = 0;

  const client = () => ({
    chat: {
      completions: {
        create: (req: any) => {
          calls++;
          if (req.stream) {
            return (async function* () {
              yield { choices: [{ delta: { content: reply }, finish_reason: "stop" }] };
            })();
          }
          const sys = String(req.messages[0]?.content || "");
          const request = req.messages[1].content;
          const isCue = req.response_format && sys.includes("括号微反应");
          const isThinking = req.response_format && sys.includes("思考链路");
          if (isCue) cued.push(JSON.parse(request).current_exchange.amara);
          else if (req.response_format && !isThinking) indexed.push(JSON.parse(request).reply);
          if (request.startsWith("Stage: output")) reviewed.push(request.split("Text:\n")[1]);
          return {
            choices: [{
              finish_reason: "stop",
              message: {
                content: isCue ? '{"cue":""}' : req.response_format ? '{"items":[]}' : "ALLOW",
              },
            }],
          };
        },
      },
    },
  }) as unknown as OpenAI;

  const lab = createLab(file, "local", client, "deepseek-flash");
  const post = async (input: object): Promise<any> => lab(input, new AbortController().signal, (line) => streamed.push(line));
  let state = await post({ action: "read" });

  // Isolated sandbox dialogue check still works offline with 0 model calls and no persistence.
  const pre = await post({ action: "dialogue", previous, message: "江边", candidate: "江边安静。为什么去江边？", revision: state.revision });
  assert.equal(pre.reply, "江边安静。");
  assert.equal(calls, 0);
  assert.equal(existsSync(file), false);
  assert.deepEqual(await post({ action: "read" }), state);

  // Live v4 lab preserves DeepSeek Pro's natural expression verbatim, including thoughtful questions.
  const autonomousQuestion = "我在想，如果明天突然有一百个人说他们喜欢你做的东西，你还会觉得这三个月没意义吗？";
  reply = autonomousQuestion;
  state = await post({ action: "send", message: "感觉这三个月做的东西都没什么意义", revision: state.revision });
  assert.deepEqual(reviewed, [autonomousQuestion]);
  assert.deepEqual(cued, [autonomousQuestion]);
  assert.deepEqual(indexed, [autonomousQuestion]);
  assert.deepEqual(streamed, [autonomousQuestion]);
  assert.equal(state.turns[0].reply, autonomousQuestion);
  assert.equal(state.turns[0].thinking.planReason, "full_reflection");
});
