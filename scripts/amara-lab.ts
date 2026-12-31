import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type OpenAI from "openai";
import {
  firstProfile, activeEntries, extractVoiceChanges, newLab, parseProfile, prepareLabTurn, prepareVoiceTurn, restoreProfile, labInnerState,
  type LabState,
} from "../lib/amara-lab";
import { due, withMonologue, writeMonologue } from "../lib/amara-monologue";
import { narrativeDue, withNarrativeChapter, writeNarrativeChapter } from "../lib/amara-narrative";
import { firstPersonMemory } from "../lib/memory-display";
import { criterionQuestions } from "../lib/amara-criteria";
import { scoreVoiceEntries } from "../lib/companion-voice";
import { experiment } from "../lib/amara-agency";
import { advanceShelf, parseShelf, projectView, type Shelf } from "../lib/amara-projects";
import { getExpressionBrainConfig, getThinkingModuleConfig } from "../lib/amara-config";
import { isLlmCueEnabled } from "../lib/amara-cue";
import { finishDialogue, planDialogue } from "../lib/amara-dialogue";
import { planThinkingModules, runThinkingModules } from "../lib/amara-thinking";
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

// The clock and explicit monologue writer own this file. Chat, reset and
// previews read it without changing the public portfolio.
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
  let writing = false;
  async function write(client: OpenAI, model: string, signal: AbortSignal, automatic = false) {
    if (writing) throw new LabError(409, "我正在写这段独白。");
    advance(Date.now());
    if (!current || (automatic && !due(current))) return;
    if (current.monologues?.[0]?.tick === current.tick)
      throw new LabError(409, "这一刻已经写过了，等下一个 15 分钟再试。");
    writing = true;
    try {
      const initial = current;
      if (automatic) {
        current = { ...current, monologueAttempt: current.tick };
        persist(file, current);
      }
      const entry = await writeMonologue(initial, {
        client, model, signal,
        voice: [firstProfile.temperament, firstProfile.interests, firstProfile.voice].join("\n"),
        review: async text => await classifyWithModel(client, model, text, "zh", "output") === "allowed",
      });
      advance(Date.now());
      const updated = withMonologue(current, entry);
      persist(file, updated);
      current = updated;
    } finally { writing = false; }
  }
  async function writeNarrative(client: OpenAI, model: string, signal: AbortSignal, automatic = false) {
    if (writing) throw new LabError(409, "我正在整理独白或阶段自述。");
    advance(Date.now());
    if (!current || (automatic && !narrativeDue(current))) return;
    if (current.narratives?.[0]?.tick === current.tick)
      throw new LabError(409, "这一刻已经写过阶段自述了，等下一个 15 分钟再试。");
    writing = true;
    try {
      const initial = current;
      if (automatic) {
        current = { ...current, narrativeAttempt: current.tick };
        persist(file, current);
      }
      const chapter = await writeNarrativeChapter(initial, {
        client, model, signal,
        identity: firstProfile.identity,
        voice: [firstProfile.temperament, firstProfile.interests, firstProfile.voice].join("\n"),
        review: async text => await classifyWithModel(client, model, text, "zh", "output") === "allowed",
      });
      advance(Date.now());
      const updated = withNarrativeChapter(current, chapter);
      persist(file, updated);
      current = updated;
    } finally { writing = false; }
  }
  return { advance, read: () => current, write, writeNarrative };
}

type ClientForKey = (apiKey: string) => OpenAI;
async function converse(state: LabState, input: any, client: OpenAI, flashModel: string, expressionModel: string, signal: AbortSignal,
  projects?: Shelf, onReviewed?: (text: string, cue?: string, sticker?: string) => void) {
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
    const verdict = await classifyWithModel(client, flashModel, text, "zh", stage);
    if (verdict === "blocked") throw new LabError(422, contentSafetyMessage("zh", stage));
    if (verdict !== "allowed") throw new LabError(503, contentSafetyUnavailableMessage("zh"));
    signal.throwIfAborted();
  }
  await review(draft.turn.user, "input");
  const scores = live.length && !pinned && draft.turn.listening !== "holding" && draft.turn.mode === "normal" && draft.turn.decision?.cause !== "pause"
    ? await scoreVoiceEntries(user.trim(), live) : undefined;
  const prepared = scores && Object.keys(scores).length
    ? prepareLabTurn(state, user.trim(), pinned, scores, clock) : draft;
  const { turn, used, generateCue } = prepared;
  const thinkingCfg = getThinkingModuleConfig();
  const exprCfg = getExpressionBrainConfig();
  const thinking = await runThinkingModules({
    client,
    model: thinkingCfg.model,
    maxTokens: thinkingCfg.maxTokens,
    timeoutMs: thinkingCfg.timeoutMs,
    signal,
    ...prepared.thinkingContext,
    ephemeral: false,
  });
  turn.thinking = {
    model: thinking.model,
    expressionModel,
    planReason: thinking.plan.reason,
    totalDurationMs: thinking.totalDurationMs,
    modules: thinking.modules,
  };
  const finalMessages = prepared.buildMessages(thinking);
  const { text } = await generateCompanionText({
    client,
    model: expressionModel,
    thinkingMode: exprCfg.thinkingMode,
    maxTokens: exprCfg.maxTokens,
    messages: finalMessages,
    mode: "stream",
    signal,
  });
  const parsed = prepared.parseSticker(text);
  if (!parsed.text.trim()) throw new LabError(502, "没有收到完整回复，请再发一次。");
  turn.reply = parsed.text.trim();
  if (parsed.sticker) turn.sticker = parsed.sticker;
  const cueAbort = new AbortController();
  const cuePromise = isLlmCueEnabled()
    ? generateCue(turn.reply, {
        client,
        model: flashModel,
        signal: AbortSignal.any([signal, cueAbort.signal]),
      }).catch(() => undefined)
    : Promise.resolve(undefined);
  try {
    await review(turn.reply, "output");
  } catch (err) {
    cueAbort.abort();
    throw err;
  }
  turn.cue = await cuePromise;
  if (turn.mode !== "safety" && turn.mode !== "paused" && turn.mode !== "stop") {
    onReviewed?.(turn.reply, turn.cue, turn.sticker);
    try {
      turn.changes = await extractVoiceChanges(
        client,
        flashModel,
        turn,
        used,
        live,
        AbortSignal.any([signal, AbortSignal.timeout(9_000)]),
        prepared.thinkingContext.history,
      );
    } catch {
      // A failed index must not suppress an already reviewed answer or invent a memory.
      turn.skipped = true;
    }
  }
  signal.throwIfAborted();
  state.turns.push(turn);
}

export function createLab(file: string, defaultKey: string, createClient: ClientForKey, model: string,
  readProjects: () => Shelf | undefined = () => undefined, write?: ReturnType<typeof localProjects>["write"],
  writeNarrative?: ReturnType<typeof localProjects>["writeNarrative"],
  expressionModel: string = getExpressionBrainConfig().model) {
  // A single local user per OS account. No page key is retained in the state.
  let current: LabState | undefined;
  let busy = false;
  return async (input: any, signal: AbortSignal, onReviewed?: (text: string, cue?: string, sticker?: string) => void) => {
    current ??= load(file);
    const result = () => ({ ...current!, active: activeEntries(current!).map(e => ({
      ...e, recollection: firstPersonMemory(e, "zh"),
    })), criteria: criterionQuestions.zh });
    if (input?.action === "read") return result();
    if (input?.action === "projects") {
      const shelf = readProjects();
      if (!shelf) throw new LabError(503, "暂时读不到作品存档，试聊仍可使用。");
      const days = [1, 3, 7, 30].includes(input.days) ? input.days : 0;
      const start = Date.now();
      let view = shelf;
      // Model a running service, not one recovery after 30 days of downtime.
      for (let i = 1; i <= days; i++) view = advanceShelf(view, start + i * 86400000);
      return { days, ...projectView(view), monologues: shelf.monologues ?? [], narratives: shelf.narratives ?? [] };
    }
    if (busy || input?.revision !== current.revision) throw new LabError(409, "另一页正在试聊或已修改记录，请刷新后再试。");
    if (input.action === "inner") return labInnerState(current, Date.now());
    // Isolated demonstration. Never splice test text into conversation history.
    if (input.action === "dialogue") {
      const { previous, message, candidate } = input;
      if (![previous,message,candidate].every(v => typeof v === "string" && v.length <= 1000)
          || !message.trim() || !candidate.trim()) throw new LabError(400, "请填入你的话和待检查的回复，每项最多 1000 字。");
      const priorHistory = previous.trim() ? [{role:"assistant" as const,content:previous.trim()}] : [];
      const activeProfile = current.versions[current.version-1].profile;
      const { turn, used, cueFor } = prepareVoiceTurn({
        locale: "zh", user: message.trim(), profile: activeProfile,
        history: priorHistory,
        memory: current.enabled ? { entries:[], focus:[], invited:[] } : null,
      });
      if (turn.mode === "safety") return { safety:true };
      turn.dialogue = planDialogue(turn, priorHistory, activeProfile, used);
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
      const prepared = prepareLabTurn(current, input.message.trim(), input.pinned, undefined,
        { now, seed: current.revision, projects });
      const { turn, used, thinkingContext } = prepared;
      const thinkingPlan = planThinkingModules({
        ...thinkingContext, ephemeral: false, candidateMemoryCount: used.length,
      });
      const narrativeIdea = turn.narrative?.public?.chapter?.era
        ?? turn.narrative?.public?.arc.recentShift
        ?? (turn.narrative?.private?.revisions[0] && `想法演变：${turn.narrative.private.revisions[0].topic}`)
        ?? (turn.narrative && "按清醒的 AI 自我认知与现有脉络回答");
      return { mode: turn.mode, decision: turn.decision, topics: used.map(e => e.topic), inner: turn.inner, listening: turn.listening, dialogue: turn.dialogue,
        narrative: turn.narrative, thinkingPlan, clock: thinkingContext.clock, recent: turn.recent,
        idea: turn.monologue?.reply ?? turn.project ?? narrativeIdea ?? (turn.decision && experiment(turn.decision.action)) };
    }
    busy = true;
    try {
      let next = structuredClone(current);
      switch (input.action) {
        case "monologue": {
          const key = typeof input.key === "string" && input.key.trim() || defaultKey;
          if (!key || !/^[!-~]{1,256}$/.test(key)) throw new LabError(400, "请先填入有效的 DeepSeek API Key。");
          if (!write) throw new LabError(503, "未连接本机作品存档。");
          await write(createClient(key), model, signal);
          return result();
        }
        case "narrative": {
          const key = typeof input.key === "string" && input.key.trim() || defaultKey;
          if (!key || !/^[!-~]{1,256}$/.test(key)) throw new LabError(400, "请先填入有效的 DeepSeek API Key。");
          if (!writeNarrative) throw new LabError(503, "未连接本机作品存档。");
          await writeNarrative(createClient(key), model, signal);
          return result();
        }
        case "send": {
          const key = typeof input.key === "string" && input.key.trim() || defaultKey;
          if (!key || !/^[!-~]{1,256}$/.test(key)) throw new LabError(400, "请先填入有效的 DeepSeek API Key。");
          await converse(next, input, createClient(key), model, expressionModel, signal, readProjects(), onReviewed);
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
