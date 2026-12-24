import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type OpenAI from "openai";
import {
  activeEntries, extractVoiceChanges, newLab, parseProfile, prepareLabTurn, prepareVoiceTurn, restoreProfile, labInnerState,
  type LabState,
} from "../lib/amara-lab";
import { criterionQuestions } from "../lib/amara-criteria";
import { scoreVoiceEntries } from "../lib/companion-voice";
import { experiment } from "../lib/amara-agency";
import { advanceShelf, parseShelf, projectView, type Shelf } from "../lib/amara-projects";
import { finishDialogue } from "../lib/amara-dialogue";
import { MAX_CHAT_MESSAGE_LENGTH } from "../lib/chat-input";
import { generateCompanionText } from "../lib/companion-model";
import { classifyWithModel, contentSafetyMessage, contentSafetyUnavailableMessage } from "../lib/content-safety";

export class LabError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
export const labFile = () => join(process.env.LOCALAPPDATA || join(homedir(), ".local", "share"), "Amara", "lab-v1.json");
function load(file: string): LabState {
  try {
    const state: LabState = JSON.parse(readFileSync(file, "utf8"));
    if (typeof state.revision !== "string" || !state.versions?.[state.version - 1] ||
        !Array.isArray(state.turns) || !Array.isArray(state.archived)) throw Error("Unreadable lab");
    for (const v of state.versions) v.profile = restoreProfile(v.profile);
    return state;
  } catch (error: any) {
    if (error.code === "ENOENT") return newLab();
    throw new LabError(500, "试聊存档读取失败，原文件已保留。");
  }
}
function persist(file: string, state: LabState | Shelf) {
  const temp = file + "." + randomUUID() + ".tmp";
  try {
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    writeFileSync(temp, JSON.stringify(state), { mode: 0o600, flag: "wx", flush: true });
    renameSync(temp, file);
  } catch {
    try { rmSync(temp, { force: true }); } catch { /* leave the previous save intact */ }
    throw new LabError(500, "本机保存失败，上一版记录仍然有效。请检查磁盘空间和目录权限。");
  }
}

// Only the timer owns writes. The trial, its reset button and future previews
// have read-only access, even while the user is comparing older versions.
export function localProjects(file: string) {
  let current: Shelf | undefined;
  function advance(now: number) {
    let previous: Shelf | undefined;
    try {
      previous = parseShelf(JSON.parse(readFileSync(file, "utf8")));
    } catch (error: any) {
      if (error.code !== "ENOENT") throw new LabError(500, "作品存档读取失败，原文件已保留。");
    }
    const next = advanceShelf(previous, now);
    if (next !== previous) persist(file, next);
    current = next;
  }
  return { advance, read: () => current };
}

type ClientForKey = (apiKey: string) => OpenAI;
async function converse(state: LabState, input: any, client: OpenAI, model: string, signal: AbortSignal,
  projects?: Shelf, onReviewed?: (text: string, cue?: string) => void) {
  // Work on a private snapshot. The current turn and all its effects survive a failed retry.
  const previous = state.turns.at(-1);
  if (input.retry === true && (!previous || previous.session !== state.session)) throw new LabError(400, "当前没有可重答的消息。");
  const user = input.retry === true ? state.turns.pop()!.user : input.message;
  if (typeof user !== "string" || !user.trim() || user.length > MAX_CHAT_MESSAGE_LENGTH) throw new LabError(400, "请输入 1 到 4000 字。");
  const live = state.enabled ? activeEntries(state) : [];
  const resume = input.retry === true && previous?.mode === "resume" ? previous.used[0] : input.pinned;
  const pinned = live.find(entry => entry.id === resume)?.id;
  if (input.retry !== true && input.pinned && !pinned) throw new LabError(400, "这条记录已不可用。");
  const clock = { now: new Date(), projects, seed: input.retry === true ? previous?.seed ?? previous?.id : state.revision };
  const draft = prepareLabTurn(state, user.trim(), pinned, undefined, clock);
  async function review(text: string, stage: "input" | "output") {
    const verdict = await classifyWithModel(client, model, text, "zh", stage);
    if (verdict === "blocked") throw new LabError(422, contentSafetyMessage("zh", stage));
    if (verdict !== "allowed") throw new LabError(503, contentSafetyUnavailableMessage("zh"));
    signal.throwIfAborted();
  }
  await review(draft.turn.user, "input");
  const scores = live.length && !pinned && !draft.turn.listening && draft.turn.mode === "normal" && draft.turn.decision?.cause !== "pause" && draft.turn.dialogue?.style !== "space"
    ? await scoreVoiceEntries(user.trim(), live) : undefined;
  const { messages, turn, used, cueFor } = scores && Object.keys(scores).length
    ? prepareLabTurn(state, user.trim(), pinned, scores, clock) : draft;
  const { text } = await generateCompanionText({ client, model, messages, mode: "stream", signal });
  if (!text.trim()) throw new LabError(502, "没有收到完整回复，请再发一次。");
  turn.reply = finishDialogue(text.trim(), turn, "zh");
  await review(turn.reply, "output");
  turn.cue = cueFor(turn.reply);
  if (turn.mode !== "safety" && turn.mode !== "paused" && turn.mode !== "stop") {
    onReviewed?.(turn.reply, turn.cue);
    try {
      turn.changes = await extractVoiceChanges(client, model, turn, used, live, AbortSignal.any([signal, AbortSignal.timeout(9_000)]));
    } catch {
      // A failed index must not suppress an already reviewed answer or invent a memory.
      turn.skipped = true;
    }
  }
  signal.throwIfAborted();
  state.turns.push(turn);
}

export function createLab(file: string, defaultKey: string, createClient: ClientForKey, model: string,
  readProjects: () => Shelf | undefined = () => undefined) {
  // A single local user per OS account. No page key is retained in the state.
  let current: LabState | undefined;
  let busy = false;
  return async (input: any, signal: AbortSignal, onReviewed?: (text: string, cue?: string) => void) => {
    current ??= load(file);
    const result = () => ({ ...current!, active: activeEntries(current!), criteria: criterionQuestions.zh });
    if (input?.action === "read") return result();
    if (input?.action === "projects") {
      const shelf = readProjects();
      if (!shelf) throw new LabError(503, "暂时读不到作品存档，试聊仍可使用。");
      const days = [1, 3, 7, 30].includes(input.days) ? input.days : 0;
      const start = Date.now();
      let view = shelf;
      // Model a running service, not one recovery after 30 days of downtime.
      for (let i = 1; i <= days; i++) view = advanceShelf(view, start + i * 86400000);
      return { days, ...projectView(view) };
    }
    if (busy || input?.revision !== current.revision) throw new LabError(409, "另一页正在试聊或已修改记录，请刷新后再试。");
    if (input.action === "inner") return labInnerState(current, Date.now());
    // Isolated demonstration. Never splice test text into conversation history.
    if (input.action === "dialogue") {
      const { previous, message, candidate } = input;
      if (![previous,message,candidate].every(v => typeof v === "string" && v.length <= 1000)
          || !message.trim() || !candidate.trim()) throw new LabError(400, "请填入你的话和待检查的回复，每项最多 1000 字。");
      const { turn, cueFor } = prepareVoiceTurn({
        locale: "zh", user: message.trim(), profile: current.versions[current.version-1].profile,
        history: previous.trim() ? [{role:"assistant",content:previous.trim()}] : [],
        memory: current.enabled ? { entries:[], focus:[], invited:[] } : null,
      });
      if (turn.mode === "safety") return { safety:true };
      const reply = finishDialogue(candidate.trim(),turn,"zh");
      return { dialogue:turn.dialogue, reply, cue:cueFor(reply) };
    }
    // Read-only rehearsal. Never call a provider, store a draft or write a turn.
    if (input.action === "inspect") {
      if (typeof input.message !== "string" || !input.message.trim() || input.message.length > MAX_CHAT_MESSAGE_LENGTH)
        throw new LabError(400, "请先输入一句话。");
      const days = [1, 3, 7].includes(input.days) ? input.days : 0;
      const hours = [1, 3, 6, 12].includes(input.hours) ? input.hours : 0;
      const now = new Date(Date.now() + days * 86400000 + hours * 3600000);
      const shelf = readProjects();
      const projects = shelf && (days || hours) ? advanceShelf(shelf, now.getTime()) : shelf;
      const { turn, used } = prepareLabTurn(current, input.message.trim(), input.pinned, undefined,
        { now, seed: current.revision, projects });
      return { mode: turn.mode, decision: turn.decision, topics: used.map(e => e.topic), inner: turn.inner, listening: turn.listening, dialogue: turn.dialogue,
        idea: turn.project ?? (turn.decision && experiment(turn.decision.action)) };
    }
    busy = true;
    try {
      let next = structuredClone(current);
      switch (input.action) {
        case "send": {
          const key = typeof input.key === "string" && input.key.trim() || defaultKey;
          if (!key || !/^[!-~]{1,256}$/.test(key)) throw new LabError(400, "请先填入有效的 DeepSeek API Key。");
          await converse(next, input, createClient(key), model, signal, readProjects(), onReviewed);
          break;
        }
        case "save": {
          const profile = parseProfile(input.profile);
          if (!profile) throw new LabError(400, "人格内容不完整或过长，请检查每一项。");
          if (JSON.stringify(profile) === JSON.stringify(next.versions[next.version - 1].profile)) return result();
          next.versions.push({ profile, parent: next.version, at: new Date().toISOString() });
          next.version = next.versions.length;
          break;
        }
        case "version":
          if (!Number.isInteger(input.version) || input.version < 1 || input.version > next.versions.length) throw new LabError(400, "找不到这个版本。");
          next.version = input.version;
          break;
        case "enable":
          if (typeof input.enabled !== "boolean") throw new LabError(400, "请选择有效模式。");
          next.enabled = input.enabled;
          break;
        case "new":
          if (next.turns.at(-1)?.session === next.session) next.session++;
          break;
        case "archive":
          if (!activeEntries(next).some(e => e.id === input.id)) throw new LabError(400, "记录已失效。");
          next.archived.push(input.id);
          break;
        case "reset":
          if (input.confirm !== true) throw new LabError(400, "请先确认清空。");
          next = newLab();
          break;
        default:
          throw new LabError(400, "未知操作。");
      }
      signal.throwIfAborted();
      next.revision = randomUUID();
      persist(file, next);
      current = next;
      return result();
    } finally {
      busy = false;
    }
  };
}
