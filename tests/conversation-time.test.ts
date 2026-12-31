import test from "node:test";
import assert from "node:assert/strict";
import { prepareVoiceTurn, type VoiceMemory } from "../lib/amara-lab";
import { type ChatMessage } from "../lib/companion-context";
import { generateCompanionText } from "../lib/companion-model";
import { conversationTime, PROACTIVE_BREAK_MS, TOPIC_BREAK_MS } from "../lib/conversation-time";
import { prepareCompanionVoice } from "../lib/companion-voice";
import { withOutreach } from "../lib/chat-outreach-store";
import { voiceJobContext } from "../lib/voice-store";

const now = new Date("2026-12-30T16:10:00Z");
const at = (hours: number) => new Date(now.getTime() - hours * 3600000).toISOString();
const old = "要去青岛还是厦门？";
function pair(hours: number, user="周末想出去玩", reply=old): ChatMessage[] {
  return [{ role: "user", id: "u"+hours, content: user, created_at: at(hours) },
    { role: "assistant", id:"a"+hours, content: reply, created_at: at(hours) }];
}
const memory: VoiceMemory = {
  entries: [{ id:"plan", kind:"plan", topic:"旅行", quote: "我想聊聊旅行，"+old, at: at(72) },
    { id:"pet", kind:"shared", speaker:"user", topic:"猫咪", quote:"我家的猫叫元宝", at:at(72) }],
  focus:["plan"], invited:[], previous: { move:"develop", ref:"plan", at:at(72) },
  semanticScores: { plan:0.61 },
};
function run(user:string, history=pair(72), mem:VoiceMemory|null=memory) {
  return prepareVoiceTurn({ history, user, memory:mem, locale:"zh", now, timezone:"Asia/Shanghai" });
}

test("An unanswered question stays out of both models and extraction on return, including the second turn", () => {
  for (const text of ["今天老板给我涨工资了", "在吗", "嗯", "换个话题", "为什么", "我好累", "你好"]) {
    const voice = run(text);
    assert.equal(voice.turn.recent,0);
    assert.equal(voice.thinkingContext.clock.相隔自然日,3);
    assert.equal(voice.thinkingContext.clock.当前当地时间,"2026-12-31 00:10");
    assert.equal(voice.thinkingContext.clock.星期,"周四");
    assert.ok(!JSON.stringify([voice.messages,voice.thinkingContext]).includes(old));
    assert.equal(voice.turn.mode !== "invited",true);
    assert.deepEqual(voiceJobContext(voice.turn,"好",voice.activeHistory)?.recentIds,[]);
  }
  const next = run("我想庆祝一下",[...pair(72),...pair(0.01,"我涨工资了","真好！")]);
  assert.equal(next.turn.recent,1);
  assert.deepEqual(voiceJobContext(next.turn,"好",next.activeHistory)?.recentIds,["u0.01"]);
  assert.ok(!JSON.stringify(next.messages).includes(old));
  assert.equal(run("我家的猫叫什么？").used[0].id,"pet");
});

test("Narrating a different event in the past does not reopen an unanswered question", () => {
  for (const text of ["昨天我提车了", "昨天我问了老板，他说可以给我涨工资", "昨天我写了个小游戏",
    "刚才我问了同事一个问题", "上次我选了红色的手机", "Last time I went to the gym I got hurt."]) {
    const voice = run(text);
    assert.equal(voice.turn.recent, 0, text);
    assert.equal(voice.thinkingContext.clock.接续, undefined, text);
    assert.ok(!JSON.stringify([voice.messages, voice.thinkingContext]).includes(old), text);
  }
  for (const [reply, text] of [["你为什么想去旅行？", "为什么"], ["你昨天提到考试，感觉怎么样？", "怎么样"],
    ["最近工作忙吗？", "工作忙"], ["为什么想去青岛，是看海还是探亲？", "为什么"]]) {
    assert.equal(run(text, pair(72, "我想出去走走", reply), null).turn.recent, 0, text);
  }
});

test("Generic continuation words cannot bypass the post-break memory filter", () => {
  for (const text of ["我还想买个键盘", "之前买的鞋坏了", "刚才老板给我涨工资了", "还记得我家的猫吗？"]) {
    for (const history of [pair(72), [...pair(72), ...pair(0.1,"你好","嗨")]]) {
      const voice = run(text, history);
      assert.ok(!JSON.stringify([voice.messages, voice.thinkingContext]).includes(old), text);
    }
  }
  assert.equal(run("还记得我家的猫叫什么吗？").used[0].id, "pet");
});

test("Explicit resumption and genuine choice replies preserve the earlier exchange with its original dates", () => {
  for (const answer of ["接着上次的聊吧", "继续", "你上次问我的问题是什么？", "上次我跟你说的那件事", "我们之前聊的旅行", "昨天我问你的问题", "第二个", "我选青岛", "厦门", "go on", "What did we discuss last time?"]) {
    const voice=run(answer);
    assert.equal(voice.turn.recent,1,answer);
    assert.equal(voice.messages[2].content,old);
    assert.ok(voice.thinkingContext.clock.接续);
    assert.match(voice.messages[0].content,/2026-12-28 00:10/);
  }
  const follow = run("说说理由",[...pair(72),...pair(0.1,"继续","那我建议青岛")]);
  assert.equal(follow.turn.recent,2);
  assert.equal(run("上次你问我的问题是什么？",[...pair(72),...pair(0.01,"你好","嗨")]).turn.recent,2);
  assert.equal(
    run("说说理由",[...pair(72),...pair(0.05,"你好","嗨"),...pair(0.01,"上次你问我的问题是什么？","我上次问你要去青岛还是厦门。")]).turn.recent,
    3,
  );
  assert.equal(run("别再提上次你说的了，来聊音乐").turn.recent,0);
});

test("Elapsed time and local dates are independent at midnight, at DST and at six hours", () => {
  const just = run("还没想好",pair(0.25));
  assert.equal(just.turn.recent,1);
  assert.equal(just.thinkingContext.clock.相隔自然日,1);
  assert.equal(just.thinkingContext.clock.相隔分钟,15);
  assert.equal(run("新话题",pair(TOPIC_BREAK_MS / 3600000)).turn.recent,0);
  assert.equal(run("还没想好",pair(5.99)).turn.recent,1);
  const dst=conversationTime([{ role:"assistant",content:"Here",created_at:"2026-03-08T06:55:00Z" }],
    "Hi",new Date("2026-03-08T07:05:00Z"),"America/New_York");
  assert.equal(dst.clock.相隔分钟,10);
  assert.equal(dst.clock.当前当地时间,"2026-03-08 03:05");
  assert.equal(run("早",pair(72),null).turn.recent,0);
  assert.equal(run("早",pair(6,"我不能保证安全","先联系身边的人。")).turn.mode,"safety");
  assert.equal(run("我不能保证安全").turn.mode,"safety");
  assert.equal(run("我不能保证安全").messages[0].content.includes("当前当地时间"),false);
});

test("Short anaphora cannot send stale assistant text to the embedding provider", async () => {
  const inputs:string[]=[];
  const db = { rpc: () => ({ abortSignal: async () => ({ data: { refs:[], focus:[] } }) }) };
  await prepareCompanionVoice(db, { userId:"u",companionId:"c",sessionId:"s",messageId:"m",turnId:"t" },{
    history:pair(72), now, timezone:"Asia/Shanghai", message:"为什么", enabled:true, locale:"zh", ephemeral:false,
    liveState:{}, durable:true, embedBatch:async texts=>{ inputs.push(...texts); return [null]; },
  });
  assert.deepEqual(inputs,["为什么"]);
});

test("Answering a previous choice can bypass an intervening standalone note, even without memory", () => {
  const note:ChatMessage={ role:"assistant", content:"我把故事结尾那句对白删掉了。", created_at:at(1), proactive:true, id:"n" };
  for (const hours of [1,36]) {
    const timeline = withOutreach(pair(72), {...note, created_at:at(hours)});
    for (const text of ["上次你问我的，我选第二个", "我选青岛", "第二个"]) {
      const voice = run(text, timeline, null);
      assert.deepEqual(voice.activeHistory, pair(72), text);
      assert.ok(voice.thinkingContext.clock.接续);
    }
    assert.deepEqual(run("说说理由", [...timeline, ...pair(0.1,"我选青岛","我也是")], null).activeHistory.slice(0,2), pair(72));
    assert.deepEqual(run("继续", timeline, null).activeHistory.map(m => m.id), ["n"]);
    assert.deepEqual(run("刚看到你的留言", timeline, null).activeHistory.map(m => m.id), ["n"]);
  }
});

test("A standalone delivery starts its own exchange and never fakes a user turn", async () => {
  const note:ChatMessage={ role:"assistant", content:"我把故事结尾那句对白删掉了。", created_at:at(1), proactive:true, id:"n" };
  const timeline=withOutreach(pair(72),note);
  assert.deepEqual(run("为什么删掉了",timeline).messages.slice(1,-1),[{role:"assistant",content:note.content}]);
  assert.equal(run("我上次什么时候来的",timeline).thinkingContext.clock.对方上次发言,"2026-12-28 00:10");
  // Same-day/evening reply to a daytime outreach (e.g. 8h later, under 24h) keeps the note in context.
  const eveningNote={ ...note, created_at:at(8) };
  assert.equal(PROACTIVE_BREAK_MS, 24 * 3_600_000);
  assert.deepEqual(run("谢谢你，刚面完感觉还不错",withOutreach(pair(72),eveningNote)).messages.slice(1,-1),[{role:"assistant",content:note.content}]);
  const older={ ...note, created_at:at(36) };
  assert.equal(run("刚看到你的留言",withOutreach(pair(72),older)).messages[1].content,note.content);
  assert.deepEqual(run("刚看到一条新闻",withOutreach(pair(72),older)).activeHistory,[]);
  assert.deepEqual(run("新话题",withOutreach(pair(72),older)).activeHistory,[]);
  assert.equal(run("继续",withOutreach([...pair(72),...pair(0.2,"这样更好","我也觉得")],note)).activeHistory.length,3);

  // If a strict provider rejects [system, assistant, user] with 400, generateCompanionText folds the leading assistant note into system on retry.
  const seen: any[] = [];
  const strictClient = {
    chat: {
      completions: {
        create: async (req: any) => {
          seen.push(req.messages);
          if (req.messages[1]?.role === "assistant") {
            const err: any = new Error("first non-system message must be user");
            err.status = 400;
            throw err;
          }
          return { choices: [{ message: { content: "因为删掉后留白更有味道。" }, finish_reason: "stop" }] };
        },
      },
    },
  };
  const reply = await generateCompanionText({
    messages: run("为什么删掉了", timeline).messages,
    mode: "non_stream",
    client: strictClient as any,
  });
  assert.equal(reply.fallbackUsed, true);
  assert.equal(reply.text, "因为删掉后留白更有味道。");
  assert.equal(seen.length, 2);
  assert.equal(seen[1][0].role, "system");
  assert.ok(seen[1][0].content.includes(note.content));
  assert.equal(seen[1][1].role, "user");
  assert.equal(seen[1][1].content, "为什么删掉了");
});
