import type { Action } from "./amara-agency";
import { nextTask, type Shelf } from "./amara-projects";

const progress = /^(?:那|说说|聊聊|我想知道|我想听听|我说完了[，,。 ]*|轮到你了[，,。 ]*)?(?:你(?:自己)?(?:最近|现在|这几天|今天|这段时间)?(?:在|有在)?(?:忙|想|做|琢磨|研究|写|创作)(?:点|些|了|着)?(?:什么|啥)|你(?:最近|这几天|现在|的)?(?:有(?:什么|啥|没有)?(?:新)?(?:进展|作品|目标|计划)|的?(?:作品|项目|目标|计划|创作)(?:是什么|是啥|怎么样了?|有进展吗|做到哪了)?)|(?:给我看看|让我看看|我想看看|能看看|可以看看|看看)你(?:最近)?的?(?:作品|草稿|初稿|进度|新作)|what are you (?:thinking about|working on|writing)|what have you been working on|show me your (?:work|draft))(?:了|呢|吗|呀|啊|吧|嘛|好不好|可以吗)?[。！!？?~\s]*$/i;
const finished = /^(?:(?:给我看看|让我看看|我想看看|能看看|可以看看|看看|说说)?你(?:最近|已经|之前)?(?:做完|写完|完成|定稿)(?:了什么|的(?:作品|故事|那篇|那组))|你(?:最近)?有什么(?:已经)?完成的作品)[呢吗呀啊。！!？?~\s]*$/i;
const follow = /^(?:继续(?:说|讲)?|然后呢|展开(?:说说)?|为什么|看看(?:初稿|草稿|成品|定稿)|给我看看|改了什么|怎么改的|为什么这么改|下一步呢|进展如何|有进展吗|做完了吗|写完了吗|后来呢|再说说|说说看|tell me more|go on|show me|what changed|any progress)[吧啊呀呢。！!？?~\s]*$/i;

export function projectRequest(user: string, previous?: Action) {
  const text = user.trim();
  if (progress.test(text)) return "recent";
  if (finished.test(text)) return "finished";
  if (previous?.project !== undefined && follow.test(text)) return "follow";
}

export function projectTopic(s: Shelf, user: string, previous?: Action) {
  const request = projectRequest(user, previous);
  if (!request) return;
  const all = [s.current, ...s.archive];
  const c = request === "follow" ? all.find(v => v.id === previous?.project)
    : request === "finished" ? all.find(v => v.pages.some(p => p.final)) ?? s.current : s.current;
  if (!c) return;
  const lastFinal = c.pages.filter(p => p.final).length;
  const index = request === "follow" ? previous?.page ?? 0
    : request === "finished" && lastFinal ? lastFinal - 1 : c.pages.length - 1;
  const page = c.pages[index];
  if (!page) return;
  const label = page.final ? "定稿" : page.edit ? "改稿，待排版" : "初稿";
  const text = [
    "《" + c.title + "》" + c.aim, c.study?.note ?? c.reason,
    "已定稿 " + lastFinal + " / " + c.plan.length + " 篇。",
    "《" + page.title + "》" + label + "　" + (page.edit?.text ?? page.draft),
    page.edit && /初稿|草稿|怎么改|改了什么|draft/i.test(user) && "原先的初稿　" + page.draft,
    page.edit?.note, page.final?.note, !c.finished && "下一步　" + nextTask(c),
  ].filter(Boolean).join(" ");
  const stage = page.final ? "final" : page.edit ? "edit" : "draft";
  return { text, id: c.id, index, page: { title: page.title, stage } as const };
}
