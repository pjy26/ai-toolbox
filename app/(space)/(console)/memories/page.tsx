"use client";

import { useMemo, useState } from "react";
import { useSWRConfig } from "swr";
import { useConsoleKey, useConsoleQuery, useInvalidateMemoryViews } from "@/components/console-query";
import { useCompanionSpace } from "@/components/companion-space";
import { useMembership } from "@/components/membership-provider";
import { Check, Coffee, Compass, Flame, HeartHandshake, MessageSquare, Pin, Plus, Search, Sparkles, Trash2, UserRound, X } from "lucide-react";
import { apiRequest, ConfirmDialog, ErrorState, formatDate, Memory, PageLoader } from "@/components/amara-ui";
import type { VoiceMemoryItem } from "@/lib/companion-voice";
import { useLocale } from "@/components/locale-provider";
import { consoleCopy } from "@/lib/console-copy";
import type { Monologue } from "@/lib/amara-monologue";
import type { NarrativeChapter, PublicArc } from "@/lib/amara-narrative";
import { firstPersonMemory, firstPersonNote } from "@/lib/memory-display";
import {
  groupMemoriesByCategory,
  MEMORY_CATEGORIES,
  type MemoryCategoryId,
} from "@/lib/memory-categories";

const categoryIcons: Record<MemoryCategoryId, typeof HeartHandshake> = {
  care: HeartHandshake,
  lifestyle: Coffee,
  interests: Compass,
  ongoing: Flame,
  background: UserRound,
};

export default function MemoriesPage() {
  const { mutate } = useSWRConfig();
  const invalidateMemoryViews = useInvalidateMemoryViews();
  const activeCompanionId = useCompanionSpace().profiles?.activeCompanionId || null;
  const { tier } = useMembership();
  const isPremium = tier === "premium";
  const homeKey = useConsoleKey("/api/app/home");
  const { locale } = useLocale();
  const copy = consoleCopy[locale].memories;
  const { data, loading, errorMessage: error, mutate: load } = useConsoleQuery<{
    memories: Memory[];
    voiceMemories?: VoiceMemoryItem[];
    monologues?: Monologue[];
    narratives?: NarrativeChapter[];
    publicArc?: PublicArc | null;
    memoryEnabled?: boolean;
  }>("/api/memories");
  const memories = data?.memories || [];
  const voiceMemories = data?.voiceMemories || [];

  const [activeCategory, setActiveCategory] = useState<MemoryCategoryId | "all">("all");
  const [voiceKindFilter, setVoiceKindFilter] = useState<"all" | VoiceMemoryItem["kind"]>("all");
  const [voiceQuery, setVoiceQuery] = useState("");
  const [selectedVoice, setSelectedVoice] = useState<Set<string>>(new Set());
  const [bulkDeletingVoice, setBulkDeletingVoice] = useState(false);
  const [excludeVoiceTurn, setExcludeVoiceTurn] = useState(false);
  const [editingVoice, setEditingVoice] = useState<VoiceMemoryItem | null>(null);
  const [voiceDraft, setVoiceDraft] = useState("");
  const [voiceEditExcludeTurn, setVoiceEditExcludeTurn] = useState(false);
  const [voiceSaving, setVoiceSaving] = useState(false);
  const [pinningVoiceId, setPinningVoiceId] = useState<string | null>(null);
  const [actionError, setActionError] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [deleting, setDeleting] = useState<Memory | null>(null);
  const [deletingVoice, setDeletingVoice] = useState<VoiceMemoryItem | null>(null);
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);

  const filteredVoiceMemories = useMemo(() => {
    const q = voiceQuery.trim().toLowerCase();
    return voiceMemories.filter((item) => {
      if (voiceKindFilter !== "all" && item.kind !== voiceKindFilter) return false;
      if (!q) return true;
      const rendered = firstPersonMemory(item, locale).toLowerCase();
      return (
        item.topic.toLowerCase().includes(q) ||
        item.quote.toLowerCase().includes(q) ||
        rendered.includes(q)
      );
    });
  }, [voiceMemories, voiceKindFilter, voiceQuery, locale]);
  const sharedVoiceMemories = useMemo(
    () => filteredVoiceMemories.filter((item) => item.kind === "shared"),
    [filteredVoiceMemories],
  );
  const amaraVoiceMemories = useMemo(
    () => filteredVoiceMemories.filter((item) => item.kind !== "shared"),
    [filteredVoiceMemories],
  );
  const revisedVoiceMemories = useMemo(
    () => voiceMemories.filter((item) => item.kind === "view" && item.reason),
    [voiceMemories],
  );
  const visibleVoiceIds = useMemo(
    () => filteredVoiceMemories.map((item) => item.id),
    [filteredVoiceMemories],
  );
  const allVisibleVoiceSelected =
    visibleVoiceIds.length > 0 && visibleVoiceIds.every((id) => selectedVoice.has(id));

  // Quick-add state
  const [addOpen, setAddOpen] = useState(false);
  const [addCategory, setAddCategory] = useState<MemoryCategoryId>("care");
  const [addDraft, setAddDraft] = useState("");
  const [addBusy, setAddBusy] = useState(false);

  // Edit & evidence state
  const [editing, setEditing] = useState<Memory | null>(null);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [pinningId, setPinningId] = useState<string | null>(null);
  const [evidence, setEvidence] = useState<{ id: string; text: string; history: Array<{ revision: number; summary: string }> } | null>(null);

  async function togglePin(memory: Memory) {
    if (!isPremium || pinningId || memory.record_type === "profile") return;
    const nextPinned = !memory.is_pinned;
    setPinningId(memory.id);
    setActionError("");
    try {
      await apiRequest(`/api/memories/${encodeURIComponent(memory.id)}/pin`, {
        method: "POST",
        body: JSON.stringify({ pinned: nextPinned }),
      });
      void load(
        (current) =>
          current && {
            ...current,
            memories: current.memories.map((item) =>
              item.id === memory.id
                ? { ...item, is_pinned: nextPinned, pinned_at: nextPinned ? new Date().toISOString() : null }
                : item,
            ),
          },
        { revalidate: false },
      );
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : copy.failed);
    } finally {
      setPinningId(null);
    }
  }

  const grouped = useMemo(() => groupMemoriesByCategory(memories), [memories]);
  const visibleGroups = useMemo(() => {
    if (activeCategory === "all") {
      const nonEmpty = grouped.filter((group) => group.items.length > 0);
      return nonEmpty.length > 0 ? nonEmpty : grouped;
    }
    return grouped.filter((group) => group.id === activeCategory);
  }, [grouped, activeCategory]);

  const visibleMemoryIds = useMemo(
    () => visibleGroups.flatMap((group) => group.items.map((item) => item.id)),
    [visibleGroups],
  );
  const allVisibleSelected =
    visibleMemoryIds.length > 0 && visibleMemoryIds.every((id) => selected.has(id));

  function openAddFor(category: MemoryCategoryId) {
    setAddCategory(category);
    setAddDraft("");
    setActionError("");
    setAddOpen(true);
  }

  async function saveNewPreference() {
    const clean = addDraft.trim();
    if (!clean || addBusy) return;
    setAddBusy(true);
    setActionError("");
    try {
      const created = await apiRequest<{ memory: Memory }>("/api/memories", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: clean,
          category: addCategory,
          companion_id: activeCompanionId,
          locale,
        }),
      });
      setAddDraft("");
      setAddOpen(false);
      void load(
        (current) => ({ ...current, memories: [created.memory, ...(current?.memories || [])] }),
        { revalidate: true },
      );
      await mutate(homeKey);
    } catch (cause) {
      setActionError(cause instanceof Error && cause.message ? cause.message : copy.addError);
    } finally {
      setAddBusy(false);
    }
  }

  async function showSource(memory: Memory) {
    try {
      const { source, history } = await apiRequest<{ history: Array<{ revision: number; summary: string }>; source: null | { text: string; at: string } }>("/api/memories/" + encodeURIComponent(memory.id));
      setEvidence({
        id: memory.id,
        history: history || [],
        text: source
          ? formatDate(source.at, true, locale) + " · " + source.text
          : (locale === "zh" ? "没有可核实的原文" : "No verified source available"),
      });
    } catch {
      setActionError(copy.failed);
    }
  }

  async function saveCorrection() {
    if (!editing || !draft.trim() || saving) return;
    const target = editing;
    const correctedText = draft.trim();
    setSaving(true);
    setActionError("");
    setEditing(null);
    setEvidence(null);
    setSelected(new Set());
    void load((current) => current && {
      ...current,
      memories: current.memories.map((memory) => memory.id === target.id
        ? { ...memory, summary: correctedText, provenance: "user_edit" }
        : memory),
    }, { revalidate: false });
    try {
      await apiRequest("/api/memories/" + encodeURIComponent(target.id), {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: correctedText, revision: target.revision, updated_at: target.updated_at }),
      });
      await mutate(homeKey, undefined, { revalidate: false });
      await load();
    } catch {
      setActionError(locale === "zh" ? "未能保存。请重新打开这条记忆，核对最新内容后再试。" : "Could not save. Reopen the memory and check its latest wording.");
      await load();
    } finally {
      setSaving(false);
    }
  }

  function toggle(id: string) {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  function toggleSelectAllVisible() {
    setSelected((current) => {
      const next = new Set(current);
      if (allVisibleSelected) {
        for (const id of visibleMemoryIds) next.delete(id);
      } else {
        for (const id of visibleMemoryIds) next.add(id);
      }
      return next;
    });
  }

  async function removeMemories(ids: string[]) {
    if (!ids.length || deleteBusy) return;
    setDeleteBusy(true);
    setActionError("");
    const requested = new Set(ids);
    const keepRequested = (memory: Memory) => !requested.has(memory.id);
    setSelected(new Set());
    setDeleting(null);
    setBulkDeleting(false);
    void load((current) => current && { ...current, memories: current.memories.filter(keepRequested) }, { revalidate: false });
    void mutate(homeKey, (current?: { recentMemories: Memory[] }) => current && { ...current, recentMemories: current.recentMemories.filter(keepRequested) }, { revalidate: false });
    const removed = new Set<string>();
    for (const id of ids) {
      try {
        const memory = memories.find((item) => item.id === id);
        await apiRequest(`/api/memories/${encodeURIComponent(id)}`, {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ revision: memory?.revision, expectedValue: memory?.expectedValue }),
        });
        removed.add(id);
      } catch { /* Failed items are restored by revalidation below. */ }
    }
    await Promise.all([load(), mutate(homeKey)]);
    if (removed.size !== ids.length) setActionError(copy.failed);
    setDeleteBusy(false);
  }

  function toggleVoiceSelect(id: string) {
    setSelectedVoice((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleSelectAllVisibleVoice() {
    setSelectedVoice((current) => {
      const next = new Set(current);
      if (allVisibleVoiceSelected) {
        for (const id of visibleVoiceIds) next.delete(id);
      } else {
        for (const id of visibleVoiceIds) next.add(id);
      }
      return next;
    });
  }

  async function removeVoiceMemories(ids: string[], shouldExcludeTurn = false) {
    if (!ids.length || deleteBusy) return;
    setDeleteBusy(true);
    setActionError("");
    const requested = new Set(ids);
    setDeletingVoice(null);
    setBulkDeletingVoice(false);
    setSelectedVoice(new Set());
    void load(
      (current) =>
        current && {
          ...current,
          voiceMemories: (current.voiceMemories || []).filter((entry) => !requested.has(entry.id)),
        },
      { revalidate: false },
    );
    let failedCount = 0;
    const excludedTurns = new Set<string>();
    const sources = new Map(voiceMemories.map(item => [item.id, item.sourceTurnId]));
    for (const id of ids) {
      const source = sources.get(id);
      if (source && excludedTurns.has(source)) continue;
      try {
        const params = new URLSearchParams();
        if (activeCompanionId) params.set("companion_id", activeCompanionId);
        if (shouldExcludeTurn) params.set("exclude_turn", "1");
        const qs = params.toString() ? `?${params.toString()}` : "";
        await apiRequest(`/api/memories/voice/${encodeURIComponent(id)}${qs}`, {
          method: "DELETE",
        });
        if (shouldExcludeTurn && source) excludedTurns.add(source);
      } catch {
        failedCount += 1;
      }
    }
    setExcludeVoiceTurn(false);
    await Promise.all([load(), invalidateMemoryViews(false)]);
    if (failedCount > 0) setActionError(copy.failed);
    setDeleteBusy(false);
  }

  async function saveVoiceCorrection() {
    if (!editingVoice || !voiceDraft.trim() || voiceSaving) return;
    const target = editingVoice;
    const clean = voiceDraft.trim();
    const shouldExclude = voiceEditExcludeTurn;
    setVoiceSaving(true);
    setActionError("");
    try {
      const res = await apiRequest<{ memory: Memory }>(
        `/api/memories/voice/${encodeURIComponent(target.id)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            text: clean,
            companion_id: activeCompanionId,
            locale,
            exclude_turn: shouldExclude,
          }),
        },
      );
      setEditingVoice(null);
      setVoiceDraft("");
      setVoiceEditExcludeTurn(false);
      void load(
        (current) =>
          current && {
            ...current,
            voiceMemories: (current.voiceMemories || []).filter((entry) => entry.id !== target.id),
            memories: [res.memory, ...current.memories],
          },
        { revalidate: true },
      );
      await invalidateMemoryViews(false);
    } catch (cause) {
      setActionError(cause instanceof Error && cause.message ? cause.message : copy.failed);
    } finally {
      setVoiceSaving(false);
    }
  }

  async function pinVoiceMemory(item: VoiceMemoryItem) {
    if (!isPremium || pinningVoiceId || item.kind !== "shared") return;
    setPinningVoiceId(item.id);
    setActionError("");
    try {
      const res = await apiRequest<{ memory: Memory }>(
        `/api/memories/voice/${encodeURIComponent(item.id)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            pinOnly: true,
            companion_id: activeCompanionId,
            locale,
          }),
        },
      );
      void load(
        (current) =>
          current && {
            ...current,
            voiceMemories: (current.voiceMemories || []).filter((entry) => entry.id !== item.id),
            memories: [res.memory, ...current.memories],
          },
        { revalidate: true },
      );
      await invalidateMemoryViews(false);
    } catch (cause) {
      setActionError(cause instanceof Error && cause.message ? cause.message : copy.failed);
    } finally {
      setPinningVoiceId(null);
    }
  }

  const activeAddMeta = MEMORY_CATEGORIES.find((item) => item.id === addCategory) || MEMORY_CATEGORIES[0];

  return (
    <>
      <header className="flex flex-col gap-5 border-b border-[#ded7cc] pb-7 sm:flex-row sm:items-end sm:justify-between">
        <div className="max-w-2xl">
          <h1 className="font-serif text-4xl tracking-[-0.03em] sm:text-5xl">{copy.title}</h1>
          <p className="mt-3 text-sm leading-7 text-[#6e685f]">{copy.body}</p>
        </div>
        <button
          type="button"
          onClick={() => openAddFor(activeCategory === "all" ? "care" : activeCategory)}
          className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-[10px] bg-[#9e4837] px-5 text-sm font-semibold text-white transition-colors hover:bg-[#833a2c]"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          {copy.addButton}
        </button>
      </header>

      {actionError && (
        <div className="mt-6 border-l-2 border-[#b75c47] bg-[#f6eae4] px-4 py-3 text-sm text-[#813d30]" role="alert">
          {actionError}
        </div>
      )}

      {addOpen && (
        <section className="mt-6 border border-[#d8c7b8] bg-[#fffaf2] p-5 sm:p-6" aria-label={copy.addTitle}>
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="font-serif text-2xl text-[#282621]">{copy.addTitle}</h2>
              <p className="mt-1 text-xs leading-6 text-[#6e685f]">{copy.addHint}</p>
            </div>
            <button
              type="button"
              onClick={() => setAddOpen(false)}
              aria-label={copy.addCancel}
              className="flex h-9 w-9 items-center justify-center rounded-full text-[#756f66] hover:bg-[#efe6da] hover:text-[#282621]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <form
            className="mt-4 space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              void saveNewPreference();
            }}
          >
            <div>
              <span className="block text-xs font-semibold uppercase tracking-[0.14em] text-[#817a70]">
                {copy.addCategoryLabel}
              </span>
              <div className="mt-2 flex flex-wrap gap-2">
                {MEMORY_CATEGORIES.map((category) => {
                  const chosen = addCategory === category.id;
                  return (
                    <button
                      key={category.id}
                      type="button"
                      onClick={() => setAddCategory(category.id)}
                      className={`min-h-9 rounded-full border px-3.5 text-xs font-medium transition-colors ${
                        chosen
                          ? "border-[#9e4837] bg-[#9e4837] text-white"
                          : "border-[#d8cfc2] bg-[#fffdf8] text-[#5e584f] hover:border-[#b9917f]"
                      }`}
                    >
                      {category[locale].shortTitle}
                    </button>
                  );
                })}
              </div>
            </div>
            <textarea
              value={addDraft}
              onChange={(event) => setAddDraft(event.target.value)}
              rows={3}
              maxLength={500}
              required
              placeholder={activeAddMeta[locale].placeholder}
              className="block w-full border border-[#cfc5b7] bg-[#fffdf8] p-3 text-sm leading-6 text-[#282621] outline-none focus:border-[#a34f3d]"
            />
            <div className="flex flex-wrap items-center justify-end gap-3">
              <button
                type="button"
                disabled={addBusy}
                onClick={() => setAddOpen(false)}
                className="min-h-10 px-4 text-sm text-[#6e685f] hover:text-[#282621]"
              >
                {copy.addCancel}
              </button>
              <button
                type="submit"
                disabled={addBusy || addDraft.trim().length < 2}
                className="inline-flex min-h-10 items-center gap-2 rounded-[10px] bg-[#9e4837] px-5 text-sm font-semibold text-white hover:bg-[#833a2c] disabled:opacity-45"
              >
                {addBusy ? copy.addSaving : copy.addSubmit}
              </button>
            </div>
          </form>
        </section>
      )}

      {loading ? (
        <PageLoader />
      ) : error ? (
        <ErrorState message={error} onRetry={() => void load()} />
      ) : (
        <div className="mt-6 space-y-10">
          <section aria-labelledby="narrative-title" className="border-y border-[#d8c7b8] bg-[#fbf7ef] px-5 py-6 sm:px-7">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 id="narrative-title" className="font-serif text-2xl text-[#382f29]">
                {copy.narrativeTitle}
              </h2>
              <span className="text-xs text-[#756557]">{copy.narrativePublicBadge}</span>
            </div>
            <p className="mt-3 max-w-2xl text-sm leading-7 text-[#574f45]">{copy.narrativeIdentity}</p>

            {data?.publicArc && (
              <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-[#e8dfd4] pt-3 text-xs leading-6 text-[#6e574d]">
                <span className="tabular-nums">
                  {locale === "zh"
                    ? `已完成 ${data.publicArc.completedSets} 组公开练习 · 正在写《${data.publicArc.currentTitle}》`
                    : `${data.publicArc.completedSets} public sets finished · working on “${data.publicArc.currentTitle}”`}
                </span>
                {data.publicArc.recentShift && (
                  <span className="text-[#574f45]">{data.publicArc.recentShift}</span>
                )}
              </div>
            )}

            {data?.narratives?.length ? data.narratives.map((chapter, i) => (
              <details key={chapter.tick} open={i === 0} className="mt-3 border-t border-[#e8dfd4] pt-3">
                <summary className="cursor-pointer text-sm font-medium text-[#8a3c2d]">
                  {chapter.era} · {formatDate(chapter.at, true, locale)}
                </summary>
                <dl className="mt-3 max-w-2xl space-y-3 break-words text-sm leading-7 text-[#37332d]">
                  <div>
                    <dt className="text-xs text-[#756557]">{copy.narrativeThreadLabel}</dt>
                    <dd className="mt-0.5">{chapter.thread}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-[#756557]">{copy.narrativeShiftLabel}</dt>
                    <dd className="mt-0.5 border-l-2 border-[#bf9076] pl-3.5">{chapter.shift}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-[#756557]">{copy.narrativeQuestionLabel}</dt>
                    <dd className="mt-0.5 font-serif text-base text-[#382f29]">{chapter.openQuestion}</dd>
                  </div>
                </dl>
              </details>
            )) : (
              <p className="mt-3 border-t border-[#e8dfd4] pt-3 text-sm text-[#6e574d]">
                {copy.narrativeEmpty}
              </p>
            )}

            {revisedVoiceMemories.length > 0 && (
              <div className="mt-5 border-t border-[#e8dfd4] pt-4">
                <h3 className="font-serif text-lg text-[#382f29]">{copy.narrativePrivateHeading}</h3>
                <p className="mt-1 text-xs leading-5 text-[#756557]">{copy.narrativePrivateSub}</p>
                <ul className="mt-3 space-y-3">
                  {revisedVoiceMemories.slice(0, 4).map((item) => {
                    const earliest = item.trail?.length ? item.trail[item.trail.length - 1]?.quote : item.previous;
                    return (
                      <li key={item.id} className="border-l-2 border-[#d4aa98] pl-3.5 text-sm leading-6 text-[#37332d]">
                        <div className="flex flex-wrap items-baseline gap-2">
                          <span className="font-semibold text-[#282621]">{item.topic}</span>
                          {item.trail && item.trail.length > 1 && (
                            <span className="text-xs tabular-nums text-[#8a3c2d]">
                              {locale === "zh" ? `${item.trail.length + 1} 次演变` : `${item.trail.length + 1} versions`}
                            </span>
                          )}
                        </div>
                        {earliest && (
                          <p className="mt-1 text-xs text-[#6e685f]">
                            {copy.narrativeStepEarlier}：“{earliest}”
                          </p>
                        )}
                        <p className="mt-0.5 text-sm text-[#37332d]">
                          {copy.narrativeStepNow}：“{item.quote}”
                        </p>
                        {item.reason && (
                          <p className="mt-0.5 text-xs text-[#756557]">
                            {item.by === "user" ? copy.voiceEvidenceUser : copy.voiceEvidenceAmara}：“{item.reason}”
                          </p>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
          </section>
          <section aria-labelledby="monologue-title" className="border-y border-[#d8c7b8] bg-[#fbf7ef] px-5 py-6 sm:px-7">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 id="monologue-title" className="font-serif text-2xl text-[#382f29]">
                {locale === "zh" ? "我的独白" : "Notes to myself"}
              </h2>
              <span className="text-xs text-[#756557]">
                {locale === "zh" ? "公开创作 · 不使用私人对话" : "Public writing · No private chats"}
              </span>
            </div>
            {data?.monologues?.length ? data.monologues.map((item, i) => (
              <details key={item.tick} open={i === 0} className="mt-3 border-t border-[#e8dfd4] pt-3">
                <summary className="cursor-pointer text-sm text-[#8a3c2d]">
                  {item.title} · {formatDate(item.at, true, locale)}
                </summary>
                <div className="mt-4 max-w-2xl break-words leading-8 text-[#37332d]">
                  <p className="font-serif text-lg">{item.question}</p>
                  <p className="mt-3 border-l-2 border-[#bf9076] pl-4">{item.reply}</p>
                </div>
              </details>
            )) : (
              <p className="mt-3 text-sm text-[#6e574d]">
                {locale === "zh" ? "我还没有写下第一段独白。" : "I haven’t written my first entry yet."}
              </p>
            )}
          </section>
          {data?.memoryEnabled === false && (
            <p role="status" className="border-l-2 border-[#b75c47] bg-[#f6eae4] px-4 py-3 text-sm leading-6 text-[#813d30]">
              {locale === "zh" ? "长期记忆已暂停。你仍能看到旧记录，我聊天时只看近期对话。" :
                "Long-term memory is paused. You can still read these entries, but I only use recent chat messages."}
            </p>
          )}
          {voiceMemories.length > 0 && (
            <div className="space-y-6">
              <div className="space-y-4 border border-[#dfd6ca] bg-[#fffdf8] p-4 sm:p-5">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="relative flex-1">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8d8479]" aria-hidden="true" />
                    <input
                      type="search"
                      value={voiceQuery}
                      onChange={(event) => setVoiceQuery(event.target.value)}
                      placeholder={copy.voiceSearchPlaceholder}
                      aria-label={copy.voiceSearchPlaceholder}
                      className="min-h-10 w-full border border-[#cfc5b7] bg-white pl-9 pr-3 text-sm text-[#282621] outline-none focus:border-[#a34f3d]"
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {(["all", "shared", "view", "interest", "plan"] as const).map((kindKey) => {
                      const active = voiceKindFilter === kindKey;
                      const label = kindKey === "all" ? copy.voiceFilterAll : copy.voiceKindLabels[kindKey];
                      const count =
                        kindKey === "all"
                          ? voiceMemories.length
                          : voiceMemories.filter((v) => v.kind === kindKey).length;
                      return (
                        <button
                          key={kindKey}
                          type="button"
                          onClick={() => setVoiceKindFilter(kindKey)}
                          className={`inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-colors ${
                            active
                              ? "border-[#9e4837] bg-[#9e4837] text-white"
                              : "border-[#d8cfc2] bg-[#fffdf8] text-[#5c564e] hover:border-[#b9917f]"
                          }`}
                        >
                          <span>{label}</span>
                          <span className="opacity-75">{count}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
                {filteredVoiceMemories.length > 0 && (
                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#ebe3d8] pt-3">
                    <label className="flex min-h-9 cursor-pointer items-center gap-2.5 text-xs text-[#625d55]">
                      <input
                        type="checkbox"
                        checked={allVisibleVoiceSelected}
                        onChange={toggleSelectAllVisibleVoice}
                        className="h-4 w-4 accent-[#9e4837]"
                      />
                      {copy.select} · {visibleVoiceIds.length} {copy.count}
                    </label>
                    <button
                      type="button"
                      disabled={!selectedVoice.size}
                      onClick={() => {
                        setExcludeVoiceTurn(false);
                        setBulkDeletingVoice(true);
                      }}
                      className="inline-flex min-h-9 items-center gap-1.5 rounded-[10px] border border-[#d8cfc2] px-3.5 text-xs font-medium text-[#9e4837] hover:bg-[#f6eae4] disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      {copy.deleteSelected}
                      {selectedVoice.size > 0 && ` (${selectedVoice.size})`}
                    </button>
                  </div>
                )}
              </div>

              {filteredVoiceMemories.length === 0 ? (
                <p className="border border-[#dfd6ca] bg-[#fffdf8] px-5 py-6 text-sm text-[#6e685f]">
                  {copy.voiceNoMatch}
                </p>
              ) : (
                [
                  {
                    key: "shared",
                    title: copy.voiceSharedTitle,
                    subtitle: copy.voiceSharedSubtitle,
                    items: sharedVoiceMemories,
                    icon: HeartHandshake,
                  },
                  {
                    key: "amara",
                    title: copy.voiceAmaraTitle,
                    subtitle: copy.voiceAmaraSubtitle,
                    items: amaraVoiceMemories,
                    icon: MessageSquare,
                  },
                ]
                  .filter((section) => section.items.length > 0)
                  .map((section) => {
                    const SectionIcon = section.icon;
                    return (
                      <section
                        key={section.key}
                        className="border border-[#d8c7b8] bg-[#fffdf8]"
                        aria-labelledby={`voice-${section.key}`}
                      >
                        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#e8dfd4] bg-[#f6f0e8] px-5 py-4 sm:px-6">
                          <div className="max-w-2xl">
                            <div className="flex flex-wrap items-center gap-2.5">
                              <SectionIcon className="h-4 w-4 text-[#a34f3d]" strokeWidth={1.6} aria-hidden="true" />
                              <h2 id={`voice-${section.key}`} className="font-serif text-2xl text-[#282621]">
                                {section.title}
                              </h2>
                              <span className="text-xs text-[#817a70]">({section.items.length})</span>
                              <span className="rounded-full border border-[#d4aa98] bg-[#faece5] px-2.5 py-0.5 text-[11px] font-medium text-[#8a3c2d]">
                                {copy.voiceActiveBadge}
                              </span>
                            </div>
                            <p className="mt-1.5 text-xs leading-6 text-[#6e685f]">{section.subtitle}</p>
                          </div>
                        </div>
                        <ul className="divide-y divide-[#ebe3d8]">
                          {section.items.map((item) => {
                            const isChecked = selectedVoice.has(item.id);
                            return (
                              <li
                                key={item.id}
                                className={`px-5 py-5 transition-colors sm:px-6 ${isChecked ? "bg-[#f3ebe2]" : ""}`}
                              >
                                <div className="flex items-start justify-between gap-4">
                                  <button
                                    type="button"
                                    onClick={() => toggleVoiceSelect(item.id)}
                                    aria-label={`${copy.select}: ${item.topic}`}
                                    className={`mt-1 flex h-5 w-5 shrink-0 items-center justify-center border ${
                                      isChecked
                                        ? "border-[#9e4837] bg-[#9e4837] text-white"
                                        : "border-[#cfc5b7] bg-[#fffdf8]"
                                    }`}
                                  >
                                    {isChecked && <Check className="h-3.5 w-3.5" />}
                                  </button>
                                  <div className="min-w-0 flex-1">
                                    <div className="flex flex-wrap items-center gap-2">
                                      <span className="rounded-full border border-[#d8cfc2] bg-[#f8f2ea] px-2.5 py-0.5 text-[11px] font-medium text-[#6e574d]">
                                        {copy.voiceKindLabels[item.kind]}
                                      </span>
                                      <span className="text-sm font-semibold text-[#282621]">{item.topic}</span>
                                    </div>
                                    <p className="mt-2 break-words text-base leading-7 text-[#37332d]">{firstPersonMemory(item, locale)}</p>
                                    {item.kind === "view" && item.reason && (
                                      <details className="mt-2 break-words text-sm leading-6 text-[#6e574d]">
                                        <summary className="cursor-pointer">{copy.voiceChange}</summary>
                                        <dl className="mt-2 space-y-2 border-l-2 border-[#ebe3d8] pl-3">
                                          {item.trail && item.trail.length > 1 ? (
                                            <div>
                                              <dt className="text-xs">{copy.narrativeTrailHeading}</dt>
                                              <dd>
                                                <ol className="mt-1 space-y-1.5 text-xs leading-5 text-[#574f45]">
                                                  {[...item.trail].reverse().map((step, idx) => (
                                                    <li key={`${item.id}-step-${idx}`}>
                                                      <span>“{step.quote}”</span>
                                                      {step.at && <span className="ml-1.5 text-[#817a70]">({formatDate(step.at, false, locale)})</span>}
                                                      {step.reason && (
                                                        <span className="block text-[#756557]">
                                                          {step.by === "user" ? copy.voiceEvidenceUser : copy.voiceEvidenceAmara}：“{step.reason}”
                                                        </span>
                                                      )}
                                                    </li>
                                                  ))}
                                                </ol>
                                              </dd>
                                            </div>
                                          ) : item.previous ? (
                                            <div><dt className="text-xs">{copy.voicePrevious}</dt><dd>“{item.previous}”</dd></div>
                                          ) : null}
                                          <div>
                                            <dt className="text-xs">{item.by === "user" ? copy.voiceEvidenceUser : copy.voiceEvidenceAmara}</dt>
                                            <dd>“{item.reason}”</dd>
                                          </div>
                                          {(item.principle || item.criterion) && (
                                            <div>
                                              <dt className="text-xs">{copy.voicePrinciple}</dt>
                                              <dd>{item.principle || (item.criterion && copy.voiceCriteria[item.criterion])}</dd>
                                            </div>
                                          )}
                                        </dl>
                                      </details>
                                    )}
                                    <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs leading-5 text-[#817a70]">
                                      <details className="max-w-full break-words">
                                        <summary className="cursor-pointer">{item.speaker === "user" ? copy.voiceSpeakerUser : copy.voiceSpeakerAmara}</summary>
                                        <p className="mt-1 text-sm text-[#574f45]">“{item.quote}”</p>
                                      </details>
                                      {data?.memoryEnabled && <span>{item.webRecall
                                        ? (locale === "zh" ? "网页聊天可用" : "Available in web chat")
                                        : (locale === "zh" ? "仅原会话可用" : "Original conversation only")}</span>}
                                      <span>{copy.updated} {formatDate(item.at, false, locale)}</span>
                                      {isPremium && item.kind === "shared" && item.speaker === "user" && (
                                        <button
                                          type="button"
                                          disabled={pinningVoiceId === item.id}
                                          onClick={() => void pinVoiceMemory(item)}
                                          className="inline-flex items-center gap-1 text-[#8a4736] underline underline-offset-2 disabled:opacity-50"
                                        >
                                          <Pin className="h-3 w-3" aria-hidden="true" />
                                          {copy.voicePinLabel}
                                        </button>
                                      )}
                                      {item.kind === "shared" && (
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setEditingVoice(item);
                                            setVoiceDraft(item.quote);
                                            setVoiceEditExcludeTurn(false);
                                          }}
                                          className="text-[#6e574d] underline underline-offset-2"
                                        >
                                          {copy.voiceEditLabel}
                                        </button>
                                      )}
                                    </div>
                                    {editingVoice?.id === item.id && (
                                      <form
                                        className="mt-3 space-y-2.5 border-l-2 border-[#c8a894] bg-[#fbf7ef] p-3"
                                        onSubmit={(event) => {
                                          event.preventDefault();
                                          void saveVoiceCorrection();
                                        }}
                                      >
                                        <p className="text-xs text-[#6e685f]">{copy.voiceEditHint}</p>
                                        <textarea
                                          aria-label={copy.voiceEditLabel}
                                          maxLength={500}
                                          required
                                          value={voiceDraft}
                                          onChange={(event) => setVoiceDraft(event.target.value)}
                                          className="block w-full border border-[#cfc5b7] bg-white p-2.5 text-sm text-[#282621]"
                                        />
                                        <label className="flex cursor-pointer items-center gap-2 text-xs text-[#5e584f]">
                                          <input
                                            type="checkbox"
                                            checked={voiceEditExcludeTurn}
                                            onChange={(event) => setVoiceEditExcludeTurn(event.target.checked)}
                                            className="h-3.5 w-3.5 accent-[#9e4837]"
                                          />
                                          {copy.voiceExcludeTurnLabel}
                                        </label>
                                        <div className="flex items-center gap-4 text-xs">
                                          <button
                                            type="submit"
                                            disabled={voiceSaving || voiceDraft.trim().length < 2}
                                            className="font-semibold text-[#9e4837] underline disabled:opacity-45"
                                          >
                                            {locale === "zh" ? "保存" : "Save"}
                                          </button>
                                          <button
                                            type="button"
                                            disabled={voiceSaving}
                                            onClick={() => setEditingVoice(null)}
                                            className="text-[#6e685f]"
                                          >
                                            {locale === "zh" ? "取消" : "Cancel"}
                                          </button>
                                        </div>
                                      </form>
                                    )}
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setExcludeVoiceTurn(false);
                                      setDeletingVoice(item);
                                    }}
                                    className="inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-[10px] px-2 text-sm font-medium text-[#9e4837] hover:bg-[#f6eae4]"
                                    aria-label={`${copy.delete}: ${item.topic}`}
                                  >
                                    <Trash2 className="h-4 w-4" />
                                    <span className="hidden sm:inline">{copy.delete}</span>
                                  </button>
                                </div>
                              </li>
                            );
                          })}
                        </ul>
                      </section>
                    );
                  })
              )}
            </div>
          )}

          <div>
            {voiceMemories.length > 0 && memories.length > 0 && (
              <div className="mb-4">
                <h2 className="font-serif text-2xl text-[#282621]">{copy.archiveHeading}</h2>
                <p className="mt-1 text-xs leading-6 text-[#6e685f]">{copy.archiveBody}</p>
              </div>
            )}

            {/* Category pills */}
            {(memories.length > 0 || voiceMemories.length === 0) && (
              <div className="flex flex-wrap items-center gap-2 border-b border-[#ded7cc] pb-5" role="tablist" aria-label={copy.title}>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeCategory === "all"}
                  onClick={() => setActiveCategory("all")}
                  className={`inline-flex min-h-10 items-center gap-2 rounded-full border px-4 text-xs font-medium transition-colors ${
                    activeCategory === "all"
                      ? "border-[#9e4837] bg-[#9e4837] text-white"
                      : "border-[#d8cfc2] bg-[#fffdf8] text-[#5c564e] hover:border-[#b9917f]"
                  }`}
                >
                  <span>{copy.allCategories}</span>
                  <span className="opacity-75">{memories.length}</span>
                </button>
                {grouped.map((group) => {
                  const active = activeCategory === group.id;
                  return (
                    <button
                      key={group.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setActiveCategory(group.id)}
                      className={`inline-flex min-h-10 items-center gap-2 rounded-full border px-4 text-xs font-medium transition-colors ${
                        active
                          ? "border-[#9e4837] bg-[#9e4837] text-white"
                          : "border-[#d8cfc2] bg-[#fffdf8] text-[#5c564e] hover:border-[#b9917f]"
                      }`}
                    >
                      <span>{group.meta[locale].shortTitle}</span>
                      <span className="opacity-75">{group.items.length}</span>
                    </button>
                  );
                })}
              </div>
            )}

          {memories.length === 0 && voiceMemories.length === 0 ? (
            <div className="py-16 sm:py-20">
              <Sparkles className="h-7 w-7 text-[#a98a78]" strokeWidth={1.4} />
              <h2 className="mt-5 font-serif text-3xl">{copy.emptyTitle}</h2>
              <p className="mt-3 max-w-lg text-sm leading-7 text-[#6e685f]">{copy.emptyBody}</p>
            </div>
          ) : memories.length === 0 ? null : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#ded7cc] py-4">
                <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm text-[#625d55]">
                  <input
                    type="checkbox"
                    checked={allVisibleSelected}
                    onChange={toggleSelectAllVisible}
                    className="h-4 w-4 accent-[#9e4837]"
                  />
                  {copy.select} · {visibleMemoryIds.length} {copy.count}
                </label>
                <button
                  type="button"
                  disabled={!selected.size}
                  onClick={() => setBulkDeleting(true)}
                  className="inline-flex min-h-11 items-center gap-2 rounded-[10px] border border-[#d8cfc2] px-4 text-sm font-medium text-[#9e4837] hover:bg-[#f6eae4] disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <Trash2 className="h-4 w-4" />
                  {copy.deleteSelected}
                  {selected.size > 0 && ` (${selected.size})`}
                </button>
              </div>

              <div className="mt-8 space-y-10">
                {visibleGroups.map((group) => {
                  const Icon = categoryIcons[group.id];
                  const meta = group.meta[locale];
                  return (
                    <section key={group.id} className="border border-[#dfd6ca] bg-[#fffdf8]" aria-labelledby={`cat-${group.id}`}>
                      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#e8dfd4] bg-[#f6f0e8] px-5 py-4 sm:px-6">
                        <div className="max-w-2xl">
                          <div className="flex flex-wrap items-center gap-2.5">
                            <Icon className="h-4 w-4 text-[#a34f3d]" strokeWidth={1.6} aria-hidden="true" />
                            <h2 id={`cat-${group.id}`} className="font-serif text-2xl text-[#282621]">
                              {meta.title}
                            </h2>
                            <span className="text-xs text-[#817a70]">({group.items.length})</span>
                            {group.id === "care" && (
                              <span className="rounded-full border border-[#d4aa98] bg-[#faece5] px-2.5 py-0.5 text-[11px] font-medium text-[#8a3c2d]">
                                {copy.careActiveBadge}
                              </span>
                            )}
                          </div>
                          <p className="mt-1.5 text-xs leading-6 text-[#6e685f]">{meta.subtitle}</p>
                        </div>
                        <button
                          type="button"
                          onClick={() => openAddFor(group.id)}
                          className="inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-full border border-[#d5c6b7] bg-[#fffdf8] px-3.5 text-xs font-medium text-[#813d30] hover:border-[#a34f3d] hover:bg-[#faece5]"
                        >
                          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                          {copy.addInSection}
                        </button>
                      </div>

                      {group.items.length === 0 ? (
                        <p className="px-5 py-6 text-sm text-[#817a70] sm:px-6">{copy.emptyCategory}</p>
                      ) : (
                        <ul className="divide-y divide-[#ebe3d8]">
                          {group.items.map((memory) => {
                            const displayText = firstPersonNote(memory.summary, locale);
                            return (
                              <li
                                key={memory.id}
                                className={`px-5 py-5 transition-colors sm:px-6 ${selected.has(memory.id) ? "bg-[#f3ebe2]" : ""}`}
                              >
                                <div className="flex items-start gap-3">
                                  <button
                                    type="button"
                                    onClick={() => toggle(memory.id)}
                                    aria-label={`${copy.select}: ${displayText}`}
                                    className={`mt-1 flex h-5 w-5 shrink-0 items-center justify-center border ${
                                      selected.has(memory.id)
                                        ? "border-[#9e4837] bg-[#9e4837] text-white"
                                        : "border-[#cfc5b7] bg-[#fffdf8]"
                                    }`}
                                  >
                                    {selected.has(memory.id) && <Check className="h-3.5 w-3.5" />}
                                  </button>
                                  <div className="min-w-0 flex-1">
                                    <p className="break-words text-base leading-7 text-[#37332d]">
                                      {memory.is_pinned && (
                                        <span className="mr-2 inline-flex items-center gap-1 rounded-full border border-[#d6b296] bg-[#faf0e6] px-2 py-0.5 align-middle text-[11px] font-medium text-[#8c412f]">
                                          <Pin className="h-3 w-3" aria-hidden="true" />
                                          {locale === "zh" ? "核心置顶" : "Pinned"}
                                        </span>
                                      )}
                                      {displayText}
                                    </p>
                                    <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs leading-5 text-[#817a70]">
                                      <span>
                                        {memory.provenance === "user_edit"
                                          ? (locale === "zh" ? "由你写下或纠正" : "Added or edited by you")
                                          : memory.source_message_id
                                            ? (locale === "zh" ? "来自你的原话" : "From your words")
                                            : memory.source_session_id
                                              ? copy.fromChat
                                              : copy.saved}
                                      </span>
                                      {data?.memoryEnabled && memory.webRecall !== undefined && (
                                        <span>{memory.webRecall
                                          ? (locale === "zh" ? "网页聊天可用" : "Available in web chat")
                                          : (locale === "zh" ? "仅供查看 · 已过期或来源暂不可核实" : "View only · expired or unverified")}</span>
                                      )}
                                      <span>{copy.updated} {formatDate(memory.updated_at || memory.created_at, false, locale)}</span>
                                      {isPremium && memory.record_type !== "profile" && (
                                        <button
                                          type="button"
                                          disabled={pinningId === memory.id}
                                          className="inline-flex items-center gap-1 text-[#8a4736] underline underline-offset-2 disabled:opacity-50"
                                          onClick={() => void togglePin(memory)}
                                        >
                                          <Pin className="h-3 w-3" aria-hidden="true" />
                                          {memory.is_pinned
                                            ? (locale === "zh" ? "取消置顶" : "Unpin")
                                            : (locale === "zh" ? "置顶为核心" : "Pin core")}
                                        </button>
                                      )}
                                      {(memory.source_message_id || (memory.revision || 1) > 1) && (
                                        <button
                                          type="button"
                                          className="text-[#6e574d] underline underline-offset-2"
                                          onClick={() => void showSource(memory)}
                                        >
                                          {locale === "zh" ? "来源与版本" : "Source & history"}
                                        </button>
                                      )}
                                      <button
                                        type="button"
                                        className="text-[#6e574d] underline underline-offset-2"
                                        onClick={() => {
                                          setEditing(memory);
                                          setDraft(memory.summary);
                                        }}
                                      >
                                        {locale === "zh" ? "纠正" : "Edit"}
                                      </button>
                                    </div>
                                    {evidence?.id === memory.id && (
                                      <blockquote className="mt-3 border-l-2 border-[#c8a894] bg-[#f8f2ea] px-3 py-2 text-sm text-[#4f4940]">
                                        {evidence.text}
                                        {evidence.history.length > 0 && (
                                          <ol className="mt-2 space-y-1 text-xs text-[#756f66]">
                                            {evidence.history.map((v) => (
                                              <li key={v.revision}>
                                                {locale === "zh" ? "旧版本" : "Previous version"} {v.revision} · {v.summary}
                                              </li>
                                            ))}
                                          </ol>
                                        )}
                                      </blockquote>
                                    )}
                                    {editing?.id === memory.id && (
                                      <form
                                        className="mt-3 space-y-2"
                                        onSubmit={(event) => {
                                          event.preventDefault();
                                          void saveCorrection();
                                        }}
                                      >
                                        <textarea
                                          aria-label={locale === "zh" ? "纠正后的记忆" : "Corrected preference"}
                                          maxLength={1000}
                                          required
                                          value={draft}
                                          onChange={(event) => setDraft(event.target.value)}
                                          className="block w-full border border-[#cfc5b7] bg-white p-2.5 text-sm"
                                        />
                                        <div className="flex items-center gap-4 text-xs">
                                          <button
                                            type="submit"
                                            className="font-semibold text-[#9e4837] underline"
                                            disabled={saving || !draft.trim()}
                                          >
                                            {locale === "zh" ? "保存" : "Save"}
                                          </button>
                                          <button
                                            type="button"
                                            disabled={saving}
                                            className="text-[#6e685f]"
                                            onClick={() => setEditing(null)}
                                          >
                                            {locale === "zh" ? "取消" : "Cancel"}
                                          </button>
                                        </div>
                                      </form>
                                    )}
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => setDeleting(memory)}
                                    className="inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-[10px] px-2 text-sm font-medium text-[#9e4837] hover:bg-[#f6eae4]"
                                    aria-label={`${copy.delete}: ${displayText}`}
                                  >
                                    <Trash2 className="h-4 w-4" />
                                    <span className="hidden sm:inline">{copy.delete}</span>
                                  </button>
                                </div>
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </section>
                  );
                })}
              </div>
            </>
          )}
          </div>
        </div>
      )}

      {(deletingVoice || bulkDeletingVoice) && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#282621]/45 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="voice-delete-dialog-title"
        >
          <div className="w-full max-w-md border border-[#d8c7b8] bg-[#fffdf8] p-6 shadow-xl">
            <h2 id="voice-delete-dialog-title" className="font-serif text-2xl text-[#282621]">
              {deletingVoice ? copy.voiceDeleteTitle : copy.voiceBulkDeleteTitle}
            </h2>
            <p className="mt-3 whitespace-pre-line text-sm leading-6 text-[#5e584f]">
              {deletingVoice
                ? `「${deletingVoice.topic}」${firstPersonMemory(deletingVoice, locale)}\n${copy.voiceDeleteBody}`
                : `${selectedVoice.size} ${copy.selected}。${copy.voiceBulkDeleteBody}`}
            </p>
            <label className="mt-4 flex cursor-pointer items-start gap-2.5 border-t border-[#ebe3d8] pt-3.5 text-xs leading-5 text-[#574f45]">
              <input
                type="checkbox"
                checked={excludeVoiceTurn}
                onChange={(event) => setExcludeVoiceTurn(event.target.checked)}
                className="mt-0.5 h-4 w-4 shrink-0 accent-[#9e4837]"
              />
              <span>{copy.voiceExcludeTurnLabel}</span>
            </label>
            <div className="mt-6 flex justify-end gap-3">
              <button
                type="button"
                disabled={deleteBusy}
                onClick={() => {
                  setDeletingVoice(null);
                  setBulkDeletingVoice(false);
                  setExcludeVoiceTurn(false);
                }}
                className="min-h-10 px-4 text-sm text-[#6e685f] hover:text-[#282621]"
              >
                {locale === "zh" ? "取消" : "Cancel"}
              </button>
              <button
                type="button"
                disabled={deleteBusy}
                onClick={() =>
                  void removeVoiceMemories(
                    deletingVoice ? [deletingVoice.id] : Array.from(selectedVoice),
                    excludeVoiceTurn,
                  )
                }
                className="min-h-10 rounded-[10px] bg-[#9e4837] px-5 text-sm font-semibold text-white hover:bg-[#833a2c] disabled:opacity-45"
              >
                {deletingVoice ? copy.voiceDeleteConfirm : copy.bulkConfirm}
              </button>
            </div>
          </div>
        </div>
      )}
      {deleting && (
        <ConfirmDialog
          title={copy.deleteTitle}
          description={`“${firstPersonNote(deleting.summary, locale)}”\n${copy.deleteBody}`}
          confirmLabel={copy.deleteConfirm}
          busy={deleteBusy}
          onCancel={() => setDeleting(null)}
          onConfirm={() => void removeMemories([deleting.id])}
        />
      )}
      {bulkDeleting && (
        <ConfirmDialog
          title={copy.bulkTitle}
          description={`${selected.size} ${copy.selected}。${copy.bulkBody}`}
          confirmLabel={copy.bulkConfirm}
          busy={deleteBusy}
          onCancel={() => setBulkDeleting(false)}
          onConfirm={() => void removeMemories(Array.from(selected))}
        />
      )}
    </>
  );
}
