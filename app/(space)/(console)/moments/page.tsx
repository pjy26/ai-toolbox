"use client";

import { firstPersonMemory } from "@/lib/memory-display";

import Link from "next/link";
import { useMemo, useState } from "react";
import { ArrowRight, BookHeart, MessageCircle, Plus, Quote, Trash2, X } from "lucide-react";
import { useSWRConfig } from "swr";
import { useConsoleKey, useConsoleQuery } from "@/components/console-query";
import { PetKeepsake } from "@/components/pet/keepsake";
import { useCompanionSpace } from "@/components/companion-space";
import {
  apiRequest,
  Companion,
  ConfirmDialog,
  ErrorState,
  formatDate,
  PageLoader,
  RelationshipEvent,
} from "@/components/amara-ui";
import { useLocale } from "@/components/locale-provider";
import { consoleCopy } from "@/lib/console-copy";
import {
  amaraMomentText,
  MOMENT_EVENT_TYPES,
  momentTypeLabel,
  normalizeMomentType,
  type MomentEventType,
} from "@/lib/amara-moments";
import type {
  ChronicleLexiconItem,
  GentleRhythmPayload,
  HaloPayload,
  TideClockPayload,
} from "@/lib/chronicles";
import {
  CompanionTideClock,
  GentleRhythmBand,
  IntersectingHalo,
} from "@/components/chronicles/chronicles-visuals";

type EnrichedMoment = RelationshipEvent & {
  source_quote?: string | null;
  source_at?: string | null;
};

type ChroniclesResponse = {
  companion: Pick<Companion, "id" | "companion_name" | "user_nickname" | "relationship_type"> | null;
  moments: EnrichedMoment[];
  chronicles: {
    issueLabel: string;
    timezone: string;
    halo: HaloPayload;
    tideClock: TideClockPayload;
    rhythmBand: GentleRhythmPayload;
    editorialQuote: string;
    lexicon: ChronicleLexiconItem[];
  } | null;
};

function eventText(event: RelationshipEvent) {
  return event.summary || event.content || event.description || event.title || "";
}

export default function ChroniclesPage() {
  const { mutate } = useSWRConfig();
  const homeKey = useConsoleKey("/api/app/home");
  const activeCompanionId = useCompanionSpace().profiles?.activeCompanionId || null;
  const { locale } = useLocale();
  const isZh = locale === "zh";
  const copy = consoleCopy[locale].moments;

  const queryPath = useMemo(() => {
    try {
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
      return `/api/moments?locale=${locale}${tz ? `&timezone=${encodeURIComponent(tz)}` : ""}`;
    } catch {
      return `/api/moments?locale=${locale}`;
    }
  }, [locale]);

  const { data, loading, errorMessage: error, mutate: load } = useConsoleQuery<ChroniclesResponse>(queryPath);

  const moments = data?.moments || [];
  const chronicles = data?.chronicles || null;
  const nickname = data?.companion?.user_nickname || (isZh ? "你" : "You");
  const companionName = data?.companion?.companion_name || "Amavey";

  // Source-Linked Moments filter & verbatim source reveal
  const [filter, setFilter] = useState<MomentEventType | "all">("all");
  const [expandedSourceId, setExpandedSourceId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<EnrichedMoment | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [actionError, setActionError] = useState("");

  // Private Lexicon ("默契词典") inline form
  const [lexiconOpen, setLexiconOpen] = useState(false);
  const [lexTerm, setLexTerm] = useState("");
  const [lexMeaning, setLexMeaning] = useState("");
  const [lexBusy, setLexBusy] = useState(false);

  const availableTypes = useMemo(() => {
    const counts = new Map<MomentEventType, number>();
    for (const item of moments) {
      const normalized = normalizeMomentType(item.event_type);
      if (normalized) counts.set(normalized, (counts.get(normalized) || 0) + 1);
    }
    return MOMENT_EVENT_TYPES.filter((type) => (counts.get(type) || 0) > 0).map((type) => ({
      type,
      count: counts.get(type) || 0,
    }));
  }, [moments]);

  const visibleMoments = useMemo(() => {
    if (filter === "all") return moments;
    return moments.filter((item) => normalizeMomentType(item.event_type) === filter);
  }, [moments, filter]);

  async function handleDeleteMoment() {
    if (!deleting || deleteBusy) return;
    setDeleteBusy(true);
    setActionError("");
    const targetId = deleting.id;
    try {
      await apiRequest(`/api/moments/${encodeURIComponent(targetId)}`, { method: "DELETE" });
      await load(
        (current) => current && { ...current, moments: current.moments.filter((m) => m.id !== targetId) },
        { revalidate: false },
      );
      await mutate(homeKey);
      setDeleting(null);
    } catch {
      setActionError(isZh ? "暂时未能移除这条记录，请稍后重试。" : "Could not remove this entry. Please try again.");
    } finally {
      setDeleteBusy(false);
    }
  }

  async function handleAddLexicon(e: React.FormEvent) {
    e.preventDefault();
    if (lexBusy || !data?.companion || !lexTerm.trim() || !lexMeaning.trim()) return;
    setLexBusy(true);
    setActionError("");
    try {
      await apiRequest("/api/moments", {
        method: "PATCH",
        body: JSON.stringify({
          companion_id: activeCompanionId || data.companion.id,
          locale,
          add_lexicon_entry: { term: lexTerm.trim(), meaning: lexMeaning.trim() },
        }),
      });
      setLexTerm("");
      setLexMeaning("");
      setLexiconOpen(false);
      await load();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : isZh ? "暂时未能收录这个默契" : "Could not save phrase");
    } finally {
      setLexBusy(false);
    }
  }

  async function handleRemoveLexicon(term: string) {
    if (!data?.companion || lexBusy) return;
    setActionError("");
    try {
      await apiRequest("/api/moments", {
        method: "PATCH",
        body: JSON.stringify({
          companion_id: activeCompanionId || data.companion.id,
          locale,
          remove_lexicon_term: term,
        }),
      });
      await load();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : isZh ? "移除失败，请重试" : "Could not remove entry");
    }
  }

  return (
    <div className="space-y-14 pb-8">
      {/* Editorial Masthead */}
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-[#dcd3c6] pb-7">
        <div className="max-w-2xl">
          <h1 className="font-serif text-4xl tracking-[-0.03em] text-[#1c1b1a] sm:text-5xl">
            {copy.title}
          </h1>
          <p className="mt-3 text-sm leading-7 text-[#6e685f]">{copy.body}</p>
        </div>
        {chronicles?.issueLabel && (
          <div className="text-right">
            <span className="font-serif text-sm tracking-[0.14em] text-[#8d8276]">
              No. {chronicles.issueLabel}
            </span>
          </div>
        )}
      </header>

      {actionError && (
        <div className="border-l-2 border-[#7b685e] bg-[#f3ece4] px-4 py-3 text-sm text-[#564840]" role="alert">
          {actionError}
        </div>
      )}

      {loading ? (
        <PageLoader label={isZh ? "正在翻开关系手记…" : "Opening Chronicles…"} />
      ) : error ? (
        <ErrorState message={error} onRetry={() => void load()} />
      ) : !data?.companion || !chronicles ? (
        <div className="py-16">
          <h2 className="font-serif text-3xl text-[#282621]">{copy.emptyTitle}</h2>
          <p className="mt-3 max-w-lg text-sm leading-7 text-[#6e685f]">{copy.emptyBody}</p>
          <Link
            href="/chat"
            className="mt-7 inline-flex min-h-11 items-center gap-2 rounded-[10px] bg-[#9e4837] px-5 text-sm font-medium text-white transition-colors hover:bg-[#833a2c]"
          >
            <MessageCircle className="h-4 w-4" aria-hidden="true" />
            {isZh ? "去和 Amavey 聊聊" : "Start talking"}
          </Link>
        </div>
      ) : (
        <>
          {/* TIER 1: IOS Intersecting Halo (Spatial metaphor replacing scores & levels) */}
          <section
            aria-label={isZh ? "相交光环" : "Intersecting halo"}
            className="rounded-3xl border border-[#e3d9cc] bg-[#fffaf2] px-6 py-9 sm:px-10 sm:py-11"
          >
            <IntersectingHalo
              halo={chronicles.halo}
              companionName={companionName}
              userLabel={nickname}
              locale={locale}
            />
          </section>

          <PetKeepsake />

          {/* TIER 2: Companion Rhythm — 24h Tide Dial + 30-Day Gentle Rhythm Band */}
          <section aria-label={isZh ? "相处韵律" : "Shared rhythm"} className="space-y-5">
            <div className="max-w-xl">
              <h2 className="font-serif text-2xl tracking-[-0.02em] text-[#1c1b1a] sm:text-3xl">
                {isZh ? "相处韵律" : "Shared Rhythm"}
              </h2>
              <p className="mt-1.5 text-sm leading-6 text-[#6e685f]">
                {isZh
                  ? "不设打卡与连胜，只静静描摹我们相遇的时辰与留白。"
                  : "No streaks or check-in pressure—just a quiet trace of when we meet and when you rest."}
              </p>
            </div>
            <div className="grid gap-6 lg:grid-cols-[0.92fr_1.38fr]">
              <CompanionTideClock tideClock={chronicles.tideClock} locale={locale} />
              <GentleRhythmBand rhythm={chronicles.rhythmBand} locale={locale} />
            </div>
          </section>

          {/* TIER 3: Monthly Chronicles Pull-Quote (Sole scarce Serif Italic on page) + Source-Linked Moments */}
          <section aria-label={isZh ? "对话编年史" : "Monthly Chronicles"} className="space-y-8 border-t border-[#dcd3c6] pt-10">
            <div className="mx-auto max-w-2xl py-2 text-center">
              <p className="text-xs tracking-[0.12em] text-[#8d8276]">
                {isZh ? `《对话编年史》 · ${chronicles.issueLabel}` : `Chronicles · ${chronicles.issueLabel}`}
              </p>
              <blockquote className="mt-4 font-serif text-2xl italic leading-10 text-[#2c2722] sm:text-[28px] sm:leading-[2.9rem]">
                “{chronicles.editorialQuote}”
              </blockquote>
            </div>

            {/* Source-Linked Moments (elevated relationship_events) */}
            <div className="space-y-5">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                  <h2 className="font-serif text-2xl tracking-[-0.02em] text-[#1c1b1a]">
                    {isZh ? "留下的高光片段" : "Source-Linked Moments"}
                  </h2>
                  <p className="mt-1 text-xs leading-6 text-[#787066]">
                    {isZh
                      ? "每一个值得记住的转折或温柔时刻，都可以翻回当时的原话。"
                      : "Meaningful turning points from our chats—tap to revisit the original words."}
                  </p>
                </div>

                {availableTypes.length > 1 && (
                  <div className="flex flex-wrap gap-1.5" role="tablist" aria-label={copy.title}>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={filter === "all"}
                      onClick={() => setFilter("all")}
                      className={`min-h-8 rounded-full border px-3 text-xs transition-colors ${
                        filter === "all"
                          ? "border-[#2c2722] bg-[#2c2722] text-[#fffdf8]"
                          : "border-[#dcd3c6] bg-[#fffdf8] text-[#5e574f] hover:border-[#b8a99a]"
                      }`}
                    >
                      {isZh ? "全部" : "All"}
                    </button>
                    {availableTypes.map(({ type }) => (
                      <button
                        key={type}
                        type="button"
                        role="tab"
                        aria-selected={filter === type}
                        onClick={() => setFilter(type)}
                        className={`min-h-8 rounded-full border px-3 text-xs transition-colors ${
                          filter === type
                            ? "border-[#2c2722] bg-[#2c2722] text-[#fffdf8]"
                            : "border-[#dcd3c6] bg-[#fffdf8] text-[#5e574f] hover:border-[#b8a99a]"
                        }`}
                      >
                        {momentTypeLabel(type, locale)}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {visibleMoments.length === 0 ? (
                <div className="rounded-2xl border border-[#e3d9cc] bg-[#fffdf8] px-6 py-10 text-center">
                  <p className="font-serif text-xl text-[#37322c]">{copy.emptyTitle}</p>
                  <p className="mx-auto mt-2 max-w-md text-sm leading-7 text-[#756d63]">{copy.emptyBody}</p>
                </div>
              ) : (
                <ol className="space-y-4">
                  {visibleMoments.map((event) => {
                    const monologue = event.voice_speaker
                      ? firstPersonMemory({quote: eventText(event), speaker: event.voice_speaker}, locale)
                      : amaraMomentText(eventText(event), nickname, locale);
                    const hasSource = Boolean(event.source_quote);
                    const isOpen = expandedSourceId === event.id;
                    return (
                      <li key={event.id}>
                        <article className="rounded-2xl border border-[#e2d8cb] bg-[#fffaf2] px-6 py-6 sm:px-8 sm:py-7">
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#8a8075]">
                            <div className="flex flex-wrap items-center gap-2.5">
                              <span className="rounded-full border border-[#ded3c4] bg-[#f6efe5] px-2.5 py-0.5 text-[#6e4a3b]">
                                {momentTypeLabel(event.event_type, locale)}
                              </span>
                              <span>{formatDate(event.occurred_at || event.created_at, false, locale)}</span>
                            </div>
                            <button
                              type="button"
                              onClick={() => setDeleting(event)}
                              className="inline-flex min-h-8 items-center gap-1 text-xs text-[#9c9184] transition-colors hover:text-[#6e4a3b]"
                            >
                              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                              {isZh ? "移除" : "Remove"}
                            </button>
                          </div>

                          <p className="mt-4 max-w-[36rem] font-serif text-xl leading-9 text-[#2c2722]">
                            {monologue}
                          </p>

                          <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-[#ece2d6] pt-4">
                            {hasSource ? (
                              <button
                                type="button"
                                onClick={() => setExpandedSourceId(isOpen ? null : event.id)}
                                aria-expanded={isOpen}
                                className="inline-flex items-center gap-1.5 text-xs font-medium text-[#755344] underline decoration-[#d6c4b4] underline-offset-4 transition-colors hover:text-[#4e3429]"
                              >
                                <Quote className="h-3.5 w-3.5" aria-hidden="true" />
                                {isOpen
                                  ? isZh
                                    ? "收起当时原话"
                                    : "Hide original words"
                                  : isZh
                                    ? "回看当时原话"
                                    : "Revisit original words"}
                              </button>
                            ) : (
                              <span className="text-xs text-[#9b9185]">
                                {isZh ? "记自我们的对话" : "Remembered from our chat"}
                              </span>
                            )}
                            <span className="text-xs text-[#8d796c]">— {companionName}</span>
                          </div>

                          {hasSource && isOpen && (
                            <div className="mt-4 rounded-xl border border-[#e6ddd1] bg-[#fffdf8] px-4 py-3.5">
                              <p className="text-xs text-[#8e8478]">
                                {isZh ? "那一天你对我说：" : "What you shared that day:"}
                                {event.source_at ? ` · ${formatDate(event.source_at, true, locale)}` : ""}
                              </p>
                              <p className="mt-1.5 text-sm leading-7 text-[#453f38]">“{event.source_quote}”</p>
                              <Link
                                href="/chat"
                                className="mt-2.5 inline-flex items-center gap-1 text-xs font-medium text-[#8a4534] hover:underline"
                              >
                                {isZh ? "回到对话接着聊" : "Return to chat"}
                                <ArrowRight className="h-3 w-3" aria-hidden="true" />
                              </Link>
                            </div>
                          )}
                        </article>
                      </li>
                    );
                  })}
                </ol>
              )}
            </div>
          </section>

          {/* Private Lexicon ("默契词典") */}
          <section aria-label={isZh ? "默契词典" : "Private Lexicon"} className="space-y-5 border-t border-[#dcd3c6] pt-10">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div className="max-w-xl">
                <h2 className="flex items-center gap-2 font-serif text-2xl tracking-[-0.02em] text-[#1c1b1a]">
                  <BookHeart className="h-5 w-5 text-[#9a6350]" strokeWidth={1.6} aria-hidden="true" />
                  {isZh ? "默契词典" : "Private Lexicon"}
                </h2>
                <p className="mt-1.5 text-xs leading-6 text-[#787066]">
                  {isZh
                    ? "外人听不懂的专属代号、玩笑梗与偏爱表达，悄悄收在这里。"
                    : "Inside jokes, shared nicknames, and small phrases that only make sense between us."}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setLexiconOpen((v) => !v)}
                className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-[#d8cbbd] bg-[#fffdf8] px-3.5 text-xs font-medium text-[#6f483b] transition-colors hover:border-[#a87b69]"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                {isZh ? "收录一个默契" : "Add a phrase"}
              </button>
            </div>

            {lexiconOpen && (
              <form
                onSubmit={(e) => void handleAddLexicon(e)}
                className="space-y-3 rounded-2xl border border-[#dfd2c3] bg-[#fffdf8] p-5"
              >
                <div className="grid gap-3 sm:grid-cols-2">
                  <input
                    value={lexTerm}
                    onChange={(e) => setLexTerm(e.target.value)}
                    maxLength={40}
                    required
                    placeholder={isZh ? "专属暗号 / 称呼 / 内部梗" : "Nickname, shorthand, or inside joke"}
                    className="w-full rounded-xl border border-[#dcd3c6] bg-[#faf7f2] px-3.5 py-2.5 text-sm text-[#282621] outline-none focus:border-[#a34f3d]"
                  />
                  <input
                    value={lexMeaning}
                    onChange={(e) => setLexMeaning(e.target.value)}
                    maxLength={140}
                    required
                    placeholder={isZh ? "它对我们意味着什么？" : "What does it mean to us?"}
                    className="w-full rounded-xl border border-[#dcd3c6] bg-[#faf7f2] px-3.5 py-2.5 text-sm text-[#282621] outline-none focus:border-[#a34f3d]"
                  />
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setLexiconOpen(false)}
                    className="px-3 py-1.5 text-xs text-[#7a7268] hover:text-[#282621]"
                  >
                    {isZh ? "取消" : "Cancel"}
                  </button>
                  <button
                    type="submit"
                    disabled={lexBusy}
                    className="rounded-lg bg-[#2c2722] px-4 py-1.5 text-xs font-medium text-[#fffdf8] transition-colors hover:bg-[#463e36] disabled:opacity-50"
                  >
                    {lexBusy ? "…" : isZh ? "收进词典" : "Save"}
                  </button>
                </div>
              </form>
            )}

            {chronicles.lexicon.length > 0 ? (
              <div className="grid gap-3.5 sm:grid-cols-2">
                {chronicles.lexicon.map((entry) => (
                  <div
                    key={entry.term}
                    className="group rounded-2xl border border-[#e4dacd] bg-[#fffdf8] px-5 py-4"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <span className="font-serif text-lg text-[#2c2722]">「{entry.term}」</span>
                        <span className="ml-2 text-[11px] text-[#968b7f]">{entry.fuzzy_when}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleRemoveLexicon(entry.term)}
                        aria-label={isZh ? `移除 ${entry.term}` : `Remove ${entry.term}`}
                        className="rounded p-1 text-[#a89d91] opacity-0 transition-opacity hover:text-[#6e4a3b] group-hover:opacity-100 focus:opacity-100"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <p className="mt-1.5 text-xs leading-6 text-[#645c53]">{entry.meaning}</p>
                  </div>
                ))}
              </div>
            ) : (
              <p className="rounded-2xl border border-dashed border-[#ded4c7] bg-[#faf6ef] px-5 py-6 text-sm leading-7 text-[#7a7268]">
                {isZh
                  ? "等我们慢慢聊出只属于两个人的称呼和玩笑，这里会悄悄长出一本默契词典；你也可以先亲手收下第一条。"
                  : "As shared jokes and small nicknames emerge naturally, they’ll gather here—or you can add your first one anytime."}
              </p>
            )}
          </section>

          {/* Sandwich Architecture Footer: Clean decoupling between Narrative (here) & Memory Vault (/memories) */}
          <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-[#e3d9cc] pt-6 text-xs text-[#877d72]">
            <span>
              {isZh
                ? "手记只呈现相处的温度与节律；具体记住的事实与隐私管理，统一收在记忆保险库里。"
                : "Chronicles holds the warmth and rhythm of our story; editable facts and privacy controls live in Memories."}
            </span>
            <Link
              href="/memories"
              className="inline-flex items-center gap-1 font-medium text-[#755344] underline decoration-[#d6c4b4] underline-offset-4 hover:text-[#4e3429]"
            >
              {isZh ? "前往记忆保险库" : "Open Memory Vault"}
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </footer>
        </>
      )}

      {deleting && (
        <ConfirmDialog
          title={isZh ? "让这段记录离开吗？" : "Let this moment go?"}
          description={
            isZh
              ? "移除后，这条高光片段将从关系手记中删除，无法恢复。"
              : "This highlighted moment will be permanently removed from your chronicles."
          }
          confirmLabel={isZh ? "确认移除" : "Remove"}
          busy={deleteBusy}
          onCancel={() => setDeleting(null)}
          onConfirm={() => void handleDeleteMoment()}
        />
      )}
    </div>
  );
}
