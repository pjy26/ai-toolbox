"use client";

import Link from "next/link";
import { useMemo } from "react";
import { useConsoleQuery } from "@/components/console-query";
import { ArrowRight, ChevronRight, CloudMoon, Mail, MessageCircle, Sparkles } from "lucide-react";
import { AmaraPresence } from "@/components/amara-presence";
import { Companion, Dream, ErrorState, formatDate, getLiveState, isFreshState, Memory, PageLoader, RelationshipEvent } from "@/components/amara-ui";
import { useLocale } from "@/components/locale-provider";
import { consoleCopy } from "@/lib/console-copy";
import { amaraMomentText, momentTypeLabel } from "@/lib/amara-moments";
import { firstPersonMemory, firstPersonNote } from "@/lib/memory-display";
import { classifyMemoryCategory, getMemoryCategoryMeta } from "@/lib/memory-categories";

type TodayMeta = {
  date: string;
  yesterdayDate: string;
  timezone: string;
  chattedToday: boolean;
  thread: string | null;
  threadAt: string | null;
  liveState: Record<string, unknown> | null;
  hasEarlierDreams: boolean;
  unreadLettersCount: number;
  todayMemoriesTotal?: number;
};

type HomeResponse = {
  companion: Companion | null;
  membership: { isMember: boolean; tier: "free" | "plus" | "premium"; membershipType: string | null; expiresAt: string | null };
  latestDream: Dream | null;
  recentMemories: Memory[];
  recentEvents: RelationshipEvent[];
  today: TodayMeta | null;
};

function eventText(event: RelationshipEvent) {
  return event.summary || event.content || event.description || event.title || null;
}

export default function DashboardPage() {
  const { locale } = useLocale();
  const copy = consoleCopy[locale].today;
  const homePath = useMemo(() => {
    try {
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
      return tz ? `/api/app/home?timezone=${encodeURIComponent(tz)}` : "/api/app/home";
    } catch {
      return "/api/app/home";
    }
  }, []);
  const { data, loading, errorMessage: error, mutate: load } = useConsoleQuery<HomeResponse>(homePath);

  return (
    <>
      {loading ? <PageLoader /> : error ? <ErrorState message={error} onRetry={() => void load()} /> : data?.companion ? <DashboardContent data={data} /> : (
        <div className="py-16 text-center">
          <h1 className="font-serif text-4xl">{copy.startTitle}</h1>
          <p className="mt-4 text-[#6e685f]">{copy.noCompanion}</p>
          <Link href="/chat" className="mt-7 inline-flex min-h-12 items-center rounded-[10px] bg-[#a34f3d] px-6 text-sm font-semibold text-white">{copy.start}</Link>
        </div>
      )}
    </>
  );
}

function DashboardContent({ data }: { data: HomeResponse }) {
  const { locale } = useLocale();
  const copy = consoleCopy[locale].today;
  const { companion, membership, latestDream, recentMemories, recentEvents, today } = data;
  if (!companion) return null;

  const name = companion.companion_name || "Amavey";
  const chattedToday = Boolean(today?.chattedToday);
  const todayLiveState = getLiveState(today?.liveState);
  const freshTodayState = chattedToday && isFreshState(todayLiveState.updatedAt, companion.last_active_at);
  const todayThread = today?.thread || null;
  const todayThreadDate = today?.threadAt || companion.last_active_at;
  const unreadLettersCount = today?.unreadLettersCount || 0;
  const todayLabel = today?.date ? formatDate(today.date, false, locale) : null;

  const heroSubtitle = chattedToday
    ? (freshTodayState && todayLiveState.text
        ? todayLiveState.text
        : todayLiveState.text
          ? `${copy.lastTime} ${todayLiveState.text}`
          : copy.chattedTodayNote)
    : companion.last_active_at
      ? `${copy.lastConnected} ${formatDate(companion.last_active_at, false, locale)}。${copy.pickUp}`
      : copy.noWords;

  return (
    <>
      <section className="relative overflow-hidden rounded-2xl border border-[#dccfc0] bg-[#eee2d5] px-6 py-9 sm:px-10 sm:py-11">
        <div className="relative max-w-2xl">
          <div className="mb-4 flex items-center gap-3">
            <AmaraPresence size={38} autoplay ariaLabel={name} />
            <p className="text-xs text-[#7d5a4b]">
              {companion.user_nickname ? `${companion.user_nickname}` : name}
              {todayLabel ? ` · ${todayLabel}` : ""}
            </p>
          </div>
          <h1 className="font-serif text-4xl leading-tight tracking-[-0.03em] text-[#282621] sm:text-5xl">
            {copy.title}
          </h1>
          <p className="mt-4 max-w-xl text-base leading-7 text-[#5c4f48]">{heroSubtitle}</p>
          <div className="mt-7 flex flex-wrap items-center gap-3">
            <Link
              href="/chat"
              className="inline-flex min-h-12 w-full items-center justify-center gap-2.5 rounded-[10px] bg-[#9e4837] px-6 text-sm font-semibold text-white transition-colors hover:bg-[#833a2c] sm:w-auto"
            >
              <MessageCircle className="h-4 w-4" aria-hidden="true" />
              {copy.continue} {name}
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
            {unreadLettersCount > 0 && membership.tier !== "free" && (
              <Link
                href="/letters"
                className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-[10px] border border-[#c8a894] bg-[#fffaf2] px-5 text-sm font-medium text-[#813d30] transition-colors hover:bg-[#f6eae4] sm:w-auto"
              >
                <Mail className="h-4 w-4 text-[#a34f3d]" aria-hidden="true" />
                <span>{copy.unreadLetter}</span>
                <span className="ml-1 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-[#a34f3d] px-1.5 text-[11px] font-semibold text-white">
                  {unreadLettersCount}
                </span>
              </Link>
            )}
          </div>
        </div>
      </section>

      {todayThread && (
        <section className="border-b border-[#ded7cc] py-8 sm:py-9" aria-labelledby="last-thread-title">
          <div className="flex items-center justify-between gap-4">
            <h2 id="last-thread-title" className="text-xs font-medium text-[#817a70]">{copy.thread}</h2>
            <span className="text-xs text-[#817a70]">{formatDate(todayThreadDate, true, locale)}</span>
          </div>
          <Link href="/chat" className="group mt-3 flex items-center justify-between gap-5">
            <p className="max-w-3xl font-serif text-2xl leading-8 text-[#37332d] group-hover:text-[#923f30] sm:text-3xl sm:leading-10">{todayThread}</p>
            <ChevronRight className="h-5 w-5 shrink-0 text-[#a34f3d]" aria-hidden="true" />
          </Link>
        </section>
      )}

      <div className={`grid ${membership.tier !== "free" ? "lg:grid-cols-2 lg:gap-x-12" : ""}`}>
        {membership.tier !== "free" && (
          <section className="border-b border-[#ded7cc] py-8 sm:py-9">
            <div className="flex items-center justify-between gap-4">
              <h2 className="text-xs font-medium text-[#817a70]">{copy.latestDream}</h2>
              <Link href="/dreams" className="min-h-10 py-2 text-xs font-medium text-[#923f30] hover:underline">{copy.allDreams}</Link>
            </div>
            {latestDream ? (
              <div className="pt-3">
                <Link href={`/dreams/${latestDream.id}`} className="group block">
                  <h3 className="font-serif text-3xl leading-tight text-[#37332d] group-hover:text-[#923f30]">{latestDream.title || consoleCopy[locale].dreams.untitled}</h3>
                  <p className="mt-3 line-clamp-3 text-sm leading-7 text-[#6e685f]">{latestDream.content}</p>
                  <p className="mt-3 text-xs text-[#817a70]">{formatDate(latestDream.local_date || latestDream.generated_at || latestDream.created_at, false, locale)}</p>
                </Link>
                <div className="mt-5 flex flex-wrap items-center gap-4">
                  <Link href={`/dreams/${latestDream.id}`} className="text-xs font-medium text-[#923f30] underline underline-offset-4">
                    {copy.readDream}
                  </Link>
                </div>
              </div>
            ) : (
              <div className="pt-4">
                <CloudMoon className="h-5 w-5 text-[#a98a78]" strokeWidth={1.4} />
                <p className="mt-3 font-serif text-2xl">{copy.quietNight}</p>
                <p className="mt-1.5 max-w-md text-sm leading-6 text-[#6e685f]">{copy.quietBody}</p>
                {today?.hasEarlierDreams && (
                  <p className="mt-3 text-xs leading-6 text-[#817a70]">
                    <Link href="/dreams" className="font-medium text-[#923f30] underline underline-offset-4">{copy.allDreams}</Link>
                  </p>
                )}
              </div>
            )}
          </section>
        )}

        <section className="border-b border-[#ded7cc] py-8 sm:py-9">
          <div className="flex items-center justify-between gap-4">
            <h2 className="text-xs font-medium text-[#817a70]">
              {copy.remembered}
              {(today?.todayMemoriesTotal ?? recentMemories.length) > 0
                ? ` · ${today?.todayMemoriesTotal ?? recentMemories.length}`
                : ""}
            </h2>
            <Link href="/memories" className="min-h-10 py-2 text-xs font-medium text-[#923f30] hover:underline">{copy.review}</Link>
          </div>
          {recentMemories.length > 0 ? (
            <ul className="mt-2 divide-y divide-[#e4ddd3]">
              {recentMemories.slice(0, 10).map((memory) => {
                const voiceKind = (memory as Memory & { voice_kind?: "view" | "interest" | "plan" | "shared" }).voice_kind;
                const catId = memory.category || classifyMemoryCategory(memory);
                const catLabel = voiceKind
                  ? consoleCopy[locale].memories.voiceKindLabels[voiceKind]
                  : getMemoryCategoryMeta(catId)[locale].shortTitle;
                const voice = memory as Memory & { voice_quote?: string; voice_speaker?: "user" | "amara" };
                const text = voiceKind
                  ? firstPersonMemory({ quote: voice.voice_quote ?? memory.summary, speaker: voice.voice_speaker }, locale)
                  : firstPersonNote(memory.summary, locale);
                return (
                  <li key={memory.id} className="py-4">
                    <p className="text-sm leading-6 text-[#49453e]">{text}</p>
                    <p className="mt-1.5 text-xs text-[#817a70]">
                      {catLabel} · {formatDate(memory.updated_at || memory.created_at, true, locale)}
                    </p>
                  </li>
                );
              })}
            </ul>
          ) : (
            <div className="pt-4">
              <Sparkles className="h-5 w-5 text-[#a98a78]" strokeWidth={1.4} />
              <p className="mt-3 font-serif text-2xl">{copy.nothingSaved}</p>
              <p className="mt-1.5 max-w-md text-sm leading-6 text-[#6e685f]">{copy.nothingBody}</p>
            </div>
          )}
        </section>
      </div>

      {membership.tier !== "free" && (
        <section className="py-8 sm:py-9">
          <div className="flex items-end justify-between gap-4">
            <h2 className="font-serif text-2xl text-[#282621]">{copy.moments}</h2>
            <Link href="/moments" className="min-h-10 py-2 text-xs font-medium text-[#923f30] hover:underline">{copy.allMoments}</Link>
          </div>
          {recentEvents.length > 0 ? (
            <ol className="mt-6 border-l border-[#cfc5b7] pl-6 sm:ml-2">
              {recentEvents.slice(0, 5).map((event) => (
                <li key={event.id} className="relative pb-6 last:pb-0">
                  <span className="absolute -left-[29px] top-1.5 h-2.5 w-2.5 rounded-full border-2 border-[#f8f5ef] bg-[#a34f3d] ring-1 ring-[#a34f3d]" />
                  <div className="flex flex-wrap items-center gap-2 text-xs text-[#817a70]">
                    <span>{formatDate(event.occurred_at || event.created_at, true, locale)}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-medium text-[#94513f]">{momentTypeLabel(event.event_type, locale)}</span>
                  </div>
                  <p className="mt-1.5 max-w-3xl text-sm leading-6 text-[#49453e]">
                    {event.voice_speaker ? firstPersonMemory({quote: eventText(event) ?? "", speaker: event.voice_speaker}, locale) : amaraMomentText(eventText(event), companion.user_nickname || (locale === "zh" ? "你" : "you"), locale) || momentTypeLabel(event.event_type, locale)}
                  </p>
                </li>
              ))}
            </ol>
          ) : (
            <p className="mt-4 text-sm leading-6 text-[#6e685f]">{copy.noMoments}</p>
          )}
        </section>
      )}
    </>
  );
}
