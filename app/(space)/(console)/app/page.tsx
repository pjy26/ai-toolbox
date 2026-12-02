"use client";

import Link from "next/link";
import { useMemo } from "react";
import { useConsoleQuery } from "@/components/console-query";
import { ArrowRight, ChevronRight, CloudMoon, Crown, Mail, MessageCircle, Sparkles } from "lucide-react";
import { Companion, Dream, ErrorState, formatDate, getLiveState, ImaginationLabel, isFreshState, Memory, PageLoader, RelationshipEvent } from "@/components/amara-ui";
import { useLocale } from "@/components/locale-provider";
import { consoleCopy } from "@/lib/console-copy";
import { amaraMomentText, momentTypeLabel } from "@/lib/amara-moments";
import { displayMemoryText } from "@/lib/memory-display";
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
          <Link href="/chat" className="mt-7 inline-flex min-h-12 items-center bg-[#a34f3d] px-6 text-sm font-semibold text-white">{copy.start}</Link>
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

  const name = companion.companion_name || "Amara";
  const chattedToday = Boolean(today?.chattedToday);
  const todayLiveState = getLiveState(today?.liveState);
  const freshTodayState = chattedToday && isFreshState(todayLiveState.updatedAt, companion.last_active_at);
  // Only show a conversation thread recorded TODAY — never stale topics from days ago.
  const todayThread = today?.thread || null;
  const todayThreadDate = today?.threadAt || companion.last_active_at;
  const unreadLettersCount = today?.unreadLettersCount || 0;
  const todayLabel = today?.date ? formatDate(today.date, false, locale) : null;

  const planNames: Record<string, string> = locale === "zh"
    ? { weekly: "Plus", monthly: "Plus", yearly: "Plus", plus_trial: "Plus 体验", plus_monthly: "Plus 月付", plus_yearly: "Plus 年付", premium_monthly: "Premium 月付", premium_yearly: "Premium 年付" }
    : { weekly: "Plus", monthly: "Plus", yearly: "Plus", plus_trial: "Plus Trial", plus_monthly: "Plus Monthly", plus_yearly: "Plus Yearly", premium_monthly: "Premium Monthly", premium_yearly: "Premium Yearly" };
  const membershipLabel = membership.isMember ? planNames[membership.membershipType || ""] || "Amara Plus" : copy.free;
  const stage = typeof companion.relationship_stage === "number"
    ? (locale === "zh" ? `第 ${companion.relationship_stage} 章` : `Chapter ${companion.relationship_stage}`)
    : typeof companion.relationship_stage === "string" && companion.relationship_stage.trim()
      ? companion.relationship_stage.replaceAll("_", " ")
      : copy.ongoing;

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
      <section className="relative overflow-hidden border border-[#dccfc0] bg-[#eee2d5] px-6 py-9 sm:px-10 sm:py-12">
        <div className="absolute -right-8 -top-10 h-40 w-40 rounded-full border border-[#c8a894]/50 sm:right-8" aria-hidden="true" />
        <div className="absolute -right-1 -top-3 h-28 w-28 rounded-full border border-[#c8a894]/40 sm:right-12" aria-hidden="true" />
        <div className="relative max-w-2xl">
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-xs font-semibold uppercase tracking-[0.19em] text-[#94513f]">
              {companion.user_nickname ? `${copy.welcome}, ${companion.user_nickname}` : copy.welcome}
              {todayLabel ? ` · ${todayLabel}` : ""}
            </p>
            <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold ${membership.isMember ? "border-[#c8a265] bg-[#fff7e6] text-[#805a25]" : "border-[#d8cfc2] bg-[#fffdf8] text-[#756f66]"}`} title={membership.expiresAt ? `${locale === "zh" ? "有效期至" : "Valid until"} ${formatDate(membership.expiresAt, true, locale)}` : membershipLabel}>
              {membership.isMember && <Crown className="h-3.5 w-3.5" aria-hidden="true" />}{membershipLabel}
            </span>
          </div>
          <h1 className="mt-4 font-serif text-4xl leading-tight tracking-[-0.035em] sm:text-5xl">{copy.title}</h1>
          <div className="mt-6 flex items-center gap-3 text-sm text-[#6e574d]"><span className="font-medium text-[#41352f]">{name}</span><span aria-hidden="true">·</span><span className="capitalize">{stage}</span></div>
          <p className="mt-4 max-w-xl text-base leading-7 text-[#66574f]">{heroSubtitle}</p>
          <div className="mt-8 flex flex-wrap items-center gap-3">
            <Link href={`/chat?role=${encodeURIComponent(companion.relationship_type)}`} className="inline-flex min-h-12 w-full items-center justify-center gap-3 bg-[#9e4837] px-6 text-sm font-semibold text-white transition-colors hover:bg-[#833a2c] sm:w-auto">
              <MessageCircle className="h-4 w-4" aria-hidden="true" />{copy.continue} {name}<ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
            {unreadLettersCount > 0 && membership.tier !== "free" && (
              <Link href="/letters" className="inline-flex min-h-12 w-full items-center justify-center gap-2 border border-[#c8a894] bg-[#fffaf2] px-5 text-sm font-medium text-[#813d30] transition-colors hover:bg-[#f6eae4] sm:w-auto">
                <Mail className="h-4 w-4 text-[#a34f3d]" aria-hidden="true" />
                <span>{copy.unreadLetter}</span>
                <span className="ml-1 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-[#a34f3d] px-1.5 text-[11px] font-semibold text-white">{unreadLettersCount}</span>
              </Link>
            )}
          </div>
        </div>
      </section>

      {todayThread && (
        <section className="border-b border-[#ded7cc] py-8 sm:py-10" aria-labelledby="last-thread-title">
          <div className="flex items-center justify-between gap-4">
            <h2 id="last-thread-title" className="text-xs font-semibold uppercase tracking-[0.17em] text-[#817a70]">{copy.thread}</h2>
            <span className="text-xs text-[#817a70]">{formatDate(todayThreadDate, true, locale)}</span>
          </div>
          <Link href={`/chat?role=${encodeURIComponent(companion.relationship_type)}`} className="group mt-4 flex items-center justify-between gap-5">
            <p className="max-w-3xl font-serif text-2xl leading-8 text-[#37332d] group-hover:text-[#923f30] sm:text-3xl sm:leading-10">{todayThread}</p>
            <ChevronRight className="h-5 w-5 shrink-0 text-[#a34f3d]" aria-hidden="true" />
          </Link>
        </section>
      )}

      <div className="grid lg:grid-cols-2 lg:gap-x-12">
        <section className="border-b border-[#ded7cc] py-9 sm:py-10">
          <div className="flex items-center justify-between gap-4">
            <h2 className="text-xs font-semibold uppercase tracking-[0.17em] text-[#817a70]">{copy.latestDream}</h2>
            <Link href="/dreams" className="min-h-11 py-3 text-xs font-semibold text-[#923f30] hover:underline">{copy.allDreams}</Link>
          </div>
          {membership.tier === "free" ? (
            <Link href="/dreams" className="block pt-5">
              <CloudMoon className="h-6 w-6 text-[#a98a78]" strokeWidth={1.4} />
              <p className="mt-4 font-serif text-2xl">Plus · {consoleCopy[locale].dreams.title}</p>
              <p className="mt-2 max-w-md text-sm leading-6 text-[#6e685f]">{locale === "zh" ? "由你们的情绪线索启发。点此了解 Plus。" : "Inspired by your shared emotional threads. Open to explore Plus."}</p>
            </Link>
          ) : latestDream ? (
            <div className="pt-3">
              <Link href={`/dreams/${latestDream.id}`} className="group block">
                <ImaginationLabel />
                <h3 className="mt-4 font-serif text-3xl leading-tight text-[#37332d] group-hover:text-[#923f30]">{latestDream.title || consoleCopy[locale].dreams.untitled}</h3>
                <p className="mt-3 line-clamp-3 text-sm leading-7 text-[#6e685f]">{latestDream.content}</p>
                <p className="mt-4 text-xs text-[#817a70]">{formatDate(latestDream.local_date || latestDream.generated_at || latestDream.created_at, false, locale)}</p>
              </Link>
              <div className="mt-5 flex flex-wrap items-center gap-4">
                <Link href={`/chat?dream=${encodeURIComponent(latestDream.id)}`} className="inline-flex min-h-10 items-center gap-2 bg-[#9e4837] px-4 text-xs font-semibold text-white transition-colors hover:bg-[#833a2c]">
                  <MessageCircle className="h-3.5 w-3.5" aria-hidden="true" />{copy.talkAboutDream}
                </Link>
                <Link href={`/dreams/${latestDream.id}`} className="text-xs font-semibold text-[#923f30] underline underline-offset-4">
                  {copy.readDream}
                </Link>
              </div>
            </div>
          ) : (
            <div className="pt-5">
              <CloudMoon className="h-6 w-6 text-[#a98a78]" strokeWidth={1.4} />
              <p className="mt-4 font-serif text-2xl">{copy.quietNight}</p>
              <p className="mt-2 max-w-md text-sm leading-6 text-[#6e685f]">{copy.quietBody}</p>
              {today?.hasEarlierDreams && (
                <p className="mt-3 text-xs leading-6 text-[#817a70]">
                  {copy.earlierDreamsHint}{" "}
                  <Link href="/dreams" className="font-semibold text-[#923f30] underline underline-offset-4">{copy.allDreams}</Link>
                </p>
              )}
            </div>
          )}
        </section>

        <section className="border-b border-[#ded7cc] py-9 sm:py-10">
          <div className="flex items-center justify-between gap-4">
            <h2 className="text-xs font-semibold uppercase tracking-[0.17em] text-[#817a70]">{copy.remembered}</h2>
            <Link href="/memories" className="min-h-11 py-3 text-xs font-semibold text-[#923f30] hover:underline">{copy.review}</Link>
          </div>
          {recentMemories.length > 0 ? (
            <ul className="mt-2 divide-y divide-[#e4ddd3]">
              {recentMemories.slice(0, 4).map((memory) => {
                const catId = memory.category || classifyMemoryCategory(memory);
                const catLabel = getMemoryCategoryMeta(catId)[locale].shortTitle;
                return (
                  <li key={memory.id} className="py-4">
                    <span className="inline-block rounded-full border border-[#dccfc0] bg-[#f6efe6] px-2.5 py-0.5 text-[11px] font-medium text-[#813d30]">{catLabel}</span>
                    <p className="mt-2 text-sm leading-6 text-[#49453e]">{displayMemoryText(memory.summary, locale)}</p>
                    <p className="mt-1 text-xs text-[#817a70]">{copy.updated} {formatDate(memory.updated_at || memory.created_at, true, locale)}</p>
                  </li>
                );
              })}
            </ul>
          ) : (
            <div className="pt-5">
              <Sparkles className="h-6 w-6 text-[#a98a78]" strokeWidth={1.4} />
              <p className="mt-4 font-serif text-2xl">{copy.nothingSaved}</p>
              <p className="mt-2 max-w-md text-sm leading-6 text-[#6e685f]">{copy.nothingBody}</p>
            </div>
          )}
        </section>
      </div>

      <section className="py-9 sm:py-10">
        <div className="flex items-end justify-between gap-4">
          <div>
            <h2 className="text-xs font-semibold uppercase tracking-[0.17em] text-[#817a70]">{copy.moments}</h2>
            <p className="mt-3 font-serif text-3xl">{copy.momentsTitle}</p>
          </div>
          <Link href="/moments" className="min-h-11 py-3 text-xs font-semibold text-[#923f30] hover:underline">{copy.allMoments}</Link>
        </div>
        {membership.tier === "free" ? (
          <Link href="/moments" className="mt-6 block border-t border-[#ded7cc] pt-6 text-sm leading-6 text-[#6e685f]">
            <span className="font-semibold text-[#923f30]">Plus</span> · {locale === "zh" ? "打开共同瞬间，看看你们如何一起走到这里。" : "Open your shared moments and see how your relationship has grown."}
          </Link>
        ) : recentEvents.length > 0 ? (
          <ol className="mt-7 border-l border-[#cfc5b7] pl-6 sm:ml-2">
            {recentEvents.slice(0, 5).map((event) => (
              <li key={event.id} className="relative pb-7 last:pb-0">
                <span className="absolute -left-[29px] top-1.5 h-2.5 w-2.5 rounded-full border-2 border-[#f8f5ef] bg-[#a34f3d] ring-1 ring-[#a34f3d]" />
                <div className="flex flex-wrap items-center gap-2 text-xs text-[#817a70]">
                  <span>{formatDate(event.occurred_at || event.created_at, true, locale)}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-medium text-[#94513f]">{momentTypeLabel(event.event_type, locale)}</span>
                </div>
                <p className="mt-2 max-w-3xl text-sm leading-6 text-[#49453e]">{amaraMomentText(eventText(event), companion.user_nickname || (locale === "zh" ? "你" : "you"), locale) || momentTypeLabel(event.event_type, locale)}</p>
              </li>
            ))}
          </ol>
        ) : (
          <p className="mt-6 border-t border-[#ded7cc] pt-6 text-sm leading-6 text-[#6e685f]">{copy.noMoments}</p>
        )}
      </section>
    </>
  );
}
