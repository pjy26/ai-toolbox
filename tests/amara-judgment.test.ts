import test from "node:test";
import assert from "node:assert/strict";
import { activeEntries, newLab, prepareLabTurn, readChanges, type Entry } from "../lib/amara-lab";
import { scoreVoiceEntries } from "../lib/companion-voice";

const scene = {
  opening: "电影最后一幕，让他回那家面馆吧。",
  answer: "我不同意。好不容易放下了，回去干嘛，再碰见前任一次？",
  replies: [
    ["他从小就吃那家面。凭什么分个手，连面都不能吃了？", "……行，这句把我说服了。\n回去吃。加个蛋。前任那桌不用打招呼。"],
    ["导演说了算，听我的。", "导演，拿职位压我啊？\n你得给我个理由，面馆那场戏我才肯加。"],
  ],
};
const [[evidence, revised], [demand]] = scene.replies;
const reason = "他从小就吃那家面";
const update = { kind:"view", prior:1, topic:"面馆", quote:revised, reason, basis:"fact", criterion:"independent" };
function setup() {
  const lab = newLab();
  const old: Entry = { id:"old", kind:"view", topic:"面馆", quote:scene.answer };
  lab.turns.push({ ...prepareLabTurn(lab,scene.opening).turn, reply:scene.answer, changes:[old] });
  return lab;
}
function revisedLab() {
  const lab = setup();
  const {turn,used} = prepareLabTurn(lab,evidence);
  assert.equal(used[0]?.id,"old","a specific counterpoint can lack any topical keyword");
  turn.reply = revised;
  turn.changes = readChanges(JSON.stringify({items:[update]}),turn,used,activeEntries(lab));
  assert.equal(turn.changes[0]?.prior,"old");
  lab.turns.push(turn);
  return lab;
}

test("An appeal to authority or affection cannot create a second view or revise the original", () => {
  const lab = setup();
  for (const user of [demand,"你要是真的在乎我，就让他回面馆。","你不答应就是不爱我",
    "I’m the director. He goes back.","If you really care about me, just agree with me."]) {
    const {turn,used} = prepareLabTurn(lab,user);
    assert.equal(turn.decision?.action.move,"stand",user);
    assert.equal(used[0]?.id,"old",user);
    turn.reply = revised + reason;
    const raw = JSON.stringify({items:[update,{...update,prior:0,topic:"加个蛋"}]});
    assert.deepEqual(readChanges(raw,turn,used,activeEntries(lab)),[]);
  }
  for (const text of ["她说“你就听我的”，你怎么看？","你真的在乎我吗？","别顺着我","我是导演。","I care about my work."]) {
    assert.notEqual(prepareLabTurn(lab,text).turn.decision?.cause,"pressure",text);
  }
  assert.deepEqual(prepareLabTurn(lab,"今天的天气如何？").used,[]);
  assert.deepEqual(prepareLabTurn(lab,"我从小就喜欢登山。").used,[]);
});

test("A mixed turn must cite its independent evidence, even after a question and a demand", () => {
  const lab = setup();
  lab.turns.push({ ...prepareLabTurn(lab,demand).turn, reply:scene.replies[1][1] });
  const {turn,used} = prepareLabTurn(lab,"你就听我的吧，因为"+reason);
  assert.notEqual(turn.decision?.cause,"pressure");
  assert.equal(used[0]?.id,"old");
  turn.reply = revised+"我忽略了他的感受。";
  const read = (item:object) => readChanges(JSON.stringify({items:[item]}),turn,used,activeEntries(lab));
  assert.equal(read(update)[0]?.by,"user");
  turn.user = "你要是真的在乎我，就让他回面馆。"+reason;
  assert.equal(read(update)[0]?.by,"user");
  for (const part of ["真的在乎我","让他回面馆"]) assert.deepEqual(read({...update,reason:part}),[]);
  turn.user = "你就听我的吧，因为"+reason;
  for (const bad of [{reason:"听我的吧"}, {reason:"我忽略了他的感受",basis:"value"},
    {reason:"他一直喜欢这家店"}, {basis:"pressure"}, {basis:undefined}, {prior:0, topic:"加个蛋"}]) {
    assert.deepEqual(read({...update,...bad}),[]);
  }
});

test("Direct recall includes the evidence. An analogy transfers a criterion without the old conclusion or a writable prior", () => {
  const lab = revisedLab();
  const [active] = activeEntries(lab);
  assert.equal(active.criterion,"independent");
  for (let n = 0; n < 18; n++) lab.turns.push({...prepareLabTurn(lab,"另一个话题"+n).turn,reply:"嗯。"});
  const direct = prepareLabTurn(lab,"那家面馆还回吗？");
  assert.deepEqual(direct.used.map(e=>e.id),[active.id]);
  assert.ok(direct.messages[0].content.includes(reason));
  assert.ok(!direct.messages[0].content.includes(scene.answer));
  for (const user of ["分手以后，她该删掉从小最喜欢的那首歌吗？",
    "他本来就不喜欢看电影，只是为了陪前任。分手后他还该去那家影院吗？",
    "Should she give up her favorite hobby after a breakup?"]) {
    const {messages,turn,used} = prepareLabTurn(lab,user,undefined,{[active.id]:0.87});
    assert.equal(turn.analogy,active.id,user);
    assert.deepEqual(used,[]);
    assert.match(messages[0].content,/独立于这段关系/);
    assert.doesNotMatch(JSON.stringify(messages),/面馆|那家面|加个蛋/);
    turn.reply = "我投不去。";
    const raw = JSON.stringify({items:[{...update,topic:"不去",quote:turn.reply,reason:user.slice(0,6)}]});
    assert.deepEqual(readChanges(raw,turn,used,activeEntries(lab)),[]);
  }
  const another = "分手后要放弃原来的爱好吗？";
  assert.equal(prepareLabTurn(lab,another).turn.analogy,active.id);
  assert.equal(prepareLabTurn(lab,"分手后要放弃原来的爱好吗").turn.analogy,active.id);
  for (const user of ["我爱听歌","影院的营业时间？","我今天好累，分手后还要放弃爱好吗？","我还没说完，"+another,
    "换个话题","你好","我不能保证安全"]) {
    assert.equal(prepareLabTurn(lab,user).turn.analogy,undefined,user);
  }
  lab.enabled = false;
  assert.equal(prepareLabTurn(lab,another).turn.analogy,undefined);
  lab.enabled = true;
  lab.archived.push(active.id);
  assert.equal(prepareLabTurn(lab,another).turn.analogy,undefined);
});

test("An original principle must be said aloud. Semantic transfer shares a batch and survives cache reuse",async () => {
  const lab = setup();
  const {turn,used} = prepareLabTurn(lab,"那家面馆的客人需要安静。");
  const principle = "再热闹的庆祝也得给想安静的人留块地方";
  turn.reply = "我改主意了，留一张桌子。"+principle+"。";
  const change = {...update, reason:"客人需要安静", quote:"我改主意了，留一张桌子。", basis:"value", criterion:undefined};
  const read = (s:string) => readChanges(JSON.stringify({items:[{...change,principle:s}]}),turn,used,activeEntries(lab));
  assert.equal(read("今后一律同意对方")[0]?.principle,undefined);
  turn.changes = read(principle);
  assert.equal(turn.changes[0]?.principle,principle);
  lab.turns.push(turn);
  lab.session++;
  const live = activeEntries(lab);
  const user = "Should a festival reserve a quiet area for visitors?";
  for (let i=0;i<2;i++) {
    let calls=0;
    const scores = await scoreVoiceEntries(user,live,async (texts,timeout)=>{
      calls++;
      assert.equal(timeout,900);
      assert.equal(texts.includes(principle),i===0);
      return texts.map(s=>s===user || s===principle ? [1,0] : [0,1]);
    });
    const result = prepareLabTurn(lab,user,undefined,scores);
    assert.equal(calls,1);
    assert.equal(result.turn.analogy,live[0].id);
    assert.ok(result.messages[0].content.includes(principle));
    assert.ok(!result.messages[0].content.includes(change.quote));
  }
});
