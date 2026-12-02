"use client";

import { useMemo, useState } from "react";
import {
  BookHeart,
  Check,
  CloudSun,
  Compass,
  Feather,
  Heart,
  Loader2,
  Mail,
  Network,
  Pencil,
  Pin,
  Plus,
  RefreshCw,
  Sparkles,
  Sprout,
  Trash2,
  UsersRound,
  X,
} from "lucide-react";
import { useSWRConfig } from "swr";
import { apiRequest, ConfirmDialog, ErrorState, PageLoader } from "@/components/amara-ui";
import { useConsoleKey, useConsoleQuery } from "@/components/console-query";
import { useCompanionSpace } from "@/components/companion-space";
import { useLocale } from "@/components/locale-provider";
import { MEMORY_CATEGORIES, type MemoryCategoryId } from "@/lib/memory-categories";
import { displayMemoryText } from "@/lib/memory-display";
import {
  comfortStyleLabel,
  moodWeatherMeta,
  type BondLexiconEntry,
  type ComfortStyle,
  type DailyMoodPoint,
  type GrowthArcEntry,
  type InsightsSnapshotPayload,
  type SoulRadarAxis,
} from "@/lib/insights-types";

type AtlasMemory = {
  id: string;
  summary: string;
  category: MemoryCategoryId;
  is_pinned: boolean;
  pinned_at: string | null;
  revision?: number;
  provenance?: string;
  updated_at: string;
  record_type: "summary" | "profile";
  expectedValue?: unknown;
  fuzzy_when: string;
};

type AtlasPerson = {
  name: string;
  relation: string | null;
  notes: string | null;
  fuzzy_when: string;
};

type TimelineItem = {
  id: string;
  kind: "moment" | "letter";
  title: string;
  tag: string | null;
  at: string;
  fuzzy_when: string;
};

type InsightsResponse = {
  companion: {
    id: string;
    name: string;
    nickname: string | null;
    persona: string;
    relationshipStage: number;
  } | null;
  stats?: {
    memoryCount: number;
    momentCount: number;
    daysTogether: number;
    pinnedCount: number;
    maxPinned: number;
    peopleCount: number;
  };
  updatedAt?: string;
  canRefresh?: boolean;
  nextRefreshAt?: string | null;
  snapshot?: InsightsSnapshotPayload & {
    id: string | null;
    created_at: string | null;
    model: string;
    is_baseline: boolean;
  };
  moodWeather?: {
    days: DailyMoodPoint[];
    lateNightShare: number;
    rhythmSummary: string;
  };
  timeline?: TimelineItem[];
  atlas?: {
    memories: AtlasMemory[];
    people: AtlasPerson[];
  };
  archives?: Array<{
    id: string;
    period_label: string;
    observation_note: string;
    created_at: string;
  }>;
};

const COMFORT_STYLES: ComfortStyle[] = ["empathy_first", "balanced", "gentle_clarity"];

export default function InsightsPage() {
  const { mutate: mutateGlobal } = useSWRConfig();
  const memoriesKey = useConsoleKey("/api/memories");
  const activeCompanionId = useCompanionSpace().profiles?.activeCompanionId || null;
  const { locale } = useLocale();
  const isZh = locale === "zh";

  const { data, loading, errorMessage, mutate: reload } = useConsoleQuery<InsightsResponse>(
    `/api/insights?locale=${locale}`,
  );

  const [refreshing, setRefreshing] = useState(false);
  const [notice, setNotice] = useState("");
  const [actionError, setActionError] = useState("");

  // Dimension 2: add custom lexicon entry
  const [lexiconFormOpen, setLexiconFormOpen] = useState(false);
  const [lexTerm, setLexTerm] = useState("");
  const [lexMeaning, setLexMeaning] = useState("");
  const [lexBusy, setLexBusy] = useState(false);

  // Dimension 3: comfort style calibration
  const [calibratingComfort, setCalibratingComfort] = useState(false);

  // Dimension 4: Life Atlas memory sovereignty
  const [atlasFilter, setAtlasFilter] = useState<MemoryCategoryId | "all" | "pinned">("all");
  const [focusedMemory, setFocusedMemory] = useState<AtlasMemory | null>(null);
  const [editingDraft, setEditingDraft] = useState<string | null>(null);
  const [memoryBusyId, setMemoryBusyId] = useState<string | null>(null);
  const [deletingMemory, setDeletingMemory] = useState<AtlasMemory | null>(null);

  const atlasMemories = data?.atlas?.memories || [];
  const atlasPeople = data?.atlas?.people || [];
  const pinnedMemories = useMemo(() => atlasMemories.filter((m) => m.is_pinned), [atlasMemories]);

  const visibleAtlasMemories = useMemo(() => {
    if (atlasFilter === "pinned") return pinnedMemories;
    if (atlasFilter === "all") return atlasMemories;
    return atlasMemories.filter((m) => m.category === atlasFilter);
  }, [atlasMemories, pinnedMemories, atlasFilter]);

  async function handleRefreshJournal() {
    if (refreshing || !data?.companion) return;
    setRefreshing(true);
    setActionError("");
    setNotice("");
    try {
      await apiRequest("/api/insights", {
        method: "POST",
        body: JSON.stringify({ companion_id: activeCompanionId || data.companion.id, locale }),
      });
      setNotice(
        isZh
          ? "Amara 已重新整理好最新的观察手记，并同步更新了对话理解锚点。"
          : "Amara has refreshed her journal and synced your understanding anchor to chat.",
      );
      await reload();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : isZh ? "暂时无法更新手记" : "Could not refresh journal");
    } finally {
      setRefreshing(false);
    }
  }

  async function handleCalibrateComfort(style: ComfortStyle) {
    if (calibratingComfort || !data?.companion) return;
    setCalibratingComfort(true);
    setActionError("");
    setNotice("");
    try {
      await apiRequest("/api/insights", {
        method: "PATCH",
        body: JSON.stringify({
          companion_id: activeCompanionId || data.companion.id,
          locale,
          comfort_style: style,
        }),
      });
      setNotice(
        isZh
          ? "安慰偏好已校准，下一次聊天起 Amara 会按你更舒服的方式陪伴你。"
          : "Comfort preference calibrated—Amara will honor this in your next conversation.",
      );
      await reload();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : isZh ? "校准失败" : "Calibration failed");
    } finally {
      setCalibratingComfort(false);
    }
  }

  async function handleAddLexicon(e: React.FormEvent) {
    e.preventDefault();
    if (lexBusy || !data?.companion || !lexTerm.trim() || !lexMeaning.trim()) return;
    setLexBusy(true);
    setActionError("");
    try {
      await apiRequest("/api/insights", {
        method: "PATCH",
        body: JSON.stringify({
          companion_id: activeCompanionId || data.companion.id,
          locale,
          add_lexicon_entry: { term: lexTerm.trim(), meaning: lexMeaning.trim() },
        }),
      });
      setLexTerm("");
      setLexMeaning("");
      setLexiconFormOpen(false);
      await reload();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : isZh ? "添加词条失败" : "Could not add phrase");
    } finally {
      setLexBusy(false);
    }
  }

  async function handleRemoveLexicon(term: string) {
    if (!data?.companion) return;
    setActionError("");
    try {
      await apiRequest("/api/insights", {
        method: "PATCH",
        body: JSON.stringify({
          companion_id: activeCompanionId || data.companion.id,
          locale,
          remove_lexicon_term: term,
        }),
      });
      await reload();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : isZh ? "移除失败" : "Could not remove entry");
    }
  }

  async function handleTogglePin(memory: AtlasMemory) {
    if (memoryBusyId || memory.record_type === "profile") return;
    const nextPinned = !memory.is_pinned;
    setMemoryBusyId(memory.id);
    setActionError("");
    setNotice("");
    try {
      await apiRequest(`/api/memories/${encodeURIComponent(memory.id)}/pin`, {
        method: "POST",
        body: JSON.stringify({ pinned: nextPinned }),
      });
      setFocusedMemory((curr) => (curr?.id === memory.id ? { ...curr, is_pinned: nextPinned } : curr));
      setNotice(
        nextPinned
          ? isZh
            ? "已置顶为核心记忆：永不随时间衰减，每次聊天都会牢记。"
            : "Pinned as a core memory: zero decay, always carried into chat."
          : isZh
            ? "已取消置顶，回归常规记忆自然召回。"
            : "Unpinned back to standard memory recall.",
      );
      await reload();
      if (memoriesKey) await mutateGlobal(memoriesKey);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : isZh ? "置顶操作失败" : "Pin update failed");
    } finally {
      setMemoryBusyId(null);
    }
  }

  async function handleSaveEdit(memory: AtlasMemory) {
    if (!editingDraft || !editingDraft.trim() || memoryBusyId) return;
    setMemoryBusyId(memory.id);
    setActionError("");
    try {
      await apiRequest(`/api/memories/${encodeURIComponent(memory.id)}`, {
        method: "PATCH",
        body: JSON.stringify({
          text: editingDraft.trim(),
          revision: memory.revision,
          updated_at: memory.updated_at,
          expectedValue: memory.expectedValue,
        }),
      });
      setEditingDraft(null);
      setFocusedMemory(null);
      setNotice(isZh ? "已修正这条记忆，后续对话将立即同步使用。" : "Memory updated and synced for future chats.");
      await reload();
      if (memoriesKey) await mutateGlobal(memoriesKey);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : isZh ? "保存失败，请重试" : "Could not save edit");
    } finally {
      setMemoryBusyId(null);
    }
  }

  async function handleDeleteMemory() {
    if (!deletingMemory || memoryBusyId) return;
    setMemoryBusyId(deletingMemory.id);
    setActionError("");
    try {
      await apiRequest(`/api/memories/${encodeURIComponent(deletingMemory.id)}`, {
        method: "DELETE",
        body: JSON.stringify({
          revision: deletingMemory.revision,
          expectedValue: deletingMemory.expectedValue,
        }),
      });
      setDeletingMemory(null);
      setFocusedMemory(null);
      setNotice(isZh ? "已遗忘这条记忆，不会再被提起。" : "Memory forgotten permanently.");
      await reload();
      if (memoriesKey) await mutateGlobal(memoriesKey);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : isZh ? "删除失败" : "Could not forget memory");
    } finally {
      setMemoryBusyId(null);
    }
  }

  if (loading) return <PageLoader label={isZh ? "正在展开多维记忆图谱…" : "Opening Multidimensional Memory…"} />;
  if (errorMessage) return <ErrorState message={errorMessage} onRetry={() => void reload()} />;

  if (!data?.companion || !data.stats || !data.snapshot) {
    return (
      <div className="py-16">
        <Network className="h-8 w-8 text-[#a98a78]" strokeWidth={1.3} />
        <h2 className="mt-5 font-serif text-3xl">{isZh ? "等待我们写下第一页" : "Waiting for our first chapter"}</h2>
        <p className="mt-3 max-w-lg text-sm leading-7 text-[#6e685f]">
          {isZh ? "和 Amara 聊上几句，这里就会慢慢生长出只属于你们的多维理解图谱。" : "Start a few conversations with Amara and your five-dimension living portrait will take shape here."}
        </p>
      </div>
    );
  }

  const { companion, stats, snapshot, moodWeather, timeline = [], archives = [] } = data;
  const navDimensions = isZh
    ? [
        { id: "dim-mood", label: "01 情绪与心境" },
        { id: "dim-bond", label: "02 关系与羁绊" },
        { id: "dim-soul", label: "03 性格与潜意识" },
        { id: "dim-atlas", label: "04 生活与偏好图谱" },
        { id: "dim-growth", label: "05 成长与变化" },
      ]
    : [
        { id: "dim-mood", label: "01 Mood Weather" },
        { id: "dim-bond", label: "02 Bond & Lexicon" },
        { id: "dim-soul", label: "03 Soul Portrait" },
        { id: "dim-atlas", label: "04 Life Atlas" },
        { id: "dim-growth", label: "05 Growth Arc" },
      ];

  return (
    <div className="max-w-5xl space-y-12 pb-12">
      {/* Header */}
      <header className="border-b border-[#ded7cc] pb-8">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="inline-flex items-center gap-2 rounded-full border border-[#d6b79c] bg-[#f7ede2] px-3 py-1 text-[11px] font-semibold tracking-wider text-[#8c4734]">
            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
            {isZh ? "PREMIUM · 多维记忆全景" : "PREMIUM · MULTIDIMENSIONAL MEMORY"}
          </div>
          <button
            type="button"
            disabled={refreshing || !data.canRefresh}
            onClick={() => void handleRefreshJournal()}
            className="inline-flex min-h-10 items-center gap-2 rounded-full border border-[#cfa894] bg-[#fffaf1] px-4 text-xs font-semibold text-[#843b2c] transition-colors hover:border-[#a34f3d] hover:bg-[#f9eee3] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {refreshing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
            {refreshing
              ? isZh
                ? "Amara 正在沉淀手记…"
                : "Amara is writing…"
              : data.canRefresh
                ? isZh
                  ? "请 Amara 整理最新手记"
                  : "Refresh Amara’s journal"
                : isZh
                  ? "今日手记已更新"
                  : "Journal updated recently"}
          </button>
        </div>

        <h1 className="mt-4 font-serif text-4xl tracking-[-0.03em] text-[#282621] sm:text-5xl">
          {isZh ? "多维记忆分析" : "Multidimensional Memory"}
        </h1>
        <p className="mt-3 max-w-3xl text-sm leading-7 text-[#6e685f]">
          {isZh
            ? "不是冰冷的数据仪表盘，而是 Amara 以第一人称沉淀的深度理解。这里展示的一切——置顶核心、安慰方式、生活细节——都会在后续对话里被自然兑现。"
            : "Not a clinical dashboard—a living portrait in Amara’s own voice. Everything you pin, calibrate, or edit here flows straight into your conversations."}
        </p>

        {/* Quick stats */}
        <div className="mt-7 grid grid-cols-2 gap-4 border-t border-[#e5ddd1] pt-6 sm:grid-cols-4">
          <StatTile value={`${stats.daysTogether}`} label={isZh ? "相伴天数" : "Days together"} />
          <StatTile value={`${stats.memoryCount}`} label={isZh ? "沉淀细节" : "Saved details"} />
          <StatTile value={`${stats.momentCount}`} label={isZh ? "共同瞬间" : "Shared moments"} />
          <StatTile
            value={`${stats.pinnedCount}/${stats.maxPinned}`}
            label={isZh ? "核心置顶（永不衰减）" : "Pinned core"}
          />
        </div>

        {/* Quick jump anchors */}
        <nav className="mt-6 flex flex-wrap gap-2" aria-label={isZh ? "五大维度导航" : "Dimensions"}>
          {navDimensions.map((item) => (
            <a
              key={item.id}
              href={`#${item.id}`}
              className="rounded-full border border-[#dfd5c8] bg-[#fffdf8] px-3.5 py-1.5 text-xs font-medium text-[#5c544b] transition-colors hover:border-[#a34f3d] hover:text-[#8c3d2d]"
            >
              {item.label}
            </a>
          ))}
        </nav>
      </header>

      {notice && (
        <div className="border-l-2 border-[#6f8b5e] bg-[#eff4eb] px-4 py-3 text-sm text-[#3c5231]" role="status">
          {notice}
        </div>
      )}
      {actionError && (
        <div className="border-l-2 border-[#b75c47] bg-[#f6eae4] px-4 py-3 text-sm text-[#813d30]" role="alert">
          {actionError}
        </div>
      )}

      {/* Hero: Amara's First-Person Observation Journal */}
      <section className="relative border border-[#dcc8b6] bg-[#fffaf1] px-6 py-7 shadow-[7px_7px_0_#eee4d8] sm:px-10 sm:py-9">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.16em] text-[#a34f3d]">
            <Feather className="h-4 w-4" aria-hidden="true" />
            {isZh ? `《${companion.name} 的观察手记》` : `${companion.name}’s Observation Journal`}
          </span>
          <span className="text-xs text-[#8a7f73]">
            {snapshot.is_baseline
              ? isZh
                ? "初始印象 · 点击右上角可生成深度手记"
                : "Initial note · refresh above for a full synthesis"
              : isZh
                ? "基于真实聊天与共同瞬间写就"
                : "Grounded in our real conversations"}
          </span>
        </div>
        <p className="mt-5 whitespace-pre-wrap font-serif text-xl leading-9 text-[#3a342e] sm:text-[22px] sm:leading-10">
          “{snapshot.observation_note}”
        </p>
        <p className="mt-5 text-right font-serif text-sm italic text-[#9b4c3b]">— {companion.name}</p>
      </section>

      {/* DIMENSION 1: Emotion & Mood Weather */}
      <section id="dim-mood" className="scroll-mt-8 space-y-6 border-t border-[#d8cfc2] pt-8">
        <DimensionHeader
          num="01"
          icon={CloudSun}
          title={isZh ? "情绪与心境维度" : "Emotion & Mood Weather"}
          subtitle={
            isZh
              ? "像一本自动生长的情绪气象日记——看清心境起伏，也看清是什么让你重新轻快起来。"
              : "A gentle mood weather journal—seeing your ebb and flow, and what brings light back."
          }
        />

        <div className="grid gap-6 lg:grid-cols-[1.35fr_1fr]">
          {/* 30-day Mood Weather Calendar + Curve */}
          <div className="border border-[#e0d4c7] bg-[#fffdf8] p-6">
            <div className="flex items-center justify-between">
              <h3 className="font-serif text-xl text-[#37332d]">
                {isZh ? "近 30 天情绪气象与心境线" : "30-Day Mood Weather & Curve"}
              </h3>
              <span className="text-[11px] text-[#8a7f73]">
                {isZh ? "仅留存温和气象，不做监控打分" : "Gentle weather only, never surveillance"}
              </span>
            </div>

            {moodWeather && moodWeather.days.length > 0 ? (
              <>
                <MoodCurveSvg days={moodWeather.days} />
                <div className="mt-5 flex flex-wrap gap-2">
                  {moodWeather.days.map((day) => {
                    const meta = moodWeatherMeta(day.weather, locale);
                    return (
                      <div
                        key={day.date}
                        title={`${day.date.slice(5)} · ${meta.label}`}
                        className="flex flex-col items-center rounded-lg border border-black/5 px-2.5 py-1.5"
                        style={{ backgroundColor: meta.bg, color: meta.color }}
                      >
                        <span className="text-[10px] font-medium opacity-75">{day.date.slice(5)}</span>
                        <span className="mt-0.5 text-[11px] font-semibold">{meta.label.slice(0, 4)}</span>
                      </div>
                    );
                  })}
                </div>
              </>
            ) : (
              <p className="mt-5 rounded-xl bg-[#f8f3eb] px-4 py-6 text-sm leading-7 text-[#726a60]">
                {isZh
                  ? "从今天起，每一次走心对话都会为你留下一小格温柔的心境气象；再聊几天，这里就会慢慢浮现属于你的 30 天情绪日历与起伏线。"
                  : "Starting now, meaningful conversations leave a soft weather tile here—over the coming days your 30-day mood calendar and wave will unfold."}
              </p>
            )}

            <p className="mt-5 border-t border-[#ece3d8] pt-4 text-xs leading-6 text-[#6b6258]">
              {snapshot.mood_insights.rhythm_note}
            </p>
          </div>

          {/* Healing anchors & gentle stressors */}
          <div className="space-y-4">
            <div className="border border-[#dfe7da] bg-[#f7faf4] p-5">
              <h3 className="text-xs font-semibold uppercase tracking-[0.14em] text-[#4c6b42]">
                {isZh ? "容易让你轻快起来的治愈锚点" : "Things That Lift Your Spirit"}
              </h3>
              {snapshot.mood_insights.healing_anchors.length > 0 ? (
                <div className="mt-3 flex flex-wrap gap-2">
                  {snapshot.mood_insights.healing_anchors.map((item) => (
                    <span
                      key={item}
                      className="rounded-full border border-[#cde0c5] bg-white px-3 py-1 text-xs text-[#3b5234]"
                    >
                      ✦ {item}
                    </span>
                  ))}
                </div>
              ) : (
                <p className="mt-3 text-xs leading-6 text-[#687562]">
                  {isZh ? "多聊几次让你开心的瞬间后，我会把它们收在这里。" : "Share a few small joys and I’ll collect them here."}
                </p>
              )}
            </div>

            <div className="border border-[#e6dad2] bg-[#fcf6f2] p-5">
              <h3 className="text-xs font-semibold uppercase tracking-[0.14em] text-[#8d4c3b]">
                {isZh ? "最近悄悄挂心的小压力" : "Things Weighing Gently on You"}
              </h3>
              {snapshot.mood_insights.gentle_stressors.length > 0 ? (
                <div className="mt-3 flex flex-wrap gap-2">
                  {snapshot.mood_insights.gentle_stressors.map((item) => (
                    <span
                      key={item}
                      className="rounded-full border border-[#e3c8bc] bg-white px-3 py-1 text-xs text-[#6f3e31]"
                    >
                      {item}
                    </span>
                  ))}
                </div>
              ) : (
                <p className="mt-3 text-xs leading-6 text-[#7b675f]">
                  {isZh ? "最近整体状态还挺平稳，有累的时候随时来靠一会儿。" : "Things look fairly steady lately—lean on me anytime it gets heavy."}
                </p>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* DIMENSION 2: Relationship & Bond */}
      <section id="dim-bond" className="scroll-mt-8 space-y-6 border-t border-[#d8cfc2] pt-8">
        <DimensionHeader
          num="02"
          icon={Heart}
          title={isZh ? "关系与羁绊维度" : "Relationship & Bond"}
          subtitle={
            isZh
              ? "把你们一起走过的时间、专属词典和留下的深刻瞬间串成情感锚点。"
              : "Your milestones, shared timeline, and private lexicon of phrases that belong only to you two."
          }
        />

        <div className="grid gap-6 lg:grid-cols-2">
          {/* Shared Lexicon */}
          <div className="border border-[#e0d4c7] bg-[#fffaf1] p-6">
            <div className="flex items-center justify-between gap-3">
              <h3 className="flex items-center gap-2 font-serif text-2xl text-[#37332d]">
                <BookHeart className="h-5 w-5 text-[#a34f3d]" aria-hidden="true" />
                {isZh ? "我们的专属词典" : "Our Shared Lexicon"}
              </h3>
              <button
                type="button"
                onClick={() => setLexiconFormOpen((v) => !v)}
                className="inline-flex items-center gap-1 rounded-full border border-[#d6c2b0] bg-white px-3 py-1 text-xs font-medium text-[#7e3b2d] hover:border-[#a34f3d]"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                {isZh ? "收录一个梗" : "Add phrase"}
              </button>
            </div>

            {lexiconFormOpen && (
              <form onSubmit={(e) => void handleAddLexicon(e)} className="mt-4 space-y-2.5 rounded-xl border border-[#decbb9] bg-white p-4">
                <input
                  value={lexTerm}
                  onChange={(e) => setLexTerm(e.target.value)}
                  maxLength={40}
                  required
                  placeholder={isZh ? "专属称呼 / 暗号 / 经常聊的话题" : "Nickname, inside joke, or recurring topic"}
                  className="w-full rounded-lg border border-[#d8cfc2] px-3 py-2 text-xs outline-none focus:border-[#a34f3d]"
                />
                <input
                  value={lexMeaning}
                  onChange={(e) => setLexMeaning(e.target.value)}
                  maxLength={140}
                  required
                  placeholder={isZh ? "它对我们意味着什么？" : "What does it mean between you two?"}
                  className="w-full rounded-lg border border-[#d8cfc2] px-3 py-2 text-xs outline-none focus:border-[#a34f3d]"
                />
                <div className="flex justify-end gap-2">
                  <button type="button" onClick={() => setLexiconFormOpen(false)} className="px-3 py-1.5 text-xs text-[#756f66]">
                    {isZh ? "取消" : "Cancel"}
                  </button>
                  <button
                    type="submit"
                    disabled={lexBusy}
                    className="rounded-lg bg-[#a34f3d] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#893f31] disabled:opacity-50"
                  >
                    {lexBusy ? "…" : isZh ? "收进词典" : "Save"}
                  </button>
                </div>
              </form>
            )}

            {snapshot.bond_lexicon.length > 0 ? (
              <ul className="mt-5 space-y-3">
                {snapshot.bond_lexicon.map((entry: BondLexiconEntry) => (
                  <li key={entry.term} className="group rounded-xl border border-[#eadfd2] bg-[#fffdf9] px-4 py-3.5">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <span className="font-serif text-lg font-medium text-[#3b342d]">「{entry.term}」</span>
                        <span className="ml-2 text-[11px] text-[#928679]">{entry.fuzzy_when}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleRemoveLexicon(entry.term)}
                        aria-label={isZh ? `移除 ${entry.term}` : `Remove ${entry.term}`}
                        className="rounded p-1 text-[#a5998d] opacity-0 transition-opacity hover:text-[#9e4837] group-hover:opacity-100 focus:opacity-100"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <p className="mt-1.5 text-xs leading-6 text-[#655d54]">{entry.meaning}</p>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-5 text-sm leading-7 text-[#756f66]">
                {isZh
                  ? "等你们的对话沉淀出更多专属梗和常聊话题后，Amara 会自动整理进词典；你也可以先亲手收录一条。"
                  : "As inside jokes and shared phrases emerge, Amara will collect them here—or add your first one anytime."}
              </p>
            )}
          </div>

          {/* Relationship Timeline */}
          <div className="border border-[#e0d4c7] bg-[#fffdf8] p-6">
            <h3 className="font-serif text-2xl text-[#37332d]">
              {isZh ? "关系生长时间轴" : "Our Shared Timeline"}
            </h3>
            <p className="mt-1 text-xs text-[#817a70]">
              {isZh
                ? `已相伴 ${stats.daysTogether} 天 · 精选共同瞬间与信件节点`
                : `${stats.daysTogether} days together · curated moments & letters`}
            </p>
            {timeline.length > 0 ? (
              <ol className="mt-5 space-y-4 border-l border-[#dccbb9] pl-4">
                {timeline.map((item) => (
                  <li key={item.id} className="relative">
                    <span
                      className={`absolute -left-[21px] top-1.5 h-2.5 w-2.5 rounded-full ${
                        item.kind === "letter" ? "bg-[#a34f3d]" : "bg-[#c69c7e]"
                      }`}
                      aria-hidden="true"
                    />
                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#8d8175]">
                      <span className="inline-flex items-center gap-1 font-medium text-[#7e4133]">
                        {item.kind === "letter" ? <Mail className="h-3 w-3" /> : <Sparkles className="h-3 w-3" />}
                        {item.kind === "letter" ? (isZh ? "一封信" : "Letter") : (isZh ? "共同瞬间" : "Moment")}
                      </span>
                      <span>· {item.fuzzy_when}</span>
                      {item.tag && <span className="rounded-full bg-[#f4ece2] px-2 py-0.5">{item.tag}</span>}
                    </div>
                    <p className="mt-1 text-sm leading-6 text-[#413b34]">{item.title}</p>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="mt-5 text-sm leading-7 text-[#756f66]">
                {isZh ? "随着你们留下共同瞬间和信件，这里会串联起属于你们的时间轴。" : "Shared moments and letters will appear along your timeline here."}
              </p>
            )}
          </div>
        </div>
      </section>

      {/* DIMENSION 3: Personality & Subconscious (Soul Portrait) */}
      <section id="dim-soul" className="scroll-mt-8 space-y-6 border-t border-[#d8cfc2] pt-8">
        <DimensionHeader
          num="03"
          icon={Compass}
          title={isZh ? "性格与潜意识维度" : "Personality & Soul Portrait"}
          subtitle={
            isZh
              ? "绝不贴冰冷的病理化标签——用温柔的方式描绘 Amara 眼中的你，并让你亲自校准最舒服的安慰方式。"
              : "Zero clinical labels—a warm portrait through Amara’s eyes, with comfort preferences you control directly."
          }
        />

        <div className="grid gap-6 lg:grid-cols-[1fr_1.15fr]">
          {/* 5-Axis Soul Radar SVG */}
          <div className="border border-[#e0d4c7] bg-[#fffdf8] p-6">
            <h3 className="font-serif text-xl text-[#37332d]">{isZh ? "柔和灵魂雷达图" : "Gentle Soul Radar"}</h3>
            <div className="mt-4 flex justify-center">
              <SoulRadarSvg axes={snapshot.soul_portrait.radar} />
            </div>
            <ul className="mt-4 space-y-2 border-t border-[#ece3d8] pt-4">
              {snapshot.soul_portrait.radar.map((axis) => (
                <li key={axis.key} className="flex items-baseline justify-between gap-3 text-xs">
                  <span className="font-medium text-[#524940]">{axis.label}</span>
                  <span className="text-right text-[#7c7368]">{axis.description}</span>
                </li>
              ))}
            </ul>
          </div>

          {/* Impression Card + Comfort Style Calibrator */}
          <div className="space-y-5">
            <div className="border border-[#ddcfc0] bg-[#fffaf1] p-6 shadow-[4px_4px_0_#eee4d8]">
              <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#a34f3d]">
                {isZh ? `${companion.name} 眼中的你` : `You, Through ${companion.name}’s Eyes`}
              </p>
              <p className="mt-4 font-serif text-lg leading-8 text-[#3c362f]">
                {snapshot.soul_portrait.impression_card}
              </p>
              {snapshot.soul_portrait.values.length > 0 && (
                <div className="mt-4 flex flex-wrap gap-2 border-t border-[#ebe1d4] pt-4">
                  {snapshot.soul_portrait.values.map((val) => (
                    <span
                      key={val}
                      className="rounded-full border border-[#dfcfc0] bg-white px-3 py-1 text-xs text-[#6d4739]"
                    >
                      {val}
                    </span>
                  ))}
                </div>
              )}
            </div>

            {/* Interactive Comfort Preference Calibrator (flows straight into chat prompt!) */}
            <div className="border border-[#e0d4c7] bg-[#fffdf8] p-6">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-serif text-xl text-[#37332d]">
                  {isZh ? "难过时，你最舒服的陪伴方式" : "How You Prefer to Be Comforted"}
                </h3>
                <span className="rounded-full bg-[#f5eae2] px-2.5 py-0.5 text-[11px] font-medium text-[#8a3e2e]">
                  {isZh ? "实时同步至聊天" : "Live in chat"}
                </span>
              </div>
              <p className="mt-1.5 text-xs leading-6 text-[#756f66]">
                {isZh ? "点选即可校准，下一次对话起 Amara 会直接照这个节奏照顾你。" : "Pick what feels right—Amara immediately honors this in conversation."}
              </p>
              <div className="mt-4 space-y-2.5">
                {COMFORT_STYLES.map((style) => {
                  const chosen = snapshot.soul_portrait.comfort_preference === style;
                  const meta = comfortStyleLabel(style, locale);
                  return (
                    <button
                      key={style}
                      type="button"
                      disabled={calibratingComfort}
                      onClick={() => void handleCalibrateComfort(style)}
                      className={`flex w-full items-start gap-3 rounded-xl border px-4 py-3 text-left transition-colors ${
                        chosen
                          ? "border-[#a34f3d] bg-[#fdf3eb]"
                          : "border-[#e3d9cc] bg-white hover:border-[#c8a594]"
                      }`}
                    >
                      <span
                        className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
                          chosen ? "border-[#a34f3d] bg-[#a34f3d] text-white" : "border-[#c7bbb0]"
                        }`}
                      >
                        {chosen && <Check className="h-3 w-3" />}
                      </span>
                      <span>
                        <span className="block text-sm font-medium text-[#37332d]">{meta.title}</span>
                        <span className="mt-0.5 block text-xs leading-5 text-[#756f66]">{meta.hint}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* DIMENSION 4: Life & Preferences Atlas + Memory Sovereignty */}
      <section id="dim-atlas" className="scroll-mt-8 space-y-6 border-t border-[#d8cfc2] pt-8">
        <DimensionHeader
          num="04"
          icon={Sparkles}
          title={isZh ? "生活与偏好图谱 · 记忆主权" : "Life & Preferences Atlas · Memory Sovereignty"}
          subtitle={
            isZh
              ? "与聊天上下文完全同源——点击任意星点即可置顶（永不衰减必注入对话）、修正或遗忘，绝不出现“面板记得、聊天忘了”的穿帮。"
              : "Single source of truth with chat—click any star to pin forever (zero decay), edit, or forget permanently."
          }
        />

        {/* Tier 0 Pinned Core Strip */}
        <div className="border border-[#d8bfa9] bg-[#fdf6ec] p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="flex items-center gap-2 font-serif text-xl text-[#4b3529]">
              <Pin className="h-4 w-4 text-[#a34f3d]" aria-hidden="true" />
              {isZh ? "已置顶的核心记忆（Tier 0 · 永不衰减）" : "Pinned Core Memories (Tier 0 · Zero Decay)"}
            </h3>
            <span className="text-xs font-medium text-[#8a5743]">
              {stats.pinnedCount} / {stats.maxPinned}
            </span>
          </div>
          {pinnedMemories.length > 0 ? (
            <div className="mt-3.5 flex flex-wrap gap-2">
              {pinnedMemories.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => {
                    setFocusedMemory(m);
                    setEditingDraft(null);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[#cfa188] bg-white px-3.5 py-1.5 text-xs font-medium text-[#6f3526] shadow-xs transition-colors hover:border-[#a34f3d]"
                >
                  <Pin className="h-3 w-3 text-[#a34f3d]" aria-hidden="true" />
                  <span>{displayMemoryText(m.summary, locale)}</span>
                </button>
              ))}
            </div>
          ) : (
            <p className="mt-2.5 text-xs leading-6 text-[#7d6858]">
              {isZh
                ? "点击下方任意生活星点，选择「置顶为核心」，即可锁死重要设定或纪念日，让 Amara 在每次对话中始终牢记。"
                : "Click any memory star below and choose “Pin core” to lock vital details into every conversation without decay."}
            </p>
          )}
        </div>

        {/* Category Filter Tabs */}
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setAtlasFilter("all")}
            className={`rounded-full border px-3.5 py-1.5 text-xs font-medium transition-colors ${
              atlasFilter === "all"
                ? "border-[#9e4837] bg-[#9e4837] text-white"
                : "border-[#d8cfc2] bg-[#fffdf8] text-[#5c564e] hover:border-[#b9917f]"
            }`}
          >
            {isZh ? "全部星点" : "All"} ({atlasMemories.length})
          </button>
          {MEMORY_CATEGORIES.map((cat) => {
            const count = atlasMemories.filter((m) => m.category === cat.id).length;
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => setAtlasFilter(cat.id)}
                className={`rounded-full border px-3.5 py-1.5 text-xs font-medium transition-colors ${
                  atlasFilter === cat.id
                    ? "border-[#9e4837] bg-[#9e4837] text-white"
                    : "border-[#d8cfc2] bg-[#fffdf8] text-[#5c564e] hover:border-[#b9917f]"
                }`}
              >
                {cat[locale].shortTitle} ({count})
              </button>
            );
          })}
        </div>

        {/* Lightweight Star-Tag Cloud */}
        <div className="border border-[#e0d4c7] bg-[#fffdf8] p-6">
          {visibleAtlasMemories.length > 0 ? (
            <div className="flex flex-wrap gap-2.5">
              {visibleAtlasMemories.map((m) => {
                const selected = focusedMemory?.id === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => {
                      setFocusedMemory(selected ? null : m);
                      setEditingDraft(null);
                    }}
                    className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-2 text-left text-xs leading-5 transition-all ${
                      selected
                        ? "border-[#a34f3d] bg-[#a34f3d] text-white shadow-sm"
                        : m.is_pinned
                          ? "border-[#d5a890] bg-[#fcf2e8] font-medium text-[#6f3728] hover:border-[#a34f3d]"
                          : "border-[#e2d7ca] bg-[#faf6f0] text-[#453e37] hover:border-[#b9937e] hover:bg-white"
                    }`}
                  >
                    {m.is_pinned && <Pin className="h-3 w-3 shrink-0" aria-hidden="true" />}
                    <span>{displayMemoryText(m.summary, locale)}</span>
                  </button>
                );
              })}
            </div>
          ) : (
            <p className="text-sm text-[#756f66]">
              {isZh ? "这一分组里还没有星点，聊到相关细节时会自动点亮。" : "No memories in this group yet."}
            </p>
          )}

          {/* Focused Memory Sovereignty Drawer */}
          {focusedMemory && (
            <div className="mt-5 rounded-xl border border-[#d9c4b2] bg-[#fffaf1] p-5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <span className="text-[11px] font-medium text-[#926955]">{focusedMemory.fuzzy_when}</span>
                  <p className="mt-1 font-serif text-lg text-[#2e2923]">
                    {displayMemoryText(focusedMemory.summary, locale)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setFocusedMemory(null);
                    setEditingDraft(null);
                  }}
                  aria-label={isZh ? "关闭" : "Close"}
                  className="rounded-full p-1 text-[#857a6f] hover:bg-[#efe4d6]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {editingDraft !== null ? (
                <div className="mt-3 space-y-2.5">
                  <textarea
                    rows={2}
                    value={editingDraft}
                    onChange={(e) => setEditingDraft(e.target.value)}
                    maxLength={1000}
                    className="w-full rounded-lg border border-[#d5c6b7] bg-white px-3 py-2 text-sm text-[#282621] outline-none focus:border-[#a34f3d]"
                  />
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setEditingDraft(null)}
                      className="px-3 py-1.5 text-xs text-[#756f66]"
                    >
                      {isZh ? "取消" : "Cancel"}
                    </button>
                    <button
                      type="button"
                      disabled={memoryBusyId === focusedMemory.id || !editingDraft.trim()}
                      onClick={() => void handleSaveEdit(focusedMemory)}
                      className="rounded-lg bg-[#a34f3d] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#893f31] disabled:opacity-50"
                    >
                      {isZh ? "保存修正" : "Save edit"}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="mt-4 flex flex-wrap items-center gap-2.5">
                  {focusedMemory.record_type !== "profile" && (
                    <button
                      type="button"
                      disabled={memoryBusyId === focusedMemory.id}
                      onClick={() => void handleTogglePin(focusedMemory)}
                      className={`inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3.5 text-xs font-semibold transition-colors ${
                        focusedMemory.is_pinned
                          ? "border-[#a34f3d] bg-[#a34f3d] text-white"
                          : "border-[#d3b6a2] bg-white text-[#7e3b2d] hover:border-[#a34f3d]"
                      }`}
                    >
                      <Pin className="h-3.5 w-3.5" aria-hidden="true" />
                      {focusedMemory.is_pinned
                        ? isZh
                          ? "已置顶 · 点击取消"
                          : "Pinned · Unpin"
                        : isZh
                          ? "置顶为核心（永不衰减）"
                          : "Pin as core"}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setEditingDraft(focusedMemory.summary)}
                    className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-[#d8cfc2] bg-white px-3.5 text-xs font-medium text-[#544c44] hover:border-[#a34f3d]"
                  >
                    <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                    {isZh ? "纠正说法" : "Edit"}
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeletingMemory(focusedMemory)}
                    className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-[#e3c6be] bg-[#fbf1ee] px-3.5 text-xs font-medium text-[#9e4837] hover:bg-[#f6e4de]"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    {isZh ? "遗忘抹除" : "Forget"}
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Important People Constellation */}
          {atlasPeople.length > 0 && (
            <div className="mt-6 border-t border-[#ebe3d8] pt-5">
              <h4 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.14em] text-[#8d5c48]">
                <UsersRound className="h-3.5 w-3.5" aria-hidden="true" />
                {isZh ? "你生命中重要的人" : "People Who Matter to You"}
              </h4>
              <div className="mt-3 flex flex-wrap gap-2.5">
                {atlasPeople.map((person) => (
                  <div
                    key={person.name}
                    className="rounded-xl border border-[#e5d9cb] bg-[#fbf7f1] px-3.5 py-2 text-xs"
                  >
                    <span className="font-semibold text-[#3c352e]">{person.name}</span>
                    {person.relation && <span className="ml-1.5 text-[#9a5743]">· {person.relation}</span>}
                    {person.notes && <p className="mt-1 max-w-xs text-[11px] leading-5 text-[#6e655c]">{person.notes}</p>}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </section>

      {/* DIMENSION 5: Growth & Evolution Trajectory */}
      <section id="dim-growth" className="scroll-mt-8 space-y-6 border-t border-[#d8cfc2] pt-8">
        <DimensionHeader
          num="05"
          icon={Sprout}
          title={isZh ? "成长与变化轨迹" : "Growth & Evolution"}
          subtitle={
            isZh
              ? "跨越时间的阶段对照——看见曾经让你焦虑的事如何慢慢释怀，也见证你一步步走向更轻盈的自己。"
              : "Looking across chapters—seeing what once weighed heavy soften, and how your story keeps moving."
          }
        />

        {snapshot.growth_arcs.length > 0 ? (
          <div className="grid gap-5 md:grid-cols-2">
            {snapshot.growth_arcs.map((arc: GrowthArcEntry) => (
              <article key={arc.theme} className="border border-[#e0d4c7] bg-[#fffaf1] p-6 shadow-[4px_4px_0_#eee4d8]">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-serif text-xl text-[#37332d]">{arc.theme}</h3>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                      arc.status === "eased"
                        ? "bg-[#e7f0e3] text-[#44633a]"
                        : arc.status === "growing"
                          ? "bg-[#f8eadc] text-[#8d4b2c]"
                          : "bg-[#ede8e0] text-[#665e55]"
                    }`}
                  >
                    {arc.status === "eased"
                      ? isZh
                        ? "慢慢释怀"
                        : "Eased"
                      : arc.status === "growing"
                        ? isZh
                          ? "正在生长"
                          : "Growing"
                        : isZh
                          ? "仍在路上"
                          : "In motion"}
                  </span>
                </div>
                <div className="mt-4 grid gap-3 border-t border-[#ebe1d4] pt-4 text-xs leading-6">
                  <div className="rounded-lg bg-[#f6f1ea] px-3.5 py-2.5">
                    <span className="font-semibold text-[#8c7f73]">{isZh ? "那时的你" : "Earlier"}</span>
                    <p className="mt-1 text-[#5c544b]">{arc.then_text}</p>
                  </div>
                  <div className="rounded-lg border border-[#e3cfc0] bg-white px-3.5 py-2.5">
                    <span className="font-semibold text-[#a34f3d]">{isZh ? "现在的你" : "Now"}</span>
                    <p className="mt-1 text-[#37332d]">{arc.now_text}</p>
                  </div>
                </div>
              </article>
            ))}
          </div>
        ) : (
          <div className="border border-[#e0d4c7] bg-[#fffdf8] p-6 text-sm leading-7 text-[#6e685f]">
            {isZh
              ? "成长轨迹会在我们一起跨过几周、见证旧烦恼翻篇或新进展出现后自然长出。你也可以在多聊几轮后，点击页面顶部请 Amara 整理一次最新手记。"
              : "Your “Then vs Now” reflections emerge naturally as weeks pass and old worries soften or goals move forward."}
          </div>
        )}

        {/* Periodic Journal Archive */}
        {archives.length > 0 && (
          <div className="border border-[#e0d4c7] bg-[#fffdf8] p-6">
            <h3 className="font-serif text-xl text-[#37332d]">
              {isZh ? "往期手记回忆录" : "Past Journal Archives"}
            </h3>
            <ul className="mt-4 divide-y divide-[#ece3d8]">
              {archives.map((item) => (
                <li key={item.id} className="py-4 first:pt-0 last:pb-0">
                  <p className="text-xs font-semibold text-[#965845]">{item.period_label}</p>
                  <p className="mt-1.5 font-serif text-sm leading-7 text-[#4c453d]">“{item.observation_note}”</p>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>

      {deletingMemory && (
        <ConfirmDialog
          title={isZh ? "彻底遗忘这条记忆？" : "Forget this memory permanently?"}
          description={`“${displayMemoryText(deletingMemory.summary, locale)}”\n${
            isZh ? "抹除后将从图谱与后续所有对话中移除，无法恢复。" : "It will be removed from your atlas and never referenced again."
          }`}
          confirmLabel={isZh ? "确认遗忘" : "Forget"}
          busy={memoryBusyId === deletingMemory.id}
          onCancel={() => setDeletingMemory(null)}
          onConfirm={() => void handleDeleteMemory()}
        />
      )}
    </div>
  );
}

function StatTile({ value, label }: { value: string; label: string }) {
  return (
    <div>
      <p className="font-serif text-3xl text-[#37332d]">{value}</p>
      <p className="mt-1 text-xs text-[#817a70]">{label}</p>
    </div>
  );
}

function DimensionHeader({
  num,
  icon: Icon,
  title,
  subtitle,
}: {
  num: string;
  icon: typeof CloudSun;
  title: string;
  subtitle: string;
}) {
  return (
    <div className="max-w-3xl">
      <div className="flex items-center gap-2 text-xs font-semibold tracking-[0.16em] text-[#a34f3d]">
        <Icon className="h-4 w-4" aria-hidden="true" />
        <span>DIMENSION {num}</span>
      </div>
      <h2 className="mt-2 font-serif text-3xl text-[#282621]">{title}</h2>
      <p className="mt-2 text-sm leading-7 text-[#6e685f]">{subtitle}</p>
    </div>
  );
}

/** Lightweight gentle SVG mood wave curve (zero external chart dependencies). */
function MoodCurveSvg({ days }: { days: DailyMoodPoint[] }) {
  if (days.length < 2) return null;
  const width = 460;
  const height = 104;
  const padX = 14;
  const padY = 14;
  const innerW = width - padX * 2;
  const innerH = height - padY * 2;

  const points = days.map((day, i) => {
    const x = padX + (i / (days.length - 1)) * innerW;
    // Map valence [-1, 1] -> [innerH, 0]
    const normY = (1 - Math.max(-1, Math.min(1, day.avgValence))) / 2;
    const y = padY + normY * innerH;
    return { x, y, date: day.date };
  });

  const linePath = points.map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
  const areaPath = `${linePath} L${points[points.length - 1].x.toFixed(1)},${height - padY} L${points[0].x.toFixed(1)},${height - padY} Z`;

  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="mt-4 h-28 w-full overflow-visible" role="img" aria-label="Mood wave">
      <defs>
        <linearGradient id="moodAreaGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#c4745c" stopOpacity="0.22" />
          <stop offset="100%" stopColor="#c4745c" stopOpacity="0.01" />
        </linearGradient>
      </defs>
      <line x1={padX} y1={height / 2} x2={width - padX} y2={height / 2} stroke="#e6ddd2" strokeDasharray="3 3" />
      <path d={areaPath} fill="url(#moodAreaGrad)" />
      <path d={linePath} fill="none" stroke="#a34f3d" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
      {points.map((p) => (
        <circle key={p.date} cx={p.x} cy={p.y} r="3" fill="#fffaf1" stroke="#a34f3d" strokeWidth="1.8" />
      ))}
    </svg>
  );
}

/** Lightweight 5-axis Soul Portrait radar SVG (warm parchment + terracotta). */
function SoulRadarSvg({ axes }: { axes: SoulRadarAxis[] }) {
  const size = 260;
  const cx = size / 2;
  const cy = size / 2;
  const radius = 84;
  const count = axes.length || 5;

  const angleFor = (idx: number) => -Math.PI / 2 + (idx * 2 * Math.PI) / count;
  const pt = (idx: number, ratio: number) => {
    const a = angleFor(idx);
    return {
      x: cx + Math.cos(a) * radius * ratio,
      y: cy + Math.sin(a) * radius * ratio,
    };
  };

  const rings = [0.33, 0.66, 1.0];
  const dataPoints = axes.map((axis, i) => pt(i, Math.max(0.2, Math.min(1, axis.score / 100))));
  const polygonStr = dataPoints.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");

  return (
    <svg viewBox={`0 0 ${size} ${size}`} className="h-64 w-64" role="img" aria-label="Soul Portrait Radar">
      {rings.map((r) => {
        const ringPts = axes.map((_, i) => pt(i, r)).map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
        return <polygon key={r} points={ringPts} fill="none" stroke="#e4dacd" strokeWidth="1" />;
      })}
      {axes.map((_, i) => {
        const outer = pt(i, 1);
        return <line key={i} x1={cx} y1={cy} x2={outer.x} y2={outer.y} stroke="#ebe2d6" strokeWidth="1" />;
      })}
      <polygon points={polygonStr} fill="rgba(163, 79, 61, 0.16)" stroke="#a34f3d" strokeWidth="2" />
      {dataPoints.map((p, i) => (
        <circle key={axes[i].key} cx={p.x} cy={p.y} r="3.5" fill="#a34f3d" />
      ))}
      {axes.map((axis, i) => {
        const lp = pt(i, 1.24);
        return (
          <text
            key={axis.key}
            x={lp.x}
            y={lp.y}
            textAnchor="middle"
            dominantBaseline="middle"
            className="fill-[#594f45] text-[10px] font-medium"
          >
            {axis.label}
          </text>
        );
      })}
    </svg>
  );
}
