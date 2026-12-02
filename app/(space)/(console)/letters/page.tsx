"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useSWRConfig } from "swr";
import {
  ChevronDown,
  ChevronUp,
  Clock,
  Feather,
  Hourglass,
  Loader2,
  Lock,
  Mail,
  MessageCircle,
  Quote,
  Send,
  Sparkles,
  Trash2,
} from "lucide-react";
import { apiRequest, ConfirmDialog, ErrorState, formatDate, PageLoader } from "@/components/amara-ui";
import { useConsoleKey, useConsoleQuery } from "@/components/console-query";
import { useCompanionSpace } from "@/components/companion-space";
import { useLocale } from "@/components/locale-provider";
import { consoleCopy } from "@/lib/console-copy";
import { OPEN_WHEN_PRESETS } from "@/lib/letter-policy";
import {
  cleanLetterQuote,
  countUnreadLetters,
  dispatchLetterUnreadCount,
  formatUnlockCountdown,
  hasCrossedOutTrace,
  isLetterSealed,
  isLetterTimeLocked,
  isUnreadLetter,
  letterKindLabel,
  parseLetterSpans,
  type LetterDetail,
  type LetterSummary,
} from "@/lib/letter";

type LettersResponse = {
  letters: LetterSummary[];
  unavailable?: boolean;
};

type ChronicleFilter = "all" | "milestones" | "open_when" | "time_capsule" | "reply";
type ComposeMode = null | "open_when" | "time_capsule";

function defaultCapsuleDate(daysAhead = 30): string {
  const d = new Date(Date.now() + daysAhead * 86_400_000);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function minCapsuleDate(): string {
  return defaultCapsuleDate(1);
}

function maxCapsuleDate(): string {
  return defaultCapsuleDate(730);
}

function filterMatches(letter: LetterSummary, filter: ChronicleFilter): boolean {
  const kind = letter.letter_kind || "milestone";
  if (filter === "all") return true;
  if (filter === "milestones") return kind === "milestone" || kind === "urgent_care";
  return kind === filter;
}

export default function LettersPage() {
  const { mutate: mutateGlobal } = useSWRConfig();
  const homeKey = useConsoleKey("/api/app/home");
  const { profiles } = useCompanionSpace();
  const activeCompanionId = profiles?.activeCompanionId || null;
  const { locale } = useLocale();
  const copy = consoleCopy[locale].letters;
  const { data, loading, errorMessage: error, mutate: reloadLetters } = useConsoleQuery<LettersResponse>("/api/letters");

  const letters = data?.letters || [];
  const unavailable = Boolean(data?.unavailable);

  const [details, setDetails] = useState<Record<string, LetterDetail>>({});
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [loadingLetterId, setLoadingLetterId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<LetterSummary | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [detailError, setDetailError] = useState("");
  const [actionError, setActionError] = useState("");
  const [bannerNotice, setBannerNotice] = useState("");
  const [filter, setFilter] = useState<ChronicleFilter>("all");

  // Compose Open-When or Time Capsule state
  const [composeMode, setComposeMode] = useState<ComposeMode>(null);
  const [openWhenInput, setOpenWhenInput] = useState("");
  const [capsuleDate, setCapsuleDate] = useState(() => defaultCapsuleDate(30));
  const [capsuleNote, setCapsuleNote] = useState("");
  const [composeBusy, setComposeBusy] = useState(false);

  // Inline slow-mail reply state per letter
  const [replyOpenFor, setReplyOpenFor] = useState<string | null>(null);
  const [replyText, setReplyText] = useState("");
  const [replyDelay, setReplyDelay] = useState<0 | 6 | 24>(6);
  const [replyBusy, setReplyBusy] = useState(false);

  // Sync sidebar unread badge whenever the list updates
  useEffect(() => {
    if (data?.letters) {
      dispatchLetterUnreadCount(countUnreadLetters(data.letters));
    }
  }, [data?.letters]);

  // Reset per-letter expansion when switching companion
  useEffect(() => {
    setExpandedId(null);
    setDetails({});
    setReplyOpenFor(null);
    setDetailError("");
  }, [activeCompanionId]);

  const filterCounts = useMemo(() => {
    return {
      all: letters.length,
      milestones: letters.filter((l) => filterMatches(l, "milestones")).length,
      open_when: letters.filter((l) => filterMatches(l, "open_when")).length,
      time_capsule: letters.filter((l) => filterMatches(l, "time_capsule")).length,
      reply: letters.filter((l) => filterMatches(l, "reply")).length,
    };
  }, [letters]);

  const visibleLetters = useMemo(
    () => letters.filter((letter) => filterMatches(letter, filter)),
    [letters, filter],
  );

  async function markRead(letter: LetterDetail) {
    if (letter.read_at && letter.unsealed_at) return;
    setActionError("");
    try {
      const result = await apiRequest<{ letter: LetterDetail }>(`/api/letters/${encodeURIComponent(letter.id)}`, {
        method: "PATCH",
      });
      setDetails((current) => ({ ...current, [letter.id]: result.letter }));
      const nextLetters = letters.map((item) =>
        item.id === letter.id
          ? { ...item, read_at: result.letter.read_at, unsealed_at: result.letter.unsealed_at ?? result.letter.read_at }
          : item,
      );
      await reloadLetters({ letters: nextLetters, unavailable }, { revalidate: false });
      dispatchLetterUnreadCount(countUnreadLetters(nextLetters));
      if (homeKey) await mutateGlobal(homeKey);
    } catch {
      setActionError(copy.readFailed);
    }
  }

  async function openLetter(summary: LetterSummary, retry = false) {
    if (expandedId === summary.id && !retry) {
      setExpandedId(null);
      setDetailError("");
      return;
    }
    setExpandedId(summary.id);
    setDetailError("");
    setActionError("");

    // Time-locked letters cannot be opened on the server yet; show sealed countdown cleanly.
    if (isLetterTimeLocked(summary)) {
      return;
    }

    const cached = details[summary.id];
    if (cached && !retry) {
      if (!cached.read_at || isLetterSealed(summary)) await markRead(cached);
      return;
    }

    setLoadingLetterId(summary.id);
    try {
      const result = await apiRequest<{ letter: LetterDetail }>(`/api/letters/${encodeURIComponent(summary.id)}`);
      setDetails((current) => ({ ...current, [summary.id]: result.letter }));
      if (!result.letter.read_at || !result.letter.unsealed_at) {
        await markRead(result.letter);
      }
    } catch {
      setDetailError(copy.letterError);
    } finally {
      setLoadingLetterId(null);
    }
  }

  async function handleCreateSealedLetter(event: React.FormEvent) {
    event.preventDefault();
    if (!composeMode || composeBusy) return;
    setActionError("");
    setBannerNotice("");
    setComposeBusy(true);
    try {
      const payload =
        composeMode === "open_when"
          ? {
              kind: "open_when",
              companion_id: activeCompanionId || undefined,
              open_when_label: openWhenInput.trim(),
              locale,
            }
          : {
              kind: "time_capsule",
              companion_id: activeCompanionId || undefined,
              unlock_at: new Date(`${capsuleDate}T09:00:00`).toISOString(),
              capsule_note: capsuleNote.trim() || undefined,
              locale,
            };

      await apiRequest<{ id: string }>("/api/letters", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      setComposeMode(null);
      setOpenWhenInput("");
      setCapsuleNote("");
      setBannerNotice(
        composeMode === "open_when"
          ? locale === "zh"
            ? "条件拆封信已盖上火漆，静静收在你的信箱里。"
            : "Your Open-When letter has been wax-sealed and placed in your mailbox."
          : locale === "zh"
            ? `时间胶囊已封存，将在 ${capsuleDate} 为你开启。`
            : `Time Capsule sealed—it will unlock on ${capsuleDate}.`,
      );
      await reloadLetters();
      if (homeKey) await mutateGlobal(homeKey);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : copy.loadError);
    } finally {
      setComposeBusy(false);
    }
  }

  async function handleSendReply(letter: LetterDetail) {
    const text = replyText.trim();
    if (!text || replyBusy) return;
    setReplyBusy(true);
    setActionError("");
    setBannerNotice("");
    try {
      const result = await apiRequest<{
        replyLetterId: string;
        unlockAt: string | null;
        delayHours: 0 | 6 | 24;
        userReply: string;
        userRepliedAt: string;
      }>(`/api/letters/${encodeURIComponent(letter.id)}/reply`, {
        method: "POST",
        body: JSON.stringify({
          reply_text: text,
          delay_hours: replyDelay,
          locale,
        }),
      });
      setDetails((current) => ({
        ...current,
        [letter.id]: {
          ...letter,
          user_reply: result.userReply,
          user_replied_at: result.userRepliedAt,
          reply_delay_hours: result.delayHours,
        },
      }));
      setReplyOpenFor(null);
      setReplyText("");
      setBannerNotice(
        result.delayHours > 0
          ? locale === "zh"
            ? `回信已寄出，Amara 的慢递回信正在路上，将在 ${result.delayHours} 小时后送达。`
            : `Reply sent! Amara’s slow-mail reply is in transit and arrives in ${result.delayHours} hours.`
          : copy.replySentBanner,
      );
      await reloadLetters();
      if (homeKey) await mutateGlobal(homeKey);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : copy.letterError);
    } finally {
      setReplyBusy(false);
    }
  }

  async function deleteLetter() {
    if (!deleting || deleteBusy) return;
    const id = deleting.id;
    setDeleteBusy(true);
    setActionError("");
    try {
      await apiRequest(`/api/letters/${encodeURIComponent(id)}`, { method: "DELETE" });
      const nextLetters = letters.filter((letter) => letter.id !== id);
      await reloadLetters({ letters: nextLetters, unavailable }, { revalidate: false });
      dispatchLetterUnreadCount(countUnreadLetters(nextLetters));
      setDetails((current) => {
        const next = { ...current };
        delete next[id];
        return next;
      });
      if (expandedId === id) setExpandedId(null);
      setDeleting(null);
      if (homeKey) await mutateGlobal(homeKey);
    } catch {
      setActionError(copy.deleteFailed);
      setDeleting(null);
    } finally {
      setDeleteBusy(false);
    }
  }

  return (
    <>
      <header className="max-w-3xl border-b border-[#ded7cc] pb-8">
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#a34f3d]">{copy.eyebrow}</p>
        <h1 className="mt-3 font-serif text-4xl tracking-[-0.03em] sm:text-5xl">{copy.title}</h1>
        <p className="mt-4 text-sm leading-7 text-[#6e685f]">{copy.body}</p>

        {!unavailable && (
          <div className="mt-6 flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() => {
                setActionError("");
                setComposeMode((prev) => (prev === "open_when" ? null : "open_when"));
              }}
              className={`inline-flex min-h-11 items-center gap-2 rounded-full border px-4 text-xs font-semibold transition-colors ${
                composeMode === "open_when"
                  ? "border-[#a34f3d] bg-[#a34f3d] text-white"
                  : "border-[#d8c7b7] bg-[#fffaf1] text-[#6d382b] hover:border-[#a34f3d]"
              }`}
            >
              <Lock className="h-3.5 w-3.5" aria-hidden="true" />
              {copy.createOpenWhen}
            </button>
            <button
              type="button"
              onClick={() => {
                setActionError("");
                setComposeMode((prev) => (prev === "time_capsule" ? null : "time_capsule"));
              }}
              className={`inline-flex min-h-11 items-center gap-2 rounded-full border px-4 text-xs font-semibold transition-colors ${
                composeMode === "time_capsule"
                  ? "border-[#a34f3d] bg-[#a34f3d] text-white"
                  : "border-[#d8c7b7] bg-[#fffaf1] text-[#6d382b] hover:border-[#a34f3d]"
              }`}
            >
              <Hourglass className="h-3.5 w-3.5" aria-hidden="true" />
              {copy.createCapsule}
            </button>
          </div>
        )}
      </header>

      {/* Open-When / Time Capsule Seal Composer */}
      {composeMode && (
        <section className="mt-7 max-w-3xl border border-[#d8c5b4] bg-[#fffaf1] p-6 shadow-[6px_6px_0_#eee4d8] sm:p-8">
          <form onSubmit={(e) => void handleCreateSealedLetter(e)} className="space-y-4">
            <div className="flex items-center justify-between gap-3">
              <h2 className="font-serif text-2xl text-[#3b352e]">
                {composeMode === "open_when" ? copy.openWhenTitle : copy.capsuleTitle}
              </h2>
              <button
                type="button"
                onClick={() => setComposeMode(null)}
                className="text-xs text-[#7c7469] hover:text-[#282621]"
              >
                {copy.cancel}
              </button>
            </div>

            {composeMode === "open_when" ? (
              <>
                <div className="flex flex-wrap gap-2">
                  {OPEN_WHEN_PRESETS[locale].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setOpenWhenInput(preset)}
                      className={`rounded-full border px-3 py-1.5 text-xs transition-colors ${
                        openWhenInput === preset
                          ? "border-[#a34f3d] bg-[#f4e4da] font-medium text-[#7e3729]"
                          : "border-[#e0d4c7] bg-[#fdf8f0] text-[#5e564d] hover:border-[#c3a692]"
                      }`}
                    >
                      {preset}
                    </button>
                  ))}
                </div>
                <input
                  type="text"
                  value={openWhenInput}
                  onChange={(e) => setOpenWhenInput(e.target.value)}
                  maxLength={120}
                  required
                  placeholder={copy.openWhenPlaceholder}
                  className="w-full rounded-xl border border-[#d8cfc2] bg-[#fdfaf4] px-4 py-3 text-sm text-[#282621] outline-none focus:border-[#a34f3d]"
                />
              </>
            ) : (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  {[
                    { days: 7, zh: "7 天后", en: "+7 days" },
                    { days: 30, zh: "30 天后", en: "+30 days" },
                    { days: 100, zh: "100 天后", en: "+100 days" },
                    { days: 365, zh: "一年后", en: "+1 year" },
                  ].map((opt) => (
                    <button
                      key={opt.days}
                      type="button"
                      onClick={() => setCapsuleDate(defaultCapsuleDate(opt.days))}
                      className="rounded-full border border-[#e0d4c7] bg-[#fdf8f0] px-3 py-1.5 text-xs text-[#5e564d] hover:border-[#a34f3d]"
                    >
                      {locale === "zh" ? opt.zh : opt.en}
                    </button>
                  ))}
                  <input
                    type="date"
                    value={capsuleDate}
                    min={minCapsuleDate()}
                    max={maxCapsuleDate()}
                    onChange={(e) => setCapsuleDate(e.target.value)}
                    required
                    className="rounded-xl border border-[#d8cfc2] bg-[#fdfaf4] px-3 py-1.5 text-xs text-[#282621] outline-none focus:border-[#a34f3d]"
                  />
                </div>
                <textarea
                  rows={2}
                  value={capsuleNote}
                  onChange={(e) => setCapsuleNote(e.target.value)}
                  maxLength={200}
                  placeholder={copy.capsuleNotePlaceholder}
                  className="w-full resize-none rounded-xl border border-[#d8cfc2] bg-[#fdfaf4] px-4 py-3 text-sm text-[#282621] outline-none focus:border-[#a34f3d]"
                />
              </>
            )}

            <div className="flex items-center justify-end gap-3 pt-1">
              <button
                type="submit"
                disabled={composeBusy || (composeMode === "open_when" ? openWhenInput.trim().length < 2 : !capsuleDate)}
                className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#a34f3d] px-5 text-xs font-semibold text-white transition-colors hover:bg-[#893f31] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {composeBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Feather className="h-3.5 w-3.5" />}
                {composeBusy ? copy.sealing : copy.sealSubmit}
              </button>
            </div>
          </form>
        </section>
      )}

      {bannerNotice && (
        <div className="mt-6 max-w-3xl border-l-2 border-[#6f8b5e] bg-[#eff4eb] px-4 py-3 text-sm text-[#3c5231]" role="status">
          {bannerNotice}
        </div>
      )}

      {actionError && (
        <div className="mt-6 max-w-3xl border-l-2 border-[#b75c47] bg-[#f6eae4] px-4 py-3 text-sm text-[#813d30]" role="alert">
          {actionError}
        </div>
      )}

      {loading ? (
        <PageLoader label={copy.loading} />
      ) : error ? (
        <ErrorState message={error} onRetry={() => void reloadLetters()} />
      ) : letters.length === 0 ? (
        <section className="mx-auto mt-12 max-w-2xl border border-[#ddcfc0] bg-[#fffaf1] px-7 py-12 text-center shadow-[10px_10px_0_#ece1d4] sm:px-12 sm:py-16">
          <div className="relative mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-[#f0e1d4] text-[#a34f3d]">
            <Mail className="h-7 w-7" strokeWidth={1.35} />
            <Sparkles className="absolute -right-2 -top-2 h-5 w-5 text-[#b59267]" strokeWidth={1.3} />
          </div>
          <h2 className="mt-7 font-serif text-3xl leading-tight text-[#413b34]">
            {unavailable ? copy.unavailableTitle : copy.emptyTitle}
          </h2>
          <p className="mx-auto mt-4 max-w-md text-sm leading-7 text-[#6e685f]">
            {unavailable ? copy.unavailableBody : copy.emptyHint}
          </p>
        </section>
      ) : (
        <section className="mt-8 max-w-3xl" aria-label={copy.title}>
          {/* Chronicle Kind Filter */}
          <div className="mb-6 flex flex-wrap gap-2" role="tablist" aria-label={copy.title}>
            {(
              [
                { key: "all", label: copy.filterAll, count: filterCounts.all },
                { key: "milestones", label: copy.filterMilestones, count: filterCounts.milestones },
                { key: "open_when", label: copy.filterOpenWhen, count: filterCounts.open_when },
                { key: "time_capsule", label: copy.filterCapsule, count: filterCounts.time_capsule },
                { key: "reply", label: copy.filterReply, count: filterCounts.reply },
              ] as const
            )
              .filter((tab) => tab.key === "all" || tab.count > 0)
              .map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  role="tab"
                  aria-selected={filter === tab.key}
                  onClick={() => setFilter(tab.key)}
                  className={`min-h-9 rounded-full border px-3.5 text-xs font-medium transition-colors ${
                    filter === tab.key
                      ? "border-[#9e4837] bg-[#9e4837] text-white"
                      : "border-[#d8cfc2] bg-[#fffdf8] text-[#5c564e] hover:border-[#b9917f]"
                  }`}
                >
                  {tab.label} ({tab.count})
                </button>
              ))}
          </div>

          <ul className="space-y-5">
            {visibleLetters.map((letter, index) => {
              const expanded = expandedId === letter.id;
              const detail = details[letter.id];
              const unread = isUnreadLetter(letter);
              const timeLocked = isLetterTimeLocked(letter);
              const sealed = isLetterSealed(letter);
              const serialNum = letter.sequence_number || Math.max(1, letters.length - index);
              const serialLabel = `No. ${String(serialNum).padStart(2, "0")}`;
              const kindBadge = letterKindLabel(letter.letter_kind, locale);

              return (
                <li
                  key={letter.id}
                  className={`border transition-colors ${
                    timeLocked
                      ? "border-[#ddd2c4] bg-[#f7f2e9] shadow-[4px_4px_0_#eae2d6]"
                      : "border-[#ddcfc0] bg-[#fffaf1] shadow-[5px_5px_0_#eee4d8]"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => void openLetter(letter)}
                    aria-expanded={expanded}
                    aria-controls={`letter-${letter.id}`}
                    className="flex min-h-24 w-full items-start gap-4 px-5 py-5 text-left transition-colors hover:bg-[#fdf5e9]/70 sm:px-7"
                  >
                    <span
                      className={`mt-1 flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${
                        timeLocked
                          ? "bg-[#e7ded2] text-[#7c6f62]"
                          : sealed
                            ? "bg-[#a34f3d] text-[#fffaf1] shadow-sm"
                            : "bg-[#f0e1d4] text-[#a34f3d]"
                      }`}
                    >
                      {timeLocked ? (
                        <Hourglass className="h-4 w-4" strokeWidth={1.6} />
                      ) : sealed ? (
                        <Lock className="h-4 w-4" strokeWidth={1.6} />
                      ) : (
                        <Mail className="h-4 w-4" strokeWidth={1.5} />
                      )}
                    </span>

                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-[11px] font-semibold tracking-wider text-[#9c8c7c]">
                          {serialLabel}
                        </span>
                        <span className="rounded-full border border-[#dfd2c3] bg-[#f6ede2] px-2.5 py-0.5 text-[11px] font-medium text-[#7e4133]">
                          {kindBadge}
                        </span>
                        {letter.emotional_tag && !timeLocked && (
                          <span className="rounded-full bg-[#f0e7dc] px-2.5 py-0.5 text-[11px] text-[#6d6257]">
                            {letter.emotional_tag}
                          </span>
                        )}
                        {unread && (
                          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#a34f3d]">
                            <span className="h-2 w-2 rounded-full bg-[#b64f43]" aria-hidden="true" />
                            {copy.unread}
                          </span>
                        )}
                        <span className="text-xs text-[#817a70]">
                          {formatDate(letter.generated_at || letter.created_at, false, locale)}
                        </span>
                      </span>

                      <span className="mt-2 block font-serif text-2xl leading-tight text-[#413b34]">
                        {timeLocked
                          ? letter.letter_kind === "reply"
                            ? locale === "zh"
                              ? "一封正在路上的回信"
                              : "A slow-mail reply in transit"
                            : locale === "zh"
                              ? "封存中的未来时间胶囊"
                              : "Sealed Time Capsule"
                          : letter.letter_kind === "open_when" && sealed && letter.open_when_label
                            ? letter.open_when_label
                            : letter.title}
                      </span>

                      {letter.open_when_label && letter.letter_kind === "open_when" && !sealed && (
                        <span className="mt-1 block text-xs text-[#8a6d5c]">
                          {locale === "zh" ? `拆封时刻：${letter.open_when_label}` : `Opened for: ${letter.open_when_label}`}
                        </span>
                      )}

                      <span className="mt-2.5 inline-flex items-center gap-1.5 text-xs font-medium text-[#817a70]">
                        {timeLocked && letter.unlock_at ? (
                          <span className="inline-flex items-center gap-1.5 text-[#8a5a44]">
                            <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                            {formatUnlockCountdown(letter.unlock_at, locale)}
                          </span>
                        ) : sealed ? (
                          <span className="inline-flex items-center gap-1.5 font-semibold text-[#a34f3d]">
                            {copy.breakSeal} · {copy.sealedHint}
                          </span>
                        ) : expanded ? (
                          copy.close
                        ) : (
                          copy.open
                        )}
                      </span>
                    </span>

                    {expanded ? (
                      <ChevronUp className="mt-2 h-5 w-5 shrink-0 text-[#817a70]" />
                    ) : (
                      <ChevronDown className="mt-2 h-5 w-5 shrink-0 text-[#817a70]" />
                    )}
                  </button>

                  {expanded && (
                    <div id={`letter-${letter.id}`} className="border-t border-[#e4d6c8] px-6 py-7 sm:px-10 sm:py-9">
                      {timeLocked ? (
                        <div className="py-6 text-center">
                          <Hourglass className="mx-auto h-7 w-7 text-[#a37d68]" strokeWidth={1.4} />
                          <p className="mt-4 font-serif text-xl text-[#4b433a]">
                            {letter.unlock_at ? formatUnlockCountdown(letter.unlock_at, locale) : copy.lockedHint}
                          </p>
                          <p className="mt-2 text-xs leading-6 text-[#7d746a]">{copy.lockedHint}</p>
                        </div>
                      ) : loadingLetterId === letter.id ? (
                        <div className="flex min-h-28 items-center justify-center gap-3 text-sm text-[#756f66]" role="status">
                          <Loader2 className="h-4 w-4 animate-spin" />
                          {copy.letterLoading}
                        </div>
                      ) : detailError ? (
                        <div className="text-sm text-[#813d30]" role="alert">
                          <p>{detailError}</p>
                          <button
                            type="button"
                            onClick={() => void openLetter(letter, true)}
                            className="mt-4 min-h-11 border border-[#b75c47] px-4 font-medium"
                          >
                            {copy.retry}
                          </button>
                        </div>
                      ) : detail ? (
                        <article>
                          {/* Companion ambient setting */}
                          {detail.written_setting && (
                            <p className="mb-6 border-l-2 border-[#dfc7b3] pl-3.5 font-serif text-sm italic text-[#7c6a5c]">
                              {copy.settingPrefix} {detail.written_setting}
                            </p>
                          )}

                          {/* Paragraphs with authentic handwritten strikethrough + per-paragraph Quote-to-Chat */}
                          <div className="space-y-5 font-serif text-[17px] leading-9 text-[#413b34]">
                            {detail.content
                              .split(/\n{2,}/)
                              .map((p) => p.trim())
                              .filter(Boolean)
                              .map((paragraph, pIdx) => {
                                const spans = parseLetterSpans(paragraph);
                                const hasStruck = hasCrossedOutTrace(paragraph);
                                const quoteParam = cleanLetterQuote(paragraph).slice(0, 110);
                                return (
                                  <div key={pIdx} className="group">
                                    <p className="whitespace-pre-wrap">
                                      {spans.map((span, sIdx) =>
                                        span.struck ? (
                                          <del
                                            key={sIdx}
                                            className="mx-0.5 text-[#8c7e70] decoration-[#a34f3d]/75 decoration-[1.5px] opacity-85"
                                          >
                                            {span.text}
                                          </del>
                                        ) : (
                                          <span key={sIdx}>{span.text}</span>
                                        ),
                                      )}
                                    </p>
                                    <div
                                      className={`mt-1 transition-opacity ${
                                        hasStruck ? "opacity-90" : "opacity-0 group-hover:opacity-100 focus-within:opacity-100"
                                      }`}
                                    >
                                      <Link
                                        href={`/chat?letter=${encodeURIComponent(detail.id)}&quote=${encodeURIComponent(quoteParam)}`}
                                        className="inline-flex items-center gap-1 font-sans text-[11px] font-medium text-[#9d5443] hover:text-[#7c3727] hover:underline"
                                      >
                                        <Quote className="h-3 w-3" aria-hidden="true" />
                                        {hasStruck ? copy.quoteStruckToChat : copy.quoteToChat}
                                      </Link>
                                    </div>
                                  </div>
                                );
                              })}
                          </div>

                          {/* Saved User Reply Slip OR Slow-Mail Reply Composer */}
                          <div className="mt-8 border-t border-[#e4d6c8] pt-6">
                            {detail.user_reply ? (
                              <div className="rounded-xl border border-[#e3d7c9] bg-[#f8f2e7] p-4 sm:p-5">
                                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#7c6c5d]">
                                  <span className="font-semibold text-[#6b3c2f]">{copy.yourReplyLabel}</span>
                                  {detail.user_replied_at && (
                                    <span>{formatDate(detail.user_replied_at, false, locale)}</span>
                                  )}
                                </div>
                                <p className="mt-2.5 whitespace-pre-wrap text-sm leading-7 text-[#453f38]">
                                  {detail.user_reply}
                                </p>
                              </div>
                            ) : replyOpenFor === detail.id ? (
                              <div className="space-y-3 rounded-xl border border-[#decbb9] bg-[#faf4ea] p-4 sm:p-5">
                                <textarea
                                  rows={4}
                                  value={replyText}
                                  onChange={(e) => setReplyText(e.target.value)}
                                  maxLength={2000}
                                  placeholder={copy.replyPlaceholder}
                                  className="w-full resize-y rounded-lg border border-[#d8cfc2] bg-[#fffdf8] px-3.5 py-2.5 text-sm leading-6 text-[#282621] outline-none focus:border-[#a34f3d]"
                                />
                                <div className="flex flex-wrap items-center justify-between gap-3">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="mr-1 text-xs text-[#756b60]">{copy.replyDelayLabel}:</span>
                                    {(
                                      [
                                        { hours: 0, label: copy.delayNow },
                                        { hours: 6, label: copy.delay6h },
                                        { hours: 24, label: copy.delay24h },
                                      ] as const
                                    ).map((opt) => (
                                      <button
                                        key={opt.hours}
                                        type="button"
                                        onClick={() => setReplyDelay(opt.hours)}
                                        className={`rounded-full border px-3 py-1 text-xs transition-colors ${
                                          replyDelay === opt.hours
                                            ? "border-[#a34f3d] bg-[#a34f3d] text-white"
                                            : "border-[#d8cfc2] bg-[#fffdf8] text-[#5e564d] hover:border-[#a34f3d]"
                                        }`}
                                      >
                                        {opt.label}
                                      </button>
                                    ))}
                                  </div>
                                  <div className="flex items-center gap-2">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setReplyOpenFor(null);
                                        setReplyText("");
                                      }}
                                      className="min-h-10 px-3 text-xs text-[#756b60] hover:text-[#282621]"
                                    >
                                      {copy.cancel}
                                    </button>
                                    <button
                                      type="button"
                                      disabled={replyBusy || replyText.trim().length < 2}
                                      onClick={() => void handleSendReply(detail)}
                                      className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-[#a34f3d] px-4 text-xs font-semibold text-white transition-colors hover:bg-[#893f31] disabled:cursor-not-allowed disabled:opacity-50"
                                    >
                                      {replyBusy ? (
                                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                      ) : (
                                        <Send className="h-3.5 w-3.5" />
                                      )}
                                      {replyBusy ? copy.replySending : copy.replySend}
                                    </button>
                                  </div>
                                </div>
                              </div>
                            ) : null}

                            {/* Footer action bar */}
                            <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
                              <div className="flex flex-wrap items-center gap-2.5">
                                <Link
                                  href={`/chat?letter=${encodeURIComponent(detail.id)}`}
                                  className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#a34f3d] px-4 text-xs font-semibold text-white transition-colors hover:bg-[#893f31]"
                                >
                                  <MessageCircle className="h-3.5 w-3.5" aria-hidden="true" />
                                  {copy.talkAboutLetter}
                                </Link>
                                {!detail.user_reply && replyOpenFor !== detail.id && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setReplyOpenFor(detail.id);
                                      setReplyText("");
                                    }}
                                    className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-[#d8c5b4] bg-[#fdf7ed] px-4 text-xs font-semibold text-[#6e3a2c] transition-colors hover:border-[#a34f3d]"
                                  >
                                    <Feather className="h-3.5 w-3.5" aria-hidden="true" />
                                    {copy.replyToggle}
                                  </button>
                                )}
                              </div>
                              <button
                                type="button"
                                onClick={() => setDeleting(letter)}
                                className="inline-flex min-h-11 items-center gap-2 px-3 text-xs font-medium text-[#9e4837] hover:bg-[#f6eae4]"
                              >
                                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                {copy.delete}
                              </button>
                            </div>
                          </div>
                        </article>
                      ) : null}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {deleting && (
        <ConfirmDialog
          title={copy.deleteTitle}
          description={`“${deleting.title}”\n${copy.deleteBody}`}
          confirmLabel={copy.deleteConfirm}
          busy={deleteBusy}
          onCancel={() => setDeleting(null)}
          onConfirm={() => void deleteLetter()}
        />
      )}
    </>
  );
}
