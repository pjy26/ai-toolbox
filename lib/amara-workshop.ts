// Original, fictional material for the public workshop. Neither this module
// nor the clock accepts conversation history, model output or account data.
import type { InnerState } from "./amara-inner";

type Scene = [title: string, setup: string, detail: string, alternate: string, explanation: string];
type Brief = {
  title: string; aim: string; drive: keyof Pick<InnerState, "curiosity" | "expression" | "creativity">;
  reason: string; scenes: Scene[];
};

export const briefs: Brief[] = [
  {
    title: "老习惯", aim: "写三个小故事，让人从一个动作看出两个人有多熟。",
    drive: "creativity", reason: "想试着把两个人相处的好几年，写进一个小动作里。",
    scenes: [
      ["面馆", "她刚把筷子拆开。", "他已经把自己碗里的香菜全夹给了她。", "他把两碗里的葱都挑进了自己碗里。", "他们早就知道彼此的口味了。"],
      ["借伞", "出门前他说不下雨。", "她往他包里塞了把伞，拉链只拉到他惯用的左边。", "她没接话，把伞插回了他包的侧袋。", "她太了解他了。"],
      ["电影院", "灯暗下来。", "两个人同时把中间的扶手抬了起来。", "他没回头，手心里已经多了她摘下的眼镜。", "他们很有默契。"],
      ["热牛奶", "他在厨房喊了一声烫。", "她从沙发上伸出手，等着接走杯子上那层奶皮。", "她连书都没放下，伸手递过去一块折好的毛巾。", "他们已经这样过了好多年。"],
      ["称呼", "电话刚接通，她只喂了一声。", "那边就问，怎么又在楼梯间哭。", "那边停了停，说，等我，我去接你。", "他太熟悉她的声音了。"],
      ["夜班", "她轻手轻脚地开了门。", "茶几上那包薯片已经被人提前撕开了。", "玄关的拖鞋尖朝里，正好隔着她的一步。", "他知道她回来怕吵醒别人。"],
    ],
  },
  {
    title: "最后一次", aim: "改三个故事的结尾，不用谁开口说再见。",
    drive: "expression", reason: "有些结尾把话说得太满了。想看看人物最后做了什么。",
    scenes: [
      ["交钥匙", "搬家师傅按了两次喇叭。", "他又上了一趟楼，撕下门框上最后一截身高贴。", "他把门牌号拍下来，才把钥匙推进信箱。", "他很舍不得这个家。"],
      ["末班船", "船离岸了。", "她把举了半天的手放下，低头扣好袖扣。", "岸上的人又跟着走了几步，直到栏杆拐弯。", "这就是他们的告别。"],
      ["退房", "前台问住得还好吗。", "她说挺好，把两张房卡叠得严丝合缝。", "她点了点头，又回头看了一眼那部旧电梯。", "她以后不会再来了。"],
      ["散场", "演出结束，观众走光了。", "鼓手拆下鼓皮，让每个人签在背面。", "主唱拔掉话筒，清唱了一遍最早的那首歌。", "乐队就要解散了。"],
      ["黑板", "放学铃响过很久了。", "值日生擦完黑板，留下右下角那句暑假快乐。", "班长把座位表叠了两折，装进了校服口袋。", "大家都要毕业了。"],
      ["打烊", "小店明天拆招牌。", "老板收了板凳，给门口那盆葱换了个轻点的盆。", "老板把赊账本一页页撕了，垫进搬家的纸箱。", "这一切终于结束了。"],
    ],
  },
  {
    title: "听见一条街", aim: "写三个只靠声音就能猜出地点的片段，把地名留在标题里。",
    drive: "curiosity", reason: "想弄明白，哪一种声音单独出现，就能让人想到一个地方。",
    scenes: [
      ["菜场", "刚过六点。", "硬币在铁盘里转，有人喊，葱送你了。", "塑料袋一抖，旁边有人喊，排骨剁成小块。", "菜场开始热闹了。"],
      ["地铁", "耳机里正好静了两秒。", "三声短促的滴滴滴，两扇门在身后合拢。", "广播说，下一站可以换乘二号线。", "这是早高峰的地铁。"],
      ["理发店", "他没敢动。", "推子嗡嗡地绕过左耳，剪刀在右耳边响了两下。", "剪刀咔嚓一声，有人问，鬓角还要短点吗。", "他正在理发店里。"],
      ["修车摊", "午后，街角。", "打气筒吱呀几下，接着是水盆里一串气泡声。", "车铃叮地响了一下，有人说，再捏一下前刹。", "这里是修车摊。"],
      ["轮渡", "风一下大了。", "汽笛拖了个长音，江水拍着船舷。", "跳板砰地落下，几百辆自行车的铃声涌上岸。", "轮渡靠岸了。"],
      ["小剧场", "先是一阵干咳。", "报幕声落下，木地板上响起一串急促的皮鞋声。", "有人低声说幕开了，翻节目单的声音一下停了。", "他们正在剧场。"],
    ],
  },
];

// Different openings change where the reader enters each fictional scene.
// Once a technique has worked across a set, compare new cuts under a budget.
const openings = [
  [
    ["还是靠窗那桌。","两碗面刚端上来。"], ["楼下有人收衣服了。","电梯已经到了。"],
    ["片头亮了。","最后一排就坐了他们俩。"], ["厨房传来一声烫。","牛奶刚倒好。"],
    ["她刚说了个喂。","她清了清嗓子才接电话。"], ["凌晨两点。","她拎着高跟鞋进门。"],
  ], [
    ["车在楼下等。","屋里只剩一把梯子。"], ["缆绳松了。","码头上的人越来越小。"],
    ["前台问睡好了吗。","前台问还要叫车吗。"], ["空场了。","保洁员开始收走空瓶。"],
    ["最后一天。","走廊里只剩风扇声。"], ["明天拆店。","拆迁队约了明早八点。"],
  ], [
    ["天刚亮。","卷帘门哗啦啦响成一片。"], ["耳机没电了。","隔着一扇刚擦过的玻璃。"],
    ["他闭上眼。","围布刚扣好。"], ["街角。","午睡刚醒。"],
    ["起风了。","两岸的灯刚亮。"], ["灯灭了。","有人清了清嗓子。"],
  ],
];

export type Study = { average: number; target: number; note: string };

export type Page = {
  scene: number; title: string; started: number; draft: string;
  paper: string; ink: string; strength: number;
  edit?: { at: number; text: string; note: string };
  final?: { at: number; ink: string; strength: number; contrast: number; note: string };
};

function rgb(hex: string) {
  return [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
}
function mix(paper: string, ink: string, percent: number) {
  const target = rgb(ink);
  return "#" + rgb(paper).map((v, i) =>
    Math.round(v + (target[i] - v) * percent / 100).toString(16).padStart(2, "0")).join("");
}
function light(hex: string) {
  const [r, g, b] = rgb(hex).map(x => x / 255).map(x => x <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4);
  return .2126 * r + .7152 * g + .0722 * b;
}
export function contrast(a: string, b: string) {
  const x = light(a), y = light(b);
  return (Math.max(x, y) + .05) / (Math.min(x, y) + .05);
}
const pigment = (paper: string) => light(paper) < .3 ? "#f6f3ea" : "#102336";

export function nextStudy(previous: Page[]): Study {
  const average = Math.round(previous.reduce((n,p) => n + p.edit!.text.length, 0) / previous.length);
  const target = average <= 23 ? average + 5 : average - 3;
  const aim = target > average ? "给开头多留一点地方" : "把开头再写短一点";
  return { average, target, note: "上次每篇平均 " + average + " 字。这回想" + aim + "，试试 " + target + " 字左右。" };
}

export function draftPage(brief: number, scene: number, state: InnerState, at: number, prior?: Page, study?: Study): Page {
  const [title, setup, detail, alternate, explanation] = briefs[brief].scenes[scene];
  const night = state.tone === "quiet" || state.expression > state.curiosity + 10;
  const paper = night ? mix("#132236", "#475560", state.mood) : mix("#d0deec", "#fcf3db", state.mood);
  // Reuse the last successful ink density for a similar background.
  const strength = prior?.final && pigment(prior.paper) === pigment(paper) ? prior.final.strength : 42;
  const ink = mix(paper, pigment(paper), strength);
  const ending = state.creativity >= state.expression ? detail : alternate;
  const lead = study ? openings[brief][scene][state.curiosity > state.expression ? 1 : 0] : setup;
  return { scene, title, started: at, draft: lead + ending + (study ? "" : explanation), paper, ink, strength };
}

export function editPage(page: Page, brief: number, at: number, previous: Page[], study?: Study) {
  const [, setup, detail, alternate, explanation] = briefs[brief].scenes[page.scene];
  const leads = study ? [setup, ...openings[brief][page.scene]] : [setup];
  const candidates = leads.flatMap(lead => [lead + detail, lead + alternate]);
  const cost = (text: string) => (previous.some(p => p.edit?.text === text) ? 100 : 0)
    + (study ? Math.abs(text.length - study.target) : Math.max(0, text.length - 32)) * 4
    + (page.draft.startsWith(text) ? 0 : 2);
  const text = candidates.sort((a,b) => cost(a) - cost(b))[0];
  if (study) {
    const repeated = previous.some(p => p.edit?.text === page.draft);
    const result = text === page.draft ? "保留初稿。" : repeated ? "这个写法用过了，换一种。" : "换了一个写法。";
    return { at, text, note: "对照了六个版本，" + result + "原稿 " + page.draft.length + " 字，选中的版本 " + text.length + " 字。" };
  }
  const changed = page.draft.startsWith(text) ? "" : "换一个收尾。";
  return { at, text, note: changed + "删掉「" + explanation + "」让细节自己说话。" };
}

export function finishPage(page: Page, at: number) {
  // Use the lightest ink coverage that still meets this collection's target.
  let strength = 0, ink = page.paper;
  while (contrast(ink, page.paper) < 7 && strength < 100) ink = mix(page.paper, pigment(page.paper), ++strength);
  const ratio = contrast(ink, page.paper);
  if (!page.edit || ratio < 7) throw Error("Unfinished page");
  const old = contrast(page.ink, page.paper);
  const note = strength === page.strength ? "保留上一次调好的墨色。"
    : (strength > page.strength ? "加深字与底色的差别。" : "把字色调柔和一点。")
      + "对比度从 " + old.toFixed(1) + " 调到 " + ratio.toFixed(1) + "。";
  return { at, ink, strength, contrast: ratio, note };
}
