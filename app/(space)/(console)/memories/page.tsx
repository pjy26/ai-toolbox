"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useSWRConfig } from "swr";
import {
  ArrowRight,
  BookOpen,
  Check,
  Coffee,
  Compass,
  Flame,
  HeartHandshake,
  MessageCircle,
  Pin,
  Plus,
  Quote,
  Search,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  UserRound,
  X,
} from "lucide-react";
import { useConsoleKey, useConsoleQuery, useInvalidateMemoryViews } from "@/components/console-query";
import { useCompanionSpace } from "@/components/companion-space";
import { useMembership } from "@/components/membership-provider";
import { apiRequest, ConfirmDialog, ErrorState, formatDate, Memory, PageLoader } from "@/components/amara-ui";
import type { VoiceMemoryItem } from "@/lib/companion-voice";
import { useLocale } from "@/components/locale-provider";
import { consoleCopy } from "@/lib/console-copy";
import type { Monologue } from "@/lib/amara-monologue";
import type { NarrativeChapter, PublicArc } from "@/lib/amara-narrative";
import { firstPersonMemory, firstPersonNote } from "@/lib/memory-display";
import {
  classifyMemoryCategory,
  getMemoryCategoryMeta,
  isMemoryCategoryId,
  MEMORY_CATEGORIES,
  partitionVoiceMemories,
  type MemoryCategoryId,
} from "@/lib/memory-categories";

type ChapterTab = "between" | "about" | "mind";

const DISPLAY_CATEGORY_ORDER: readonly MemoryCategoryId[] = [
  "care",
  "ongoing",
  "lifestyle",
  "interests",
  "background",
];

const categoryIcons: Record<MemoryCategoryId, typeof HeartHandshake> = {
  care: HeartHandshake,
  lifestyle: Coffee,
  interests: Compass,
  ongoing: Flame,
  background: UserRound,
};

type UnifiedAboutEntry =
  | {
      kind: "voice";
      key: string;
      id: string;
      category: MemoryCategoryId;
      pinned: boolean;
      at: string;
      displayText: string;
      rawText: string;
      voice: VoiceMemoryItem;
    }
  | {
      kind: "note";
      key: string;
      id: string;
      category: MemoryCategoryId;
      pinned: boolean;
      at: string;
      displayText: string;
      rawText: string;
      note: Memory;
    };

export default function MemoriesPage() {
  const { mutate } = useSWRConfig();
  const invalidateMemoryViews = useInvalidateMemoryViews();
  const activeCompanionId = useCompanionSpace().profiles?.activeCompanionId || null;
  const { tier } = useMembership();
  const isPremium = tier === "premium";
  const homeKey = useConsoleKey("/api/app/home");
  const { locale } = useLocale();
  const isZh = locale === "zh";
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
  const monologues = data?.monologues || [];
  const narratives = data?.narratives || [];

  const [tab, setTab] = useState<ChapterTab>("between");
  const [tabInitialized, setTabInitialized] = useState(false);
  const [activeCategory, setActiveCategory] = useState<MemoryCategoryId | "all">("all");
  const [query, setQuery] = useState("");
  const [organizeMode, setOrganizeMode] = useState(false);

  // Unified selection sets (kept distinct by backend table for safe deletion)
  const [selectedVoice, setSelectedVoice] = useState<Set<string>>(new Set());
  const [selectedNotes, setSelectedNotes] = useState<Set<string>>(new Set());
  const [excludeVoiceTurn, setExcludeVoiceTurn] = useState(false);

  // Dialog & action states
  const [actionError, setActionError] = useState("");
  const [deletingNote, setDeletingNote] = useState<Memory | null>(null);
  const [deletingVoice, setDeletingVoice] = useState<VoiceMemoryItem | null>(null);
  const [bulkDeleteConfirmOpen, setBulkDeleteConfirmOpen] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);

  // Quick-add state
  const [addOpen, setAddOpen] = useState(false);
  const [addCategory, setAddCategory] = useState<MemoryCategoryId>("care");
  const [addDraft, setAddDraft] = useState("");
  const [addBusy, setAddBusy] = useState(false);

  // Inline editing & source reveal state
  const [expandedVoiceQuoteIds, setExpandedVoiceQuoteIds] = useState<Set<string>>(new Set());
  const [editingVoice, setEditingVoice] = useState<VoiceMemoryItem | null>(null);
  const [voiceDraft, setVoiceDraft] = useState("");
  const [voiceEditExcludeTurn, setVoiceEditExcludeTurn] = useState(false);
  const [voiceSaving, setVoiceSaving] = useState(false);
  const [pinningVoiceId, setPinningVoiceId] = useState<string | null>(null);

  const [editingNote, setEditingNote] = useState<Memory | null>(null);
  const [noteDraft, setNoteDraft] = useState("");
  const [noteSaving, setNoteSaving] = useState(false);
  const [pinningNoteId, setPinningNoteId] = useState<string | null>(null);
  const [evidence, setEvidence] = useState<{
    id: string;
    text: string;
    history: Array<{ revision: number; summary: string }>;
  } | null>(null);

  // Partition v4 voice memories into human-meaningful chapters
  const partitioned = useMemo(() => partitionVoiceMemories(voiceMemories), [voiceMemories]);

  // Smart default chapter on initial data arrival so users never land on an empty tab when they have About-You items
  useEffect(() => {
    if (tabInitialized || !data) return;
    const hasBetween = partitioned.shiftedViews.length + partitioned.sharedBonds.length > 0;
    const hasAbout = partitioned.aboutYouVoice.length + memories.length > 0;
    if (!hasBetween && hasAbout) {
      setTab("about");
    }
    setTabInitialized(true);
  }, [data, tabInitialized, partitioned, memories.length]);

  const normalizedQuery = query.trim().toLowerCase();

  const matchesVoiceSearch = useMemo(() => {
    return (item: VoiceMemoryItem) => {
      if (!normalizedQuery) return true;
      const rendered = firstPersonMemory(item, locale).toLowerCase();
      return (
        item.topic.toLowerCase().includes(normalizedQuery) ||
        item.quote.toLowerCase().includes(normalizedQuery) ||
        (item.reason ? item.reason.toLowerCase().includes(normalizedQuery) : false) ||
        rendered.includes(normalizedQuery)
      );
    };
  }, [normalizedQuery, locale]);

  const filteredShiftedViews = useMemo(
    () => partitioned.shiftedViews.filter(matchesVoiceSearch),
    [partitioned.shiftedViews, matchesVoiceSearch],
  );

  const filteredSharedBonds = useMemo(
    () => partitioned.sharedBonds.filter(matchesVoiceSearch),
    [partitioned.sharedBonds, matchesVoiceSearch],
  );

  const filteredAmaraMind = useMemo(
    () => partitioned.amaraMind.filter(matchesVoiceSearch),
    [partitioned.amaraMind, matchesVoiceSearch],
  );

  // Merge About-You chat excerpts and manual/profile notes into the canonical 5 categories
  const allUnifiedAboutEntries = useMemo<UnifiedAboutEntry[]>(() => {
    const voiceEntries: UnifiedAboutEntry[] = partitioned.aboutYouVoice.map(({ item, category }) => ({
      kind: "voice",
      key: `v:${item.id}`,
      id: item.id,
      category,
      pinned: false,
      at: item.at || "",
      displayText: firstPersonMemory(item, locale),
      rawText: `${item.topic} ${item.quote}`,
      voice: item,
    }));

    const noteEntries: UnifiedAboutEntry[] = memories.map((note) => {
      const category = isMemoryCategoryId(note.category)
        ? note.category
        : classifyMemoryCategory(note);
      return {
        kind: "note",
        key: `n:${note.id}`,
        id: note.id,
        category,
        pinned: Boolean(note.is_pinned),
        at: note.updated_at || note.created_at || "",
        displayText: firstPersonNote(note.summary, locale),
        rawText: note.summary,
        note,
      };
    });

    return [...voiceEntries, ...noteEntries].sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      const ta = Date.parse(a.at) || 0;
      const tb = Date.parse(b.at) || 0;
      return tb - ta;
    });
  }, [partitioned.aboutYouVoice, memories, locale]);

  const filteredUnifiedAboutEntries = useMemo(() => {
    if (!normalizedQuery) return allUnifiedAboutEntries;
    return allUnifiedAboutEntries.filter(
      (entry) =>
        entry.displayText.toLowerCase().includes(normalizedQuery) ||
        entry.rawText.toLowerCase().includes(normalizedQuery),
    );
  }, [allUnifiedAboutEntries, normalizedQuery]);

  const aboutGroups = useMemo(() => {
    return DISPLAY_CATEGORY_ORDER.map((id) => {
      const meta = getMemoryCategoryMeta(id);
      const items = filteredUnifiedAboutEntries.filter((entry) => entry.category === id);
      const totalUnfiltered = allUnifiedAboutEntries.filter((entry) => entry.category === id).length;
      return { id, meta, items, totalUnfiltered };
    });
  }, [filteredUnifiedAboutEntries, allUnifiedAboutEntries]);

  const visibleAboutGroups = useMemo(() => {
    if (activeCategory === "all") {
      return aboutGroups.filter((group) => group.items.length > 0);
    }
    return aboutGroups.filter((group) => group.id === activeCategory);
  }, [aboutGroups, activeCategory]);

  const filteredNarratives = useMemo(() => {
    if (!normalizedQuery) return narratives;
    return narratives.filter(
      (c) =>
        c.era.toLowerCase().includes(normalizedQuery) ||
        c.thread.toLowerCase().includes(normalizedQuery) ||
        c.shift.toLowerCase().includes(normalizedQuery) ||
        c.openQuestion.toLowerCase().includes(normalizedQuery),
    );
  }, [narratives, normalizedQuery]);

  const filteredMonologues = useMemo(() => {
    if (!normalizedQuery) return monologues;
    return monologues.filter(
      (m) =>
        m.title.toLowerCase().includes(normalizedQuery) ||
        m.question.toLowerCase().includes(normalizedQuery) ||
        m.reply.toLowerCase().includes(normalizedQuery),
    );
  }, [monologues, normalizedQuery]);

  // Tab counts (reflecting active search query when searching)
  const betweenCount = filteredShiftedViews.length + filteredSharedBonds.length;
  const aboutCount = filteredUnifiedAboutEntries.length;
  const mindCount = filteredAmaraMind.length + filteredNarratives.length + filteredMonologues.length;

  // Visible deletable IDs in the current tab for Organize mode
  const currentTabSelectable = useMemo(() => {
    if (tab === "between") {
      return {
        voiceIds: [...filteredShiftedViews, ...filteredSharedBonds].map((v) => v.id),
        noteIds: [] as string[],
      };
    }
    if (tab === "about") {
      const visible = visibleAboutGroups.flatMap((g) => g.items);
      return {
        voiceIds: visible.filter((e): e is Extract<UnifiedAboutEntry, { kind: "voice" }> => e.kind === "voice").map((e) => e.id),
        noteIds: visible.filter((e): e is Extract<UnifiedAboutEntry, { kind: "note" }> => e.kind === "note").map((e) => e.id),
      };
    }
    return {
      voiceIds: filteredAmaraMind.map((v) => v.id),
      noteIds: [] as string[],
    };
  }, [tab, filteredShiftedViews, filteredSharedBonds, visibleAboutGroups, filteredAmaraMind]);

  const currentTabSelectableCount =
    currentTabSelectable.voiceIds.length + currentTabSelectable.noteIds.length;
  const totalSelectedCount = selectedVoice.size + selectedNotes.size;
  const allCurrentTabSelected =
    currentTabSelectableCount > 0 &&
    currentTabSelectable.voiceIds.every((id) => selectedVoice.has(id)) &&
    currentTabSelectable.noteIds.every((id) => selectedNotes.has(id));

  function clearSelections() {
    setSelectedVoice(new Set());
    setSelectedNotes(new Set());
  }

  function toggleOrganizeMode() {
    setOrganizeMode((prev) => {
      if (prev) clearSelections();
      return !prev;
    });
  }

  function toggleVoiceSelect(id: string) {
    setSelectedVoice((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleNoteSelect(id: string) {
    setSelectedNotes((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleSelectAllCurrentTab() {
    if (allCurrentTabSelected) {
      setSelectedVoice((current) => {
        const next = new Set(current);
        for (const id of currentTabSelectable.voiceIds) next.delete(id);
        return next;
      });
      setSelectedNotes((current) => {
        const next = new Set(current);
        for (const id of currentTabSelectable.noteIds) next.delete(id);
        return next;
      });
    } else {
      setSelectedVoice((current) => {
        const next = new Set(current);
        for (const id of currentTabSelectable.voiceIds) next.add(id);
        return next;
      });
      setSelectedNotes((current) => {
        const next = new Set(current);
        for (const id of currentTabSelectable.noteIds) next.add(id);
        return next;
      });
    }
  }

  function toggleVoiceQuoteReveal(id: string) {
    setExpandedVoiceQuoteIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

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
      setTab("about");
      if (activeCategory !== "all" && activeCategory !== addCategory) {
        setActiveCategory(addCategory);
      }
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

  async function togglePinNote(memory: Memory) {
    if (!isPremium || pinningNoteId || memory.record_type === "profile") return;
    const nextPinned = !memory.is_pinned;
    setPinningNoteId(memory.id);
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
      setPinningNoteId(null);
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

  async function showNoteSource(memory: Memory) {
    if (evidence?.id === memory.id) {
      setEvidence(null);
      return;
    }
    try {
      const { source, history } = await apiRequest<{
        history: Array<{ revision: number; summary: string }>;
        source: null | { text: string; at: string };
      }>("/api/memories/" + encodeURIComponent(memory.id));
      setEvidence({
        id: memory.id,
        history: history || [],
        text: source
          ? formatDate(source.at, true, locale) + " · " + source.text
          : isZh
            ? "没有可核实的原文"
            : "No verified source available",
      });
    } catch {
      setActionError(copy.failed);
    }
  }

  async function saveNoteCorrection() {
    if (!editingNote || !noteDraft.trim() || noteSaving) return;
    const target = editingNote;
    const correctedText = noteDraft.trim();
    setNoteSaving(true);
    setActionError("");
    setEditingNote(null);
    setEvidence(null);
    void load(
      (current) =>
        current && {
          ...current,
          memories: current.memories.map((memory) =>
            memory.id === target.id ? { ...memory, summary: correctedText, provenance: "user_edit" } : memory,
          ),
        },
      { revalidate: false },
    );
    try {
      await apiRequest("/api/memories/" + encodeURIComponent(target.id), {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: correctedText,
          revision: target.revision,
          updated_at: target.updated_at,
        }),
      });
      await mutate(homeKey, undefined, { revalidate: false });
      await load();
    } catch {
      setActionError(
        isZh
          ? "未能保存。请重新打开这条记忆，核对最新内容后再试。"
          : "Could not save. Reopen the memory and check its latest wording.",
      );
      await load();
    } finally {
      setNoteSaving(false);
    }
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

  async function executeDeleteBatch(opts: {
    voiceIds: string[];
    noteIds: string[];
    shouldExcludeTurn?: boolean;
  }) {
    const { voiceIds, noteIds, shouldExcludeTurn = false } = opts;
    if ((!voiceIds.length && !noteIds.length) || deleteBusy) return;
    setDeleteBusy(true);
    setActionError("");

    const voiceSet = new Set(voiceIds);
    const noteSet = new Set(noteIds);
    setDeletingVoice(null);
    setDeletingNote(null);
    setBulkDeleteConfirmOpen(false);
    clearSelections();

    void load(
      (current) =>
        current && {
          ...current,
          voiceMemories: (current.voiceMemories || []).filter((entry) => !voiceSet.has(entry.id)),
          memories: current.memories.filter((item) => !noteSet.has(item.id)),
        },
      { revalidate: false },
    );
    if (noteSet.size > 0) {
      void mutate(
        homeKey,
        (current?: { recentMemories: Memory[] }) =>
          current && {
            ...current,
            recentMemories: current.recentMemories.filter((item) => !noteSet.has(item.id)),
          },
        { revalidate: false },
      );
    }

    let failedCount = 0;

    if (voiceIds.length > 0) {
      const excludedTurns = new Set<string>();
      const sources = new Map(voiceMemories.map((item) => [item.id, item.sourceTurnId]));
      for (const id of voiceIds) {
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
    }

    if (noteIds.length > 0) {
      for (const id of noteIds) {
        try {
          const memory = memories.find((item) => item.id === id);
          await apiRequest(`/api/memories/${encodeURIComponent(id)}`, {
            method: "DELETE",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              revision: memory?.revision,
              expectedValue: memory?.expectedValue,
            }),
          });
        } catch {
          failedCount += 1;
        }
      }
    }

    setExcludeVoiceTurn(false);
    await Promise.all([load(), mutate(homeKey), invalidateMemoryViews(false)]);
    if (failedCount > 0) setActionError(copy.failed);
    setDeleteBusy(false);
  }

  const activeAddMeta = MEMORY_CATEGORIES.find((item) => item.id === addCategory) || MEMORY_CATEGORIES[0];

  function renderSelectCheckbox(checked: boolean, onToggle: () => void, label: string) {
    if (!organizeMode) return null;
    return (
      <button
        type="button"
        onClick={onToggle}
        aria-label={`${copy.select}: ${label}`}
        aria-pressed={checked}
        className={`mt-1 flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition-colors ${
          checked
            ? "border-[#9e4837] bg-[#9e4837] text-white"
            : "border-[#cbbfb0] bg-[#fffdf8] hover:border-[#9e4837]"
        }`}
      >
        {checked && <Check className="h-3.5 w-3.5" />}
      </button>
    );
  }

  function renderVoiceInlineEditor(item: VoiceMemoryItem) {
    if (editingVoice?.id !== item.id) return null;
    return (
      <form
        className="mt-3.5 space-y-3 rounded-xl border border-[#d9cbbd] bg-[#fbf7ef] p-3.5"
        onSubmit={(event) => {
          event.preventDefault();
          void saveVoiceCorrection();
        }}
      >
        <p className="text-xs leading-5 text-[#6e685f]">{copy.voiceEditHint}</p>
        <textarea
          aria-label={copy.voiceEditLabel}
          maxLength={500}
          rows={2}
          required
          value={voiceDraft}
          onChange={(event) => setVoiceDraft(event.target.value)}
          className="block w-full rounded-lg border border-[#cfc5b7] bg-white p-2.5 text-sm leading-6 text-[#282621] outline-none focus:border-[#a34f3d]"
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
        <div className="flex items-center gap-3 text-xs">
          <button
            type="submit"
            disabled={voiceSaving || voiceDraft.trim().length < 2}
            className="rounded-lg bg-[#9e4837] px-3.5 py-1.5 font-semibold text-white transition-transform active:scale-[0.96] disabled:opacity-45"
          >
            {isZh ? "保存" : "Save"}
          </button>
          <button
            type="button"
            disabled={voiceSaving}
            onClick={() => setEditingVoice(null)}
            className="px-2 py-1.5 text-[#6e685f] hover:text-[#282621]"
          >
            {isZh ? "取消" : "Cancel"}
          </button>
        </div>
      </form>
    );
  }

  return (
    <>
      <header className="flex flex-col gap-5 border-b border-[#ded7cc] pb-7 sm:flex-row sm:items-end sm:justify-between">
        <div className="max-w-2xl">
          <h1 className="font-serif text-4xl tracking-[-0.03em] text-[#282621] [text-wrap:balance] sm:text-5xl">
            {copy.title}
          </h1>
          <p className="mt-3 text-sm leading-7 text-[#6e685f] [text-wrap:pretty]">{copy.body}</p>
        </div>
        <button
          type="button"
          onClick={() => openAddFor(activeCategory === "all" ? "care" : activeCategory)}
          className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-xl bg-[#9e4837] px-5 text-sm font-semibold text-white transition-[background-color,transform] duration-150 hover:bg-[#833a2c] active:scale-[0.96] motion-reduce:transform-none"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          {copy.addButton}
        </button>
      </header>

      {actionError && (
        <div
          className="mt-6 rounded-xl border border-[#dfb8ac] bg-[#f6eae4] px-4 py-3 text-sm text-[#813d30]"
          role="alert"
        >
          {actionError}
        </div>
      )}

      {data?.memoryEnabled === false && (
        <p
          role="status"
          className="mt-6 rounded-xl border border-[#dfb8ac] bg-[#f6eae4] px-4 py-3 text-sm leading-6 text-[#813d30]"
        >
          {isZh
            ? "长期记忆已暂停。你仍能翻看旧记录，我聊天时只看近期对话。"
            : "Long-term memory is paused. You can still read these entries, while chats only use recent messages."}
        </p>
      )}

      {addOpen && (
        <section
          className="mt-6 rounded-2xl border border-[#d8c7b8] bg-[#fffaf2] p-5 shadow-[0_6px_24px_rgba(72,56,42,0.04)] sm:p-6"
          aria-label={copy.addTitle}
        >
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="font-serif text-2xl text-[#282621]">{copy.addTitle}</h2>
              <p className="mt-1 text-xs leading-6 text-[#6e685f]">{copy.addHint}</p>
            </div>
            <button
              type="button"
              onClick={() => setAddOpen(false)}
              aria-label={copy.addCancel}
              className="flex h-10 w-10 items-center justify-center rounded-full text-[#756f66] transition-colors hover:bg-[#efe6da] hover:text-[#282621]"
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
              <span className="block text-xs font-medium text-[#7c7266]">{copy.addCategoryLabel}</span>
              <div className="mt-2 flex flex-wrap gap-2">
                {DISPLAY_CATEGORY_ORDER.map((categoryId) => {
                  const category = getMemoryCategoryMeta(categoryId);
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
              <p className="mt-2 text-xs leading-5 text-[#7c7266]">{activeAddMeta[locale].subtitle}</p>
            </div>
            <textarea
              value={addDraft}
              onChange={(event) => setAddDraft(event.target.value)}
              rows={3}
              maxLength={500}
              required
              placeholder={activeAddMeta[locale].placeholder}
              className="block w-full rounded-xl border border-[#cfc5b7] bg-[#fffdf8] p-3 text-sm leading-6 text-[#282621] outline-none focus:border-[#a34f3d]"
            />
            <div className="flex flex-wrap items-center justify-end gap-3">
              <button
                type="button"
                disabled={addBusy}
                onClick={() => setAddOpen(false)}
                className="min-h-10 rounded-xl px-4 text-sm text-[#6e685f] hover:text-[#282621]"
              >
                {copy.addCancel}
              </button>
              <button
                type="submit"
                disabled={addBusy || addDraft.trim().length < 2}
                className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-[#9e4837] px-5 text-sm font-semibold text-white transition-transform hover:bg-[#833a2c] active:scale-[0.96] disabled:opacity-45"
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
        <div className="mt-7 space-y-7">
          {/* Unified 3-Chapter Switcher + Global Search + Quiet Organize Toggle */}
          <div className="flex flex-col gap-3.5 lg:flex-row lg:items-center lg:justify-between">
            <div
              className="inline-flex w-full flex-wrap items-center gap-1.5 rounded-2xl border border-[#dfd6ca] bg-[#f3ece2] p-1.5 sm:w-auto"
              role="tablist"
              aria-label={copy.title}
            >
              {(
                [
                  { id: "between", label: copy.tabBetween, count: betweenCount },
                  { id: "about", label: copy.tabAbout, count: aboutCount },
                  { id: "mind", label: copy.tabMind, count: mindCount },
                ] as const
              ).map((chapter) => {
                const active = tab === chapter.id;
                return (
                  <button
                    key={chapter.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setTab(chapter.id)}
                    className={`inline-flex min-h-10 flex-1 items-center justify-center gap-2 rounded-xl px-4 text-xs font-semibold transition-[background-color,color,box-shadow] duration-150 sm:flex-initial sm:text-sm ${
                      active
                        ? "bg-[#fffdf8] text-[#282621] shadow-[0_1px_4px_rgba(62,45,32,0.08)]"
                        : "text-[#6b6258] hover:text-[#282621]"
                    }`}
                  >
                    <span>{chapter.label}</span>
                    <span
                      className={`rounded-full px-1.5 py-0.5 text-[11px] tabular-nums ${
                        active ? "bg-[#f3e6dd] text-[#8f3f2f]" : "bg-[#e8dfd3] text-[#756b60]"
                      }`}
                    >
                      {chapter.count}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-2.5">
              <div className="relative flex-1 lg:w-64">
                <Search
                  className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8d8479]"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder={isZh ? "搜索记忆、话题或原话…" : "Search memories, topics, or quotes…"}
                  aria-label={copy.voiceSearchPlaceholder}
                  className="min-h-10 w-full rounded-xl border border-[#d6cdc0] bg-[#fffdf8] pl-9 pr-3 text-sm text-[#282621] outline-none transition-colors focus:border-[#a34f3d]"
                />
              </div>
              {(currentTabSelectableCount > 0 || organizeMode) && (
                <button
                  type="button"
                  aria-pressed={organizeMode}
                  onClick={toggleOrganizeMode}
                  className={`inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-xl border px-3.5 text-xs font-medium transition-colors ${
                    organizeMode
                      ? "border-[#9e4837] bg-[#faece5] text-[#8a3c2d]"
                      : "border-[#d6cdc0] bg-[#fffdf8] text-[#5f584f] hover:border-[#b9917f] hover:text-[#282621]"
                  }`}
                >
                  <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{organizeMode ? copy.organizeDone : copy.organizeToggle}</span>
                </button>
              )}
            </div>
          </div>

          {/* Quiet Batch Action Bar (only visible when Organize mode is toggled on) */}
          {organizeMode && currentTabSelectableCount > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#dcc8b8] bg-[#fffaf3] px-4 py-3">
              <label className="flex min-h-9 cursor-pointer items-center gap-2.5 text-xs font-medium text-[#5a5249]">
                <input
                  type="checkbox"
                  checked={allCurrentTabSelected}
                  onChange={toggleSelectAllCurrentTab}
                  className="h-4 w-4 rounded accent-[#9e4837]"
                />
                <span className="tabular-nums">
                  {isZh
                    ? `全选当前列表（${currentTabSelectableCount} 条）`
                    : `Select visible (${currentTabSelectableCount})`}
                </span>
              </label>
              <button
                type="button"
                disabled={totalSelectedCount === 0}
                onClick={() => {
                  setExcludeVoiceTurn(false);
                  setBulkDeleteConfirmOpen(true);
                }}
                className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-[#9e4837] px-3.5 text-xs font-semibold text-white transition-transform hover:bg-[#833a2c] active:scale-[0.96] disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="tabular-nums">
                  {copy.deleteSelected}
                  {totalSelectedCount > 0 ? ` (${totalSelectedCount})` : ""}
                </span>
              </button>
            </div>
          )}

          {/* =================================================================
              CHAPTER 1: 我们之间 (Between Us — Visualized Deep Relationship)
              ================================================================= */}
          {tab === "between" && (
            <div className="space-y-8">
              {/* Visual Relationship Pulse Strip */}
              <section
                aria-label={copy.tabBetween}
                className="grid grid-cols-3 gap-3 rounded-2xl border border-[#e0d5c6] bg-[#f6efe6] p-4 sm:gap-5 sm:p-5"
              >
                <div className="rounded-xl bg-[#fffdf8]/85 px-3.5 py-3 sm:px-4">
                  <p className="text-[11px] font-medium text-[#7c6f63] sm:text-xs">{copy.betweenPulseShifts}</p>
                  <p className="mt-1 font-serif text-2xl tabular-nums text-[#8f3f2f] sm:text-3xl">
                    {partitioned.shiftedViews.length}
                  </p>
                </div>
                <div className="rounded-xl bg-[#fffdf8]/85 px-3.5 py-3 sm:px-4">
                  <p className="text-[11px] font-medium text-[#7c6f63] sm:text-xs">{copy.betweenPulseBonds}</p>
                  <p className="mt-1 font-serif text-2xl tabular-nums text-[#282621] sm:text-3xl">
                    {partitioned.sharedBonds.length}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setTab("about")}
                  className="group rounded-xl bg-[#fffdf8]/85 px-3.5 py-3 text-left transition-colors hover:bg-[#fffdf8] sm:px-4"
                >
                  <p className="flex items-center justify-between gap-1 text-[11px] font-medium text-[#7c6f63] group-hover:text-[#8f3f2f] sm:text-xs">
                    <span>{copy.betweenPulseAbout}</span>
                    <ArrowRight className="h-3 w-3 shrink-0 opacity-60 transition-transform group-hover:translate-x-0.5" />
                  </p>
                  <p className="mt-1 font-serif text-2xl tabular-nums text-[#282621] sm:text-3xl">
                    {allUnifiedAboutEntries.length}
                  </p>
                </button>
              </section>

              {filteredShiftedViews.length === 0 && filteredSharedBonds.length === 0 ? (
                <div className="rounded-2xl border border-[#e3d9cc] bg-[#fffdf8] px-6 py-12 text-center sm:px-10">
                  <Sparkles className="mx-auto h-6 w-6 text-[#a97964]" strokeWidth={1.5} aria-hidden="true" />
                  <h2 className="mt-4 font-serif text-2xl text-[#282621]">
                    {normalizedQuery ? copy.voiceNoMatch : copy.betweenEmptyTitle}
                  </h2>
                  <p className="mx-auto mt-2.5 max-w-md text-sm leading-7 text-[#6e685f] [text-wrap:pretty]">
                    {normalizedQuery
                      ? isZh
                        ? "试试换个关键词，或切到「关于你」看看。"
                        : "Try a different keyword or check the About You tab."
                      : copy.betweenEmptyBody}
                  </p>
                  {!normalizedQuery && (
                    <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
                      <Link
                        href="/chat"
                        className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-[#9e4837] px-5 text-xs font-semibold text-white transition-colors hover:bg-[#833a2c]"
                      >
                        <MessageCircle className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{isZh ? "去和 Amavey 聊聊" : "Chat with Amavey"}</span>
                      </Link>
                      {allUnifiedAboutEntries.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setTab("about")}
                          className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-[#d6cdc0] bg-[#fffdf8] px-4 text-xs font-medium text-[#5c5349] hover:border-[#b9917f]"
                        >
                          <span>
                            {isZh
                              ? `查看关于你的 ${allUnifiedAboutEntries.length} 条记忆`
                              : `View ${allUnifiedAboutEntries.length} details about you`}
                          </span>
                        </button>
                      )}
                    </div>
                  )}
                </div>
              ) : (
                <>
                  {/* Block A: Visualized Mind Shifts (因你而变的看法) */}
                  {filteredShiftedViews.length > 0 && (
                    <section aria-labelledby="between-shifts-heading" className="space-y-4">
                      <div>
                        <h2 id="between-shifts-heading" className="font-serif text-2xl text-[#282621]">
                          {copy.betweenShiftsTitle}
                        </h2>
                        <p className="mt-1 text-xs leading-6 text-[#6e685f]">{copy.betweenShiftsSub}</p>
                      </div>

                      <div className="grid grid-cols-1 gap-4">
                        {filteredShiftedViews.map((item) => {
                          const isChecked = selectedVoice.has(item.id);
                          const quoteOpen = expandedVoiceQuoteIds.has(item.id);
                          const steps = item.trail && item.trail.length > 0
                            ? [...item.trail].reverse()
                            : item.previous
                              ? [{ quote: item.previous }]
                              : [];
                          const versionCount = (item.trail?.length ?? (item.previous ? 1 : 0)) + 1;

                          return (
                            <article
                              key={item.id}
                              className={`rounded-2xl border p-5 transition-colors sm:p-6 ${
                                isChecked
                                  ? "border-[#c89682] bg-[#f8efe8]"
                                  : "border-[#dfd4c6] bg-[#fffdf8] shadow-[0_2px_14px_rgba(72,56,42,0.03)]"
                              }`}
                            >
                              <div className="flex items-start gap-3.5">
                                {renderSelectCheckbox(isChecked, () => toggleVoiceSelect(item.id), item.topic)}
                                <div className="min-w-0 flex-1">
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <div className="flex flex-wrap items-center gap-2">
                                      <span className="font-serif text-lg font-medium text-[#282621]">
                                        {item.topic}
                                      </span>
                                      {versionCount > 1 && (
                                        <span className="rounded-full bg-[#f5e7df] px-2.5 py-0.5 text-[11px] font-medium tabular-nums text-[#8f3f2f]">
                                          {isZh ? `${versionCount} 次演变` : `${versionCount} shifts`}
                                        </span>
                                      )}
                                    </div>
                                    <span className="text-xs tabular-nums text-[#8a8074]">
                                      {formatDate(item.at, false, locale)}
                                    </span>
                                  </div>

                                  {/* Visual 3-Node Evolution Timeline */}
                                  <ol className="relative mt-4 space-y-3.5 border-l border-[#dcc7b8] pl-5">
                                    {steps.map((step, idx) => (
                                      <li key={`${item.id}-earlier-${idx}`} className="relative">
                                        <span
                                          aria-hidden="true"
                                          className="absolute -left-[24.5px] top-1.5 h-2.5 w-2.5 rounded-full border border-[#b79d8c] bg-[#fffdf8]"
                                        />
                                        <p className="text-[11px] font-medium text-[#85796d]">
                                          {copy.voicePrevious}
                                          {"at" in step && step.at ? ` · ${formatDate(step.at, false, locale)}` : ""}
                                        </p>
                                        <p className="mt-0.5 text-sm leading-6 text-[#6b6258] [text-wrap:pretty]">
                                          “{step.quote}”
                                        </p>
                                      </li>
                                    ))}

                                    {item.reason && (
                                      <li className="relative">
                                        <span
                                          aria-hidden="true"
                                          className="absolute -left-[24.5px] top-3 h-2.5 w-2.5 rotate-45 border border-[#b6664e] bg-[#f7e2d7]"
                                        />
                                        <div className="rounded-xl border border-[#ead3c5] bg-[#fbf2ec] px-3.5 py-2.5">
                                          <p className="flex items-center gap-1.5 text-[11px] font-semibold text-[#8c412f]">
                                            <Quote className="h-3 w-3 shrink-0" aria-hidden="true" />
                                            <span>
                                              {item.by === "user"
                                                ? copy.voiceEvidenceUser
                                                : copy.voiceEvidenceAmara}
                                            </span>
                                          </p>
                                          <p className="mt-1 text-sm leading-6 text-[#433730] [text-wrap:pretty]">
                                            “{item.reason}”
                                          </p>
                                        </div>
                                      </li>
                                    )}

                                    <li className="relative">
                                      <span
                                        aria-hidden="true"
                                        className="absolute -left-[24.5px] top-2 h-2.5 w-2.5 rounded-full bg-[#9e4837]"
                                      />
                                      <p className="text-[11px] font-semibold text-[#8f3f2f]">
                                        {copy.narrativeStepNow}
                                      </p>
                                      <p className="mt-0.5 text-[15px] leading-7 text-[#282621] [text-wrap:pretty]">
                                        {firstPersonMemory(item, locale)}
                                      </p>
                                      {(item.principle || item.criterion) && (
                                        <p className="mt-2 inline-block rounded-lg bg-[#f4eee6] px-2.5 py-1 text-xs text-[#64594e]">
                                          {copy.voicePrinciple}：
                                          {item.principle || (item.criterion && copy.voiceCriteria[item.criterion])}
                                        </p>
                                      )}
                                    </li>
                                  </ol>

                                  {quoteOpen && (
                                    <blockquote className="mt-3 rounded-xl border-l-2 border-[#c8a894] bg-[#f8f3ec] px-3.5 py-2.5 text-xs leading-6 text-[#574f45]">
                                      “{item.quote}”
                                    </blockquote>
                                  )}

                                  <div className="mt-3.5 flex flex-wrap items-center justify-between gap-3 pt-1 text-xs text-[#857b70]">
                                    <button
                                      type="button"
                                      onClick={() => toggleVoiceQuoteReveal(item.id)}
                                      className="hover:text-[#282621] hover:underline hover:underline-offset-4"
                                    >
                                      {quoteOpen
                                        ? isZh
                                          ? "收起原话"
                                          : "Hide quote"
                                        : copy.voiceSpeakerAmara}
                                    </button>
                                    {!organizeMode && (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setExcludeVoiceTurn(false);
                                          setDeletingVoice(item);
                                        }}
                                        className="text-[#8a7d70] transition-colors hover:text-[#9e4837]"
                                      >
                                        {copy.delete}
                                      </button>
                                    )}
                                  </div>
                                </div>
                              </div>
                            </article>
                          );
                        })}
                      </div>
                    </section>
                  )}

                  {/* Block B: Shared Shorthand & Pacts (专属默契与约定) */}
                  {filteredSharedBonds.length > 0 && (
                    <section aria-labelledby="between-bonds-heading" className="space-y-4">
                      <div>
                        <h2 id="between-bonds-heading" className="font-serif text-2xl text-[#282621]">
                          {copy.betweenBondsTitle}
                        </h2>
                        <p className="mt-1 text-xs leading-6 text-[#6e685f]">{copy.betweenBondsSub}</p>
                      </div>

                      <div className="overflow-hidden rounded-2xl border border-[#e2d8ca] bg-[#fffdf8] shadow-[0_2px_12px_rgba(72,56,42,0.03)]">
                        <ul className="divide-y divide-[#eee6db]">
                          {filteredSharedBonds.map((item) => {
                            const isChecked = selectedVoice.has(item.id);
                            const quoteOpen = expandedVoiceQuoteIds.has(item.id);
                            return (
                              <li
                                key={item.id}
                                className={`px-5 py-4.5 transition-colors sm:px-6 ${
                                  isChecked ? "bg-[#f8efe8]" : ""
                                }`}
                              >
                                <div className="flex items-start gap-3.5">
                                  {renderSelectCheckbox(isChecked, () => toggleVoiceSelect(item.id), item.topic)}
                                  <div className="min-w-0 flex-1">
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                      <span className="inline-flex items-center rounded-full bg-[#f4ece2] px-2.5 py-0.5 text-xs font-medium text-[#695649]">
                                        {item.topic}
                                      </span>
                                      <span className="text-xs tabular-nums text-[#8a8074]">
                                        {formatDate(item.at, false, locale)}
                                      </span>
                                    </div>
                                    <p className="mt-2 break-words text-[15px] leading-7 text-[#2f2b25] [text-wrap:pretty]">
                                      {firstPersonMemory(item, locale)}
                                    </p>

                                    {quoteOpen && (
                                      <blockquote className="mt-2.5 rounded-xl border-l-2 border-[#c8a894] bg-[#f8f3ec] px-3.5 py-2 text-xs leading-6 text-[#574f45]">
                                        “{item.quote}”
                                      </blockquote>
                                    )}

                                    {renderVoiceInlineEditor(item)}

                                    <div className="mt-2.5 flex flex-wrap items-center justify-between gap-3 text-xs text-[#857b70]">
                                      <div className="flex flex-wrap items-center gap-3.5">
                                        <button
                                          type="button"
                                          onClick={() => toggleVoiceQuoteReveal(item.id)}
                                          className="hover:text-[#282621] hover:underline hover:underline-offset-4"
                                        >
                                          {quoteOpen
                                            ? isZh
                                              ? "收起原话"
                                              : "Hide quote"
                                            : item.speaker === "user"
                                              ? copy.voiceSpeakerUser
                                              : copy.voiceSpeakerAmara}
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setEditingVoice(item);
                                            setVoiceDraft(item.quote);
                                            setVoiceEditExcludeTurn(false);
                                          }}
                                          className="hover:text-[#282621] hover:underline hover:underline-offset-4"
                                        >
                                          {copy.voiceEditLabel}
                                        </button>
                                      </div>
                                      {!organizeMode && (
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setExcludeVoiceTurn(false);
                                            setDeletingVoice(item);
                                          }}
                                          className="text-[#8a7d70] transition-colors hover:text-[#9e4837]"
                                        >
                                          {copy.delete}
                                        </button>
                                      )}
                                    </div>
                                  </div>
                                </div>
                              </li>
                            );
                          })}
                        </ul>
                      </div>
                    </section>
                  )}
                </>
              )}
            </div>
          )}

          {/* =================================================================
              CHAPTER 2: 关于你 (About You — Unified Chat Excerpts + Saved Notes)
              ================================================================= */}
          {tab === "about" && (
            <div className="space-y-6">
              <div className="space-y-3">
                <p className="text-xs leading-6 text-[#6e685f]">{copy.aboutUnifiedSub}</p>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setActiveCategory("all")}
                    className={`inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3.5 text-xs font-medium transition-colors ${
                      activeCategory === "all"
                        ? "border-[#9e4837] bg-[#9e4837] text-white"
                        : "border-[#d8cfc2] bg-[#fffdf8] text-[#5c564e] hover:border-[#b9917f]"
                    }`}
                  >
                    <span>{copy.allCategories}</span>
                    <span className="tabular-nums opacity-80">{filteredUnifiedAboutEntries.length}</span>
                  </button>
                  {aboutGroups.map((group) => {
                    const active = activeCategory === group.id;
                    return (
                      <button
                        key={group.id}
                        type="button"
                        onClick={() => setActiveCategory(group.id)}
                        className={`inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3.5 text-xs font-medium transition-colors ${
                          active
                            ? "border-[#9e4837] bg-[#9e4837] text-white"
                            : "border-[#d8cfc2] bg-[#fffdf8] text-[#5c564e] hover:border-[#b9917f]"
                        }`}
                      >
                        <span>{group.meta[locale].shortTitle}</span>
                        <span className="tabular-nums opacity-80">{group.items.length}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {filteredUnifiedAboutEntries.length === 0 ? (
                <div className="rounded-2xl border border-[#e3d9cc] bg-[#fffdf8] px-6 py-12 text-center">
                  <Sparkles className="mx-auto h-6 w-6 text-[#a98a78]" strokeWidth={1.5} aria-hidden="true" />
                  <h2 className="mt-4 font-serif text-2xl text-[#282621]">
                    {normalizedQuery ? copy.voiceNoMatch : copy.emptyTitle}
                  </h2>
                  <p className="mx-auto mt-2 max-w-md text-sm leading-7 text-[#6e685f]">
                    {normalizedQuery
                      ? isZh
                        ? "没有匹配的记录，试试其他关键词。"
                        : "No matching details found."
                      : copy.emptyBody}
                  </p>
                  {!normalizedQuery && (
                    <button
                      type="button"
                      onClick={() => openAddFor(activeCategory === "all" ? "care" : activeCategory)}
                      className="mt-5 inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-[#9e4837] px-4 text-xs font-semibold text-white hover:bg-[#833a2c]"
                    >
                      <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{copy.addButton}</span>
                    </button>
                  )}
                </div>
              ) : (
                <div className="space-y-6">
                  {visibleAboutGroups.map((group) => {
                    const Icon = categoryIcons[group.id];
                    const meta = group.meta[locale];
                    return (
                      <section
                        key={group.id}
                        aria-labelledby={`cat-${group.id}`}
                        className="overflow-hidden rounded-2xl border border-[#e2d8ca] bg-[#fffdf8] shadow-[0_2px_12px_rgba(72,56,42,0.03)]"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#ece3d8] bg-[#f7f1e9] px-5 py-4 sm:px-6">
                          <div className="max-w-2xl">
                            <div className="flex flex-wrap items-center gap-2">
                              <Icon className="h-4 w-4 text-[#a34f3d]" strokeWidth={1.6} aria-hidden="true" />
                              <h2 id={`cat-${group.id}`} className="font-serif text-xl text-[#282621] sm:text-2xl">
                                {meta.title}
                              </h2>
                              <span className="text-xs tabular-nums text-[#817a70]">({group.items.length})</span>
                              {group.id === "care" && (
                                <span className="rounded-full border border-[#d4aa98] bg-[#faece5] px-2.5 py-0.5 text-[11px] font-medium text-[#8a3c2d]">
                                  {copy.careActiveBadge}
                                </span>
                              )}
                            </div>
                            <p className="mt-1 text-xs leading-6 text-[#6e685f]">{meta.subtitle}</p>
                          </div>
                          <button
                            type="button"
                            onClick={() => openAddFor(group.id)}
                            className="inline-flex min-h-9 shrink-0 items-center gap-1 rounded-full border border-[#d5c6b7] bg-[#fffdf8] px-3.5 text-xs font-medium text-[#813d30] transition-colors hover:border-[#a34f3d] hover:bg-[#faece5]"
                          >
                            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>{copy.addInSection}</span>
                          </button>
                        </div>

                        {group.items.length === 0 ? (
                          <p className="px-5 py-6 text-sm text-[#817a70] sm:px-6">{copy.emptyCategory}</p>
                        ) : (
                          <ul className="divide-y divide-[#eee6db]">
                            {group.items.map((entry) => {
                              if (entry.kind === "voice") {
                                const item = entry.voice;
                                const isChecked = selectedVoice.has(item.id);
                                const quoteOpen = expandedVoiceQuoteIds.has(item.id);
                                return (
                                  <li
                                    key={entry.key}
                                    className={`px-5 py-4.5 transition-colors sm:px-6 ${
                                      isChecked ? "bg-[#f8efe8]" : ""
                                    }`}
                                  >
                                    <div className="flex items-start gap-3.5">
                                      {renderSelectCheckbox(isChecked, () => toggleVoiceSelect(item.id), entry.displayText)}
                                      <div className="min-w-0 flex-1">
                                        <p className="break-words text-[15px] leading-7 text-[#2f2b25] [text-wrap:pretty]">
                                          {entry.displayText}
                                        </p>

                                        {quoteOpen && (
                                          <blockquote className="mt-2.5 rounded-xl border-l-2 border-[#c8a894] bg-[#f8f3ec] px-3.5 py-2 text-xs leading-6 text-[#574f45]">
                                            “{item.quote}”
                                          </blockquote>
                                        )}

                                        {renderVoiceInlineEditor(item)}

                                        <div className="mt-2 flex flex-wrap items-center justify-between gap-3 text-xs text-[#857b70]">
                                          <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1">
                                            <span className="rounded-md bg-[#f3ede4] px-2 py-0.5 text-[11px] text-[#6d6257]">
                                              {copy.sourceFromVoice}
                                            </span>
                                            <span className="tabular-nums">{formatDate(item.at, false, locale)}</span>
                                            {data?.memoryEnabled && !item.webRecall && (
                                              <span>
                                                {isZh ? "仅原会话可用" : "Original conversation only"}
                                              </span>
                                            )}
                                            <button
                                              type="button"
                                              onClick={() => toggleVoiceQuoteReveal(item.id)}
                                              className="hover:text-[#282621] hover:underline hover:underline-offset-4"
                                            >
                                              {quoteOpen
                                                ? isZh
                                                  ? "收起原话"
                                                  : "Hide quote"
                                                : copy.voiceSpeakerUser}
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() => {
                                                setEditingVoice(item);
                                                setVoiceDraft(item.quote);
                                                setVoiceEditExcludeTurn(false);
                                              }}
                                              className="hover:text-[#282621] hover:underline hover:underline-offset-4"
                                            >
                                              {copy.voiceEditLabel}
                                            </button>
                                            {isPremium && item.speaker === "user" && (
                                              <button
                                                type="button"
                                                disabled={pinningVoiceId === item.id}
                                                onClick={() => void pinVoiceMemory(item)}
                                                className="inline-flex items-center gap-1 text-[#8a4736] hover:underline hover:underline-offset-4 disabled:opacity-50"
                                              >
                                                <Pin className="h-3 w-3" aria-hidden="true" />
                                                <span>{copy.voicePinLabel}</span>
                                              </button>
                                            )}
                                          </div>
                                          {!organizeMode && (
                                            <button
                                              type="button"
                                              onClick={() => {
                                                setExcludeVoiceTurn(false);
                                                setDeletingVoice(item);
                                              }}
                                              className="text-[#8a7d70] transition-colors hover:text-[#9e4837]"
                                            >
                                              {copy.delete}
                                            </button>
                                          )}
                                        </div>
                                      </div>
                                    </div>
                                  </li>
                                );
                              }

                              const memory = entry.note;
                              const isChecked = selectedNotes.has(memory.id);
                              const provenanceBadge =
                                memory.provenance === "user_edit"
                                  ? copy.sourceFromManual
                                  : memory.record_type === "profile"
                                    ? copy.sourceFromProfile
                                    : copy.sourceFromVoice;

                              return (
                                <li
                                  key={entry.key}
                                  className={`px-5 py-4.5 transition-colors sm:px-6 ${
                                    isChecked ? "bg-[#f8efe8]" : ""
                                  }`}
                                >
                                  <div className="flex items-start gap-3.5">
                                    {renderSelectCheckbox(isChecked, () => toggleNoteSelect(memory.id), entry.displayText)}
                                    <div className="min-w-0 flex-1">
                                      <p className="break-words text-[15px] leading-7 text-[#2f2b25] [text-wrap:pretty]">
                                        {memory.is_pinned && (
                                          <span className="mr-2 inline-flex items-center gap-1 rounded-full border border-[#d6b296] bg-[#faf0e6] px-2 py-0.5 align-middle text-[11px] font-medium text-[#8c412f]">
                                            <Pin className="h-3 w-3" aria-hidden="true" />
                                            <span>{isZh ? "核心置顶" : "Pinned"}</span>
                                          </span>
                                        )}
                                        {entry.displayText}
                                      </p>

                                      {evidence?.id === memory.id && (
                                        <blockquote className="mt-2.5 rounded-xl border-l-2 border-[#c8a894] bg-[#f8f3ec] px-3.5 py-2 text-xs leading-6 text-[#4f4940]">
                                          {evidence.text}
                                          {evidence.history.length > 0 && (
                                            <ol className="mt-1.5 space-y-1 text-xs text-[#756f66]">
                                              {evidence.history.map((v) => (
                                                <li key={v.revision}>
                                                  {isZh ? "旧版本" : "Previous version"} {v.revision} · {v.summary}
                                                </li>
                                              ))}
                                            </ol>
                                          )}
                                        </blockquote>
                                      )}

                                      {editingNote?.id === memory.id && (
                                        <form
                                          className="mt-3 space-y-2.5 rounded-xl border border-[#d9cbbd] bg-[#fbf7ef] p-3.5"
                                          onSubmit={(event) => {
                                            event.preventDefault();
                                            void saveNoteCorrection();
                                          }}
                                        >
                                          <textarea
                                            aria-label={isZh ? "纠正后的记忆" : "Corrected preference"}
                                            maxLength={1000}
                                            rows={2}
                                            required
                                            value={noteDraft}
                                            onChange={(event) => setNoteDraft(event.target.value)}
                                            className="block w-full rounded-lg border border-[#cfc5b7] bg-white p-2.5 text-sm leading-6 text-[#282621] outline-none focus:border-[#a34f3d]"
                                          />
                                          <div className="flex items-center gap-3 text-xs">
                                            <button
                                              type="submit"
                                              disabled={noteSaving || !noteDraft.trim()}
                                              className="rounded-lg bg-[#9e4837] px-3.5 py-1.5 font-semibold text-white transition-transform active:scale-[0.96] disabled:opacity-45"
                                            >
                                              {isZh ? "保存" : "Save"}
                                            </button>
                                            <button
                                              type="button"
                                              disabled={noteSaving}
                                              onClick={() => setEditingNote(null)}
                                              className="px-2 py-1.5 text-[#6e685f] hover:text-[#282621]"
                                            >
                                              {isZh ? "取消" : "Cancel"}
                                            </button>
                                          </div>
                                        </form>
                                      )}

                                      <div className="mt-2 flex flex-wrap items-center justify-between gap-3 text-xs text-[#857b70]">
                                        <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1">
                                          <span className="rounded-md bg-[#f3ede4] px-2 py-0.5 text-[11px] text-[#6d6257]">
                                            {provenanceBadge}
                                          </span>
                                          <span className="tabular-nums">
                                            {formatDate(memory.updated_at || memory.created_at, false, locale)}
                                          </span>
                                          {data?.memoryEnabled && memory.webRecall === false && (
                                            <span>
                                              {isZh ? "仅供查看" : "View only"}
                                            </span>
                                          )}
                                          {(memory.source_message_id || (memory.revision || 1) > 1) && (
                                            <button
                                              type="button"
                                              onClick={() => void showNoteSource(memory)}
                                              className="hover:text-[#282621] hover:underline hover:underline-offset-4"
                                            >
                                              {evidence?.id === memory.id
                                                ? isZh
                                                  ? "收起来源"
                                                  : "Hide source"
                                                : isZh
                                                  ? "来源与版本"
                                                  : "Source & history"}
                                            </button>
                                          )}
                                          <button
                                            type="button"
                                            onClick={() => {
                                              setEditingNote(memory);
                                              setNoteDraft(memory.summary);
                                            }}
                                            className="hover:text-[#282621] hover:underline hover:underline-offset-4"
                                          >
                                            {isZh ? "纠正" : "Edit"}
                                          </button>
                                          {isPremium && memory.record_type !== "profile" && (
                                            <button
                                              type="button"
                                              disabled={pinningNoteId === memory.id}
                                              onClick={() => void togglePinNote(memory)}
                                              className="inline-flex items-center gap-1 text-[#8a4736] hover:underline hover:underline-offset-4 disabled:opacity-50"
                                            >
                                              <Pin className="h-3 w-3" aria-hidden="true" />
                                              <span>
                                                {memory.is_pinned
                                                  ? isZh
                                                    ? "取消置顶"
                                                    : "Unpin"
                                                  : copy.voicePinLabel}
                                              </span>
                                            </button>
                                          )}
                                        </div>
                                        {!organizeMode && (
                                          <button
                                            type="button"
                                            onClick={() => setDeletingNote(memory)}
                                            className="text-[#8a7d70] transition-colors hover:text-[#9e4837]"
                                          >
                                            {copy.delete}
                                          </button>
                                        )}
                                      </div>
                                    </div>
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
              )}
            </div>
          )}

          {/* =================================================================
              CHAPTER 3: 她的脉络 (Her Mind — Stance, Public Arc & Monologues)
              ================================================================= */}
          {tab === "mind" && (
            <div className="space-y-8">
              {/* Section 1: Amavey's Held Views, Curiosities & Plans in this Session */}
              {filteredAmaraMind.length > 0 && (
                <section
                  aria-labelledby="mind-held-heading"
                  className="overflow-hidden rounded-2xl border border-[#e2d8ca] bg-[#fffdf8] shadow-[0_2px_12px_rgba(72,56,42,0.03)]"
                >
                  <div className="border-b border-[#ece3d8] bg-[#f7f1e9] px-5 py-4 sm:px-6">
                    <h2 id="mind-held-heading" className="font-serif text-2xl text-[#282621]">
                      {copy.mindHeldTitle}
                    </h2>
                    <p className="mt-1 text-xs leading-6 text-[#6e685f]">{copy.mindHeldSub}</p>
                  </div>
                  <ul className="divide-y divide-[#eee6db]">
                    {filteredAmaraMind.map((item) => {
                      const isChecked = selectedVoice.has(item.id);
                      const quoteOpen = expandedVoiceQuoteIds.has(item.id);
                      return (
                        <li
                          key={item.id}
                          className={`px-5 py-4.5 transition-colors sm:px-6 ${
                            isChecked ? "bg-[#f8efe8]" : ""
                          }`}
                        >
                          <div className="flex items-start gap-3.5">
                            {renderSelectCheckbox(isChecked, () => toggleVoiceSelect(item.id), item.topic)}
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="rounded-full border border-[#dccfc0] bg-[#f8f2ea] px-2.5 py-0.5 text-[11px] font-medium text-[#755a4b]">
                                    {copy.voiceKindLabels[item.kind]}
                                  </span>
                                  <span className="text-sm font-semibold text-[#282621]">{item.topic}</span>
                                </div>
                                <span className="text-xs tabular-nums text-[#8a8074]">
                                  {formatDate(item.at, false, locale)}
                                </span>
                              </div>
                              <p className="mt-2 break-words text-[15px] leading-7 text-[#2f2b25] [text-wrap:pretty]">
                                {firstPersonMemory(item, locale)}
                              </p>
                              {quoteOpen && (
                                <blockquote className="mt-2.5 rounded-xl border-l-2 border-[#c8a894] bg-[#f8f3ec] px-3.5 py-2 text-xs leading-6 text-[#574f45]">
                                  “{item.quote}”
                                </blockquote>
                              )}
                              <div className="mt-2 flex flex-wrap items-center justify-between gap-3 text-xs text-[#857b70]">
                                <button
                                  type="button"
                                  onClick={() => toggleVoiceQuoteReveal(item.id)}
                                  className="hover:text-[#282621] hover:underline hover:underline-offset-4"
                                >
                                  {quoteOpen ? (isZh ? "收起原话" : "Hide quote") : copy.voiceSpeakerAmara}
                                </button>
                                {!organizeMode && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setExcludeVoiceTurn(false);
                                      setDeletingVoice(item);
                                    }}
                                    className="text-[#8a7d70] transition-colors hover:text-[#9e4837]"
                                  >
                                    {copy.delete}
                                  </button>
                                )}
                              </div>
                            </div>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              )}

              {/* Section 2: Public Self-Narrative Chapters */}
              <section
                aria-labelledby="narrative-title"
                className="rounded-2xl border border-[#dfd3c3] bg-[#fbf7ef] px-5 py-6 sm:px-7"
              >
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <BookOpen className="h-4 w-4 text-[#a34f3d]" strokeWidth={1.6} aria-hidden="true" />
                    <h2 id="narrative-title" className="font-serif text-2xl text-[#382f29]">
                      {copy.narrativeTitle}
                    </h2>
                  </div>
                  <span className="text-xs text-[#756557]">{copy.narrativePublicBadge}</span>
                </div>
                <p className="mt-3 max-w-2xl text-sm leading-7 text-[#574f45] [text-wrap:pretty]">
                  {copy.narrativeIdentity}
                </p>

                {data?.publicArc && (
                  <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-[#e8dfd4] pt-3 text-xs leading-6 text-[#6e574d]">
                    <span className="tabular-nums">
                      {isZh
                        ? `已完成 ${data.publicArc.completedSets} 组公开练习 · 正在写《${data.publicArc.currentTitle}》`
                        : `${data.publicArc.completedSets} public sets finished · working on “${data.publicArc.currentTitle}”`}
                    </span>
                    {data.publicArc.recentShift && (
                      <span className="text-[#574f45]">{data.publicArc.recentShift}</span>
                    )}
                  </div>
                )}

                {filteredNarratives.length > 0 ? (
                  filteredNarratives.map((chapter, i) => (
                    <details key={chapter.tick} open={i === 0} className="mt-3.5 border-t border-[#e8dfd4] pt-3.5">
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
                  ))
                ) : (
                  <p className="mt-3.5 border-t border-[#e8dfd4] pt-3.5 text-sm text-[#6e574d]">
                    {normalizedQuery ? copy.voiceNoMatch : copy.narrativeEmpty}
                  </p>
                )}
              </section>

              {/* Section 3: Monologues (Notes to Myself) */}
              <section
                aria-labelledby="monologue-title"
                className="rounded-2xl border border-[#dfd3c3] bg-[#fbf7ef] px-5 py-6 sm:px-7"
              >
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h2 id="monologue-title" className="font-serif text-2xl text-[#382f29]">
                    {isZh ? "我的独白" : "Notes to myself"}
                  </h2>
                  <span className="text-xs text-[#756557]">
                    {isZh ? "公开创作 · 不使用私人对话" : "Public writing · No private chats"}
                  </span>
                </div>
                {filteredMonologues.length > 0 ? (
                  filteredMonologues.map((item, i) => (
                    <details key={item.tick} open={i === 0} className="mt-3.5 border-t border-[#e8dfd4] pt-3.5">
                      <summary className="cursor-pointer text-sm font-medium text-[#8a3c2d]">
                        {item.title} · {formatDate(item.at, true, locale)}
                      </summary>
                      <div className="mt-3.5 max-w-2xl break-words leading-8 text-[#37332d]">
                        <p className="font-serif text-lg">{item.question}</p>
                        <p className="mt-2.5 border-l-2 border-[#bf9076] pl-4 text-sm leading-7">
                          {item.reply}
                        </p>
                      </div>
                    </details>
                  ))
                ) : (
                  <p className="mt-3.5 text-sm text-[#6e574d]">
                    {normalizedQuery
                      ? copy.voiceNoMatch
                      : isZh
                        ? "我还没有写下第一段独白。"
                        : "I haven’t written my first entry yet."}
                  </p>
                )}
              </section>
            </div>
          )}
        </div>
      )}

      {/* Single Voice Memory Delete Dialog (with optional turn exclusion) */}
      {deletingVoice && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#282621]/45 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="voice-delete-dialog-title"
        >
          <div className="w-full max-w-md rounded-2xl border border-[#d8c7b8] bg-[#fffdf8] p-6 shadow-xl">
            <h2 id="voice-delete-dialog-title" className="font-serif text-2xl text-[#282621]">
              {copy.voiceDeleteTitle}
            </h2>
            <p className="mt-3 whitespace-pre-line text-sm leading-6 text-[#5e584f]">
              {`「${deletingVoice.topic}」${firstPersonMemory(deletingVoice, locale)}\n${copy.voiceDeleteBody}`}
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
                  setExcludeVoiceTurn(false);
                }}
                className="min-h-10 rounded-xl px-4 text-sm text-[#6e685f] hover:text-[#282621]"
              >
                {isZh ? "取消" : "Cancel"}
              </button>
              <button
                type="button"
                disabled={deleteBusy}
                onClick={() =>
                  void executeDeleteBatch({
                    voiceIds: [deletingVoice.id],
                    noteIds: [],
                    shouldExcludeTurn: excludeVoiceTurn,
                  })
                }
                className="min-h-10 rounded-xl bg-[#9e4837] px-5 text-sm font-semibold text-white transition-transform hover:bg-[#833a2c] active:scale-[0.96] disabled:opacity-45"
              >
                {copy.voiceDeleteConfirm}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Single Saved Note Delete Dialog */}
      {deletingNote && (
        <ConfirmDialog
          title={copy.deleteTitle}
          description={`“${firstPersonNote(deletingNote.summary, locale)}”\n${copy.deleteBody}`}
          confirmLabel={copy.deleteConfirm}
          busy={deleteBusy}
          onCancel={() => setDeletingNote(null)}
          onConfirm={() =>
            void executeDeleteBatch({
              voiceIds: [],
              noteIds: [deletingNote.id],
            })
          }
        />
      )}

      {/* Unified Batch Delete Dialog */}
      {bulkDeleteConfirmOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#282621]/45 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="bulk-delete-dialog-title"
        >
          <div className="w-full max-w-md rounded-2xl border border-[#d8c7b8] bg-[#fffdf8] p-6 shadow-xl">
            <h2 id="bulk-delete-dialog-title" className="font-serif text-2xl text-[#282621]">
              {copy.bulkTitle}
            </h2>
            <p className="mt-3 text-sm leading-6 text-[#5e584f]">
              {`${totalSelectedCount} ${copy.selected}。${
                selectedNotes.size > 0 ? copy.bulkBody : copy.voiceBulkDeleteBody
              }`}
            </p>
            {selectedVoice.size > 0 && (
              <label className="mt-4 flex cursor-pointer items-start gap-2.5 border-t border-[#ebe3d8] pt-3.5 text-xs leading-5 text-[#574f45]">
                <input
                  type="checkbox"
                  checked={excludeVoiceTurn}
                  onChange={(event) => setExcludeVoiceTurn(event.target.checked)}
                  className="mt-0.5 h-4 w-4 shrink-0 accent-[#9e4837]"
                />
                <span>{copy.voiceExcludeTurnLabel}</span>
              </label>
            )}
            <div className="mt-6 flex justify-end gap-3">
              <button
                type="button"
                disabled={deleteBusy}
                onClick={() => {
                  setBulkDeleteConfirmOpen(false);
                  setExcludeVoiceTurn(false);
                }}
                className="min-h-10 rounded-xl px-4 text-sm text-[#6e685f] hover:text-[#282621]"
              >
                {isZh ? "取消" : "Cancel"}
              </button>
              <button
                type="button"
                disabled={deleteBusy}
                onClick={() =>
                  void executeDeleteBatch({
                    voiceIds: Array.from(selectedVoice),
                    noteIds: Array.from(selectedNotes),
                    shouldExcludeTurn: excludeVoiceTurn,
                  })
                }
                className="min-h-10 rounded-xl bg-[#9e4837] px-5 text-sm font-semibold text-white transition-transform hover:bg-[#833a2c] active:scale-[0.96] disabled:opacity-45"
              >
                {copy.bulkConfirm}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
