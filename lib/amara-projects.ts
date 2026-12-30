import { validMonologue, type Monologue } from "./amara-monologue";
import { publicArc, validNarrativeChapter, type NarrativeChapter } from "./amara-narrative";
import { innerState, TICK_MS, type InnerState } from "./amara-inner";
import { briefs, draftPage, editPage, finishPage, nextStudy, type Page, type Study } from "./amara-workshop";

export type Collection = {
  id: number; brief: number; title: string; aim: string; reason: string;
  plan: { scene: number; title: string }[]; pages: Page[];
  finished?: number; study?: Study;
};
export type Shelf = {
  monologues?: Monologue[]; monologueAttempt?: number;
  narratives?: NarrativeChapter[]; narrativeAttempt?: number;
  version: 1; tick: number; effort: number; current: Collection; archive: Collection[];
};
const archiveLimit = 12;
const effortTarget = 1600;

function begin(state: InnerState, at: number, archive: Collection[]): Collection {
  const rank = (index: number) => {
    if (archive[0]?.brief === index) return -1;
    const rest = archive.findIndex(c => c.brief === index);
    return state[briefs[index].drive] + (rest < 0 ? 100 : Math.min(5, rest) * 24);
  };
  const brief = briefs.map((_, i) => i).sort((a,b) => rank(b) - rank(a))[0];
  const { title, aim, reason, scenes } = briefs[brief];
  const previous = archive.filter(c => c.brief === brief);
  // Prefer scenes that haven't had a turn yet, then the least recent ones.
  const start = (state.tick + state.mood) % scenes.length;
  const last = (scene: number) => previous.find(c => c.pages.some(p => p.scene === scene))?.id ?? -1;
  const plan = scenes.map((_, i) => (i + start) % scenes.length)
    .sort((a,b) => last(a) - last(b)).slice(0, 3).map(scene => ({ scene, title: scenes[scene][0] }));
  const study = previous.length ? nextStudy(previous[0].pages) : undefined;
  return { id: state.tick, brief, title, aim, reason, plan, ...(study && { study }),
    pages: [draftPage(brief, plan[0].scene, state, at, undefined, study)] };
}

export function nextTask(c: Collection) {
  const page = c.pages.at(-1)!;
  if (c.finished) return "这组三篇已完成。接下来选一个新题目。";
  if (!page.edit && c.study) return "给《" + page.title + "》试三种开头和两种收尾。";
  if (!page.edit) return "改《" + page.title + "》的结尾，去掉多余的解释。";
  if (!page.final) return "试排《" + page.title + "》，让正文和底色的对比度达到 7∶1。";
  return "写《" + c.plan[c.pages.length].title + "》的初稿。";
}

function work(s: Shelf, state: InnerState, at: number) {
  const c = s.current;
  const page = c.pages.at(-1)!;
  if (c.finished) {
    s.archive = [c, ...s.archive].slice(0, archiveLimit);
    s.current = begin(state, at, s.archive);
  } else if (!page.edit) {
    const previous = s.archive.filter(a => a.brief === c.brief).flatMap(a => a.pages);
    page.edit = editPage(page, c.brief, at, previous, c.study);
  } else if (!page.final) {
    page.final = finishPage(page, at);
    if (c.pages.length === c.plan.length) c.finished = at;
  } else {
    c.pages.push(draftPage(c.brief, c.plan[c.pages.length].scene, state, at, page, c.study));
  }
}

// Work happens on a clock tick, never on a user's message. After downtime,
// recover up to a week of effort, dating recovered results at the actual wake.
export function advanceShelf(prior: Shelf | undefined, now: number): Shelf {
  const tick = Math.floor(now / TICK_MS);
  if (!prior) return { version: 1, tick, effort: 0, current: begin(innerState(now), now, []), archive: [] };
  if (tick <= prior.tick) return prior;
  const s = structuredClone(prior);
  for (let t = Math.max(s.tick + 1, tick - 7 * 96 + 1); t <= tick; t++) {
    const state = innerState(t * TICK_MS);
    if (state.focus === "rest") continue;
    const page = s.current.pages.at(-1)!;
    const drive = s.current.finished ? state.expression : !page.edit ? state.curiosity
      : !page.final ? (state.curiosity + state.creativity) / 2 : state.creativity;
    s.effort += Math.round(drive * (.55 + state.mood / 120));
    if (s.effort < effortTarget) continue;
    s.effort -= effortTarget;
    work(s, state, now);
  }
  s.tick = tick;
  return s;
}

export function projectView(s: Shelf) {
  return {
    tick: s.tick, current: s.current, archive: s.archive, next: nextTask(s.current),
    percent: Math.floor(s.effort * 100 / effortTarget),
    arc: publicArc(s),
    narratives: s.narratives ?? [],
  };
}

// Invalid or newer saves fail closed. Never replace one with a blank shelf.
export function parseShelf(raw: unknown): Shelf {
  const s = raw as Shelf;
  const time = (n: number) => Number.isSafeInteger(n) && n >= 0;
  const color = (v: string) => /^#[a-f0-9]{6}$/.test(v);
  const valid = (c: Collection) => time(c.id) && c.id <= s.tick && briefs[c.brief]?.title === c.title
    && c.aim === briefs[c.brief].aim && c.reason === briefs[c.brief].reason
    && (!c.study || (time(c.study.target) && time(c.study.average) && typeof c.study.note === "string"))
    && c.plan.length === 3 && new Set(c.plan.map(p => p.scene)).size === 3
    && c.plan.every(p => briefs[c.brief].scenes[p.scene]?.[0] === p.title)
    && c.pages.length >= 1 && c.pages.length <= 3
    && c.pages.every((p,i) => p.scene === c.plan[i].scene && p.title === c.plan[i].title
      && time(p.started) && typeof p.draft === "string" && color(p.paper) && color(p.ink)
      && (!p.edit || (time(p.edit.at) && typeof p.edit.text === "string" && typeof p.edit.note === "string"))
      && (p.final ? p.edit && time(p.final.at) && color(p.final.ink) && Number.isInteger(p.final.strength)
          && p.final.contrast >= 7 && typeof p.final.note === "string" : i === c.pages.length - 1))
    && (c.finished === undefined ? !c.pages[2]?.final : time(c.finished) && c.pages[2]?.final?.at === c.finished);
  if (s?.version !== 1 || !time(s.tick) || !time(s.effort) || s.effort >= effortTarget
      || (s.monologueAttempt !== undefined && (!time(s.monologueAttempt) || s.monologueAttempt > s.tick))
      || (s.monologues !== undefined && (!Array.isArray(s.monologues) || s.monologues.length > 12 ||
        s.monologues.some((m, i) => !validMonologue(m, s.tick) || (i > 0 && m.tick >= s.monologues![i - 1].tick))))
      || (s.narrativeAttempt !== undefined && (!time(s.narrativeAttempt) || s.narrativeAttempt > s.tick))
      || (s.narratives !== undefined && (!Array.isArray(s.narratives) || s.narratives.length > 8 ||
        s.narratives.some((n, i) => !validNarrativeChapter(n, s.tick) || (i > 0 && n.tick >= s.narratives![i - 1].tick))))
      || !Array.isArray(s.archive) || s.archive.length > archiveLimit || !valid(s.current)
      || s.archive.some((c,i) => !c.finished || !valid(c) || c.id >= (s.archive[i-1] ?? s.current).id)) {
    throw Error("Invalid workshop save");
  }
  return s;
}
