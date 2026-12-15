import assert from "node:assert/strict";
import test from "node:test";
import { buildCompanionMessages, type CompanionRow } from "../lib/companion-context";
import { createCompanionStream } from "../lib/companion-stream";
import { decideCuriosityGuidance } from "../lib/curiosity-guidance";
import { decideDigitalInnerLife } from "../lib/digital-inner-life";
import { resolveReplyFocus, titleCorrection } from "../lib/reply-focus";
import { readSavedReply } from "../lib/chat-reply";

const now = new Date("2026-12-15T12:57:00Z");
const companion: CompanionRow = {
  id: "c", user_id: "u", relationship_type: "lover", gender: "男",
  companion_name: "Amara", user_nickname: null, persona: "gentle", relationship_stage: 1,
};
const previous = { role: "assistant", content: "你放了以后，回来跟我讲讲是哪首，我也想知道。" };
const history = [{ role: "user", content: "想一起听歌" }, previous];

test("Immediate title answers take precedence over ambient thoughts and two-question pacing", () => {
  const chat = [{role: "assistant", content: "还听吗？"}, history[0], {...previous, content:"听的是哪首？"}];
  const message = "疑心病";
  const decision = decideCuriosityGuidance({message, recentHistory: chat});
  assert.equal(decision.trace, "title_reply");
  const inner = decideDigitalInnerLife({
    message, recentHistory: chat, now, persona: "gentle", locale: "zh", curiosityDecision: decision,
  });
  assert.equal(inner.level, "off");
  const distracting = decideDigitalInnerLife({ message:"你在干嘛呀", now, persona:"gentle", locale:"zh" });
  for (const promptMode of ["legacy", "v2"] as const) {
    const msgs = buildCompanionMessages({
      companion, userGender:"", profileText:"", memText:"", eventsText:"", vetoText:"",
      freshEmotionState:null, freshLiveState:null, dbHistory:history, clientHistory:[],
      message, locale:"zh", timezone:"Asia/Shanghai", now, promptMode, curiosityDecision:null,
      interactionHint:"unrelated optional hint", innerLifeDecision:distracting,
    });
    assert.deepEqual(msgs.at(-1), {role:"user", content:message});
    assert.equal(msgs.at(-3)?.content, previous.content);
    const dynamic = String(msgs.at(-2)?.content);
    assert.match(dynamic, /歌名/);
    assert.doesNotMatch(dynamic, /疑心病|digital_inner_moment|unrelated optional hint/);
  }
});

test("Use the last fresh request, not a keyword, an old topic, an offer, or a real disclosure", () => {
  const focus = (message: string, content: string) =>
    resolveReplyFocus(message, [{role:"assistant", content}]);
  assert.equal(resolveReplyFocus("疑心病", history), "song");
  assert.equal(focus("十年", "你刚才放的是哪首歌？"), "song");
  assert.equal(focus("你不是真正的快乐", "歌名呢？"), "song");
  assert.equal(focus("活着", "最近在读哪本书呀？"), "book");
  assert.equal(focus("《无间道》", "你说的是哪部电影？"), "film");
  assert.equal(focus("Bad Habits", "Which song did you pick?"), "song");
  for (const message of ["我有疑心病", "我最近很容易怀疑别人", "我被人说了", "有点难过", "不知道", "嗯", "不想说", "想听", "好呀", "你呢？"]) {
    assert.equal(resolveReplyFocus(message, history), null, message);
  }
  assert.equal(resolveReplyFocus("疑心病", []), null);
  assert.equal(resolveReplyFocus("疑心病", [{...previous, created_at:"2026-12-15T03:00:00Z"}], now.getTime()), null);
  assert.equal(focus("疑心病", "你说这首歌名有意思吗？"), null);
  assert.equal(focus("不舒服", "听的是哪首？你现在感觉怎么样？"), null);
  assert.equal(focus("好啊", "想听听我选了哪首吗？"), null);
  assert.equal(resolveReplyFocus("在哪", history), "question");
  assert.equal(resolveReplyFocus("hi", history), "greeting");
});

test("No random topic over a short answer, greeting or direct follow-up. Invitations still work", () => {
  const recentHistory = [{role:"assistant", content:"你是想去走走，还是想去吃饭？"}];
  const inner = (message:string) => decideDigitalInnerLife({message, recentHistory, now, persona:"gentle", locale:"zh"});
  for (const text of ["hi", "西湖", "在哪", "你喜欢这首歌吗？"]) assert.equal(inner(text).level, "off", text);
  assert.equal(inner("你在干嘛呀？").level, "foreground");
  assert.equal(inner("换你讲吧").level, "foreground");
  const chat = [...recentHistory, {role:"user", content:"小象在哪"}, {role:"assistant", content:"想它了？"}];
  assert.equal(decideCuriosityGuidance({message:"在哪", recentHistory:chat}).trace, "direct_question");
});

test("A personal interpretation of a title never reaches review, storage or the UI, even on a failed retry", async () => {
  const bad = "是说自己容易想太多，还是被谁这样说过？我猜是后者。";
  const good = "《疑心病》啊。光看名字，我就想把那个问号留在歌里。";
  const focus = resolveReplyFocus("疑心病", history);
  assert.equal(titleCorrection(null, bad, "zh"), null);
  assert.equal(titleCorrection(focus, good, "zh"), null);
  for (const retry of [good, bad, null]) {
    let count = 0;
    const checked:string[] = [];
    const stream = createCompanionStream({
      requestId:"focus", locale:"zh", heartbeatIntervalMs:0,
      generate: async () => ({text:bad}),
      correction: (text) => titleCorrection(focus, text, "zh"),
      regenerate: async (instruction) => {
        count++;
        assert.match(instruction ?? "", /歌名/);
        if (!retry) throw new Error("timeout");
        return { text:retry, attempts:1, durationMs:2, firstTokenMs:1, thinkingMode:"disabled",
          fallbackUsed:false, finishReason:"stop", sawReasoning:false, usage:null };
      },
      review: async text => { checked.push(text); return {status:"allowed", verdict:null} as any; },
      onPersist: async text => { checked.push(text); },
    });
    const shown = await readSavedReply(new Response(stream), "failed");
    assert.equal(count, 1);
    assert.deepEqual(checked, [shown, shown]);
    assert.doesNotMatch(shown, /被谁|自己容易/);
    if (retry === good) assert.equal(shown, good);
    else assert.match(shown, /歌名/);
  }
});
