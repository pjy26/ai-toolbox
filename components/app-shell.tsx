"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useSessionContext } from "@supabase/auth-helpers-react";
import { useEffect, useState } from "react";
import { ArrowRight, BookOpen, Check, CloudMoon, Home, LockKeyhole, Mail, Menu, MessageCircle, Network, PawPrint, Settings, Sparkles, UsersRound, X } from "lucide-react";
import { PageLoader } from "@/components/amara-ui";
import { MamoEasterEgg } from "@/components/pet/mamo-easter-egg";
import { useConsoleQuery } from "@/components/console-query";
import type { PetResponse } from "@/lib/pet";
import { AmaraLogo } from "@/components/amara-brand";
import { LocaleToggle, useLocale } from "@/components/locale-provider";
import { useMembership } from "@/components/membership-provider";
import { consoleCopy } from "@/lib/console-copy";
import { letterUnreadCountFromEvent } from "@/lib/letter";
import { relationshipCopy } from "@/lib/relationship-copy";
import { canAccessConsoleFeature, requiredTierForFeature, type ConsoleFeature } from "@/lib/access";

const navigation = [
  { href: "/chat", key: "chat", icon: MessageCircle },
  { href: "/app", key: "today", icon: Home },
  { href: "/memories", key: "about", icon: Sparkles },
  { href: "/people", key: "people", icon: UsersRound },
  { href: "/moments", key: "moments", icon: BookOpen },
  { href: "/pet", key: "pet", icon: PawPrint },
  { href: "/dreams", key: "dreams", icon: CloudMoon },
  { href: "/letters", key: "letters", icon: Mail },
  { href: "/insights", key: "insights", icon: Network },
  { href: "/settings", key: "settings", icon: Settings },
] as const;

type NavItem = (typeof navigation)[number];

const lockedRoutes: Record<string, Exclude<ConsoleFeature, "today" | "about" | "people">> = {
  "/moments": "moments",
  "/dreams": "dreams",
  "/letters": "letters",
  "/insights": "insights",
};

const mobileLabels = {
  en: { chat: "Chat", today: "Today", about: "Memories", people: "People", moments: "Chronicles", pet: "Pet", dreams: "Dreams", letters: "Letters", insights: "Portrait", settings: "Settings" },
  zh: { chat: "对话", today: "今天", about: "记忆", people: "人物", moments: "手记", pet: "宠物", dreams: "梦境", letters: "信件", insights: "关于你", settings: "设置" },
};

function Wordmark({ surprise = false }: { surprise?: boolean }) {
  return (
    <Link href="/app" className="relative inline-flex min-h-10 items-center" aria-label="Amara home">
      <AmaraLogo height={26} decorative />
      {surprise && <MamoEasterEgg variant="ear" />}
    </Link>
  );
}

function LetterDot({ show, label }: { show: boolean; label: string }) {
  if (!show) return null;
  return <span className="ml-auto h-2 w-2 shrink-0 rounded-full bg-[#b64f43]" aria-label={label} title={label} />;
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { session, isLoading } = useSessionContext();
  const { locale } = useLocale();
  const membership = useMembership();
  const { data: petState } = useConsoleQuery<PetResponse>("/api/pet");
  const surprise = Boolean(petState && !petState.pet && !petState.declined);
  const copy = consoleCopy[locale];
  const relationship = relationshipCopy[locale];
  const [unreadLetters, setUnreadLetters] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const userId = session?.user.id;
  const lockedFeature = Object.entries(lockedRoutes).find(([route]) => pathname === route || pathname.startsWith(`${route}/`))?.[1];
  const showLock = Boolean(lockedFeature && !canAccessConsoleFeature(membership.tier, lockedFeature) && !membership.loading);

  useEffect(() => { setMoreOpen(false); }, [pathname]);
  useEffect(() => {
    if (!moreOpen) return;
    const close = (event: KeyboardEvent) => { if (event.key === "Escape") setMoreOpen(false); };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [moreOpen]);

  useEffect(() => {
    let cancelled = false;
    let eventVersion = 0;
    const controller = new AbortController();
    const update = (event: Event) => {
      const count = letterUnreadCountFromEvent((event as CustomEvent<unknown>).detail);
      if (count === null) return;
      eventVersion += 1;
      setUnreadLetters(count > 0);
    };
    window.addEventListener("amara:letters-unread", update);

    if (!userId || membership.tier === "free") {
      setUnreadLetters(false);
    } else {
      const versionAtStart = eventVersion;
      fetch("/api/letters/unread-count", { cache: "no-store", signal: controller.signal })
        .then(async (response) => {
          if (!response.ok) return;
          const data = await response.json() as { unreadCount?: unknown };
          if (!cancelled && versionAtStart === eventVersion && typeof data.unreadCount === "number") setUnreadLetters(data.unreadCount > 0);
        })
        .catch(() => { /* Optional unread state never blocks the shell. */ });
    }
    return () => {
      cancelled = true;
      controller.abort();
      window.removeEventListener("amara:letters-unread", update);
    };
  }, [userId, membership.tier]);

  if (isLoading) {
    return <main className="min-h-screen bg-[#f8f5ef]"><PageLoader label={locale === "zh" ? "正在打开…" : "Opening…"} /></main>;
  }

  if (!session) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#f8f5ef] px-6 py-16">
        <div className="w-full max-w-md border-t border-[#cfc5b7] pt-8 text-center">
          <div className="mb-8 flex justify-center"><Wordmark /></div>
          <h1 className="font-serif text-4xl leading-tight text-[#282621]">{locale === "zh" ? "登录后，回到 Amara。" : "Sign in to return to Amara."}</h1>
          <p className="mx-auto mt-4 max-w-sm text-sm leading-6 text-[#6e685f]">{relationship.tagline}</p>
          <Link href={`/login?redirect=${encodeURIComponent(pathname || "/chat")}`} className="mt-8 inline-flex min-h-12 w-full items-center justify-center micro-lift rounded-[10px] bg-[#a34f3d] px-6 text-sm font-semibold text-white transition-colors hover:bg-[#893f31] sm:w-auto">
            {locale === "zh" ? "登录" : "Sign in"}
          </Link>
        </div>
      </main>
    );
  }

  // Hide unpurchasable Premium route from primary nav for non-Premium accounts
  const visibleNavigation = navigation.filter((item) =>
    (item.key !== "pet" || Boolean(petState?.pet)) &&
    (item.key !== "insights" || membership.tier === "premium"));

  const labelFor = (item: NavItem, mobile: boolean) => {
    if (mobile) return mobileLabels[locale][item.key];
    if (item.key === "chat") return locale === "zh" ? "对话" : "Chat";
    if (item.key === "insights") return relationship.lockedFeatures.insights.title;
    return copy.nav[item.key];
  };

  const renderLink = (item: NavItem, mobile = false) => {
    const { href, key, icon: Icon } = item;
    const active = pathname === href || (href !== "/app" && pathname.startsWith(`${href}/`));
    const featureKey = lockedRoutes[href];
    const locked = Boolean(featureKey && !canAccessConsoleFeature(membership.tier, featureKey));
    return (
      <Link
        key={href}
        href={href}
        aria-current={active ? "page" : undefined}
        className={mobile
          ? `relative flex min-h-[58px] min-w-0 flex-col items-center justify-center gap-1 text-[10px] ${active ? "text-[#923f30]" : "text-[#756f66]"}`
          : `flex min-h-11 items-center gap-3 rounded-lg px-3 text-sm transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#a34f3d] ${
              key === "chat"
                ? "mb-2 bg-[#a34f3d] font-medium text-[#fffaf4] hover:bg-[#893f31]"
                : active
                  ? "bg-[#ebe2d7] font-semibold text-[#813d30]"
                  : "text-[#6e685f] hover:bg-[#ece5db] hover:text-[#282621]"
            }`}
      >
        <span className={mobile ? "relative" : "contents"}>
          <Icon className={mobile ? "h-[19px] w-[19px]" : "h-[17px] w-[17px] shrink-0"} strokeWidth={active || key === "chat" ? 2 : 1.6} aria-hidden="true" />
          {key === "letters" && unreadLetters && mobile && <span className="absolute -right-1 -top-1 h-2 w-2 rounded-full bg-[#b64f43]" aria-label={copy.nav.unread} />}
        </span>
        <span className={mobile ? "max-w-full truncate px-0.5" : "leading-5"}>{labelFor(item, mobile)}</span>
        {locked && !mobile && (
          <LockKeyhole className="ml-auto h-3.5 w-3.5 text-[#a38d7d]" aria-label={relationship.plusBadge} />
        )}
        {key === "letters" && !mobile && <LetterDot show={unreadLetters} label={copy.nav.unread} />}
      </Link>
    );
  };

  const primaryMobile = visibleNavigation.filter((item) => ["chat", "today", "about", "letters"].includes(item.key));
  const moreItems = visibleNavigation.filter((item) => !["chat", "today", "about", "letters"].includes(item.key));

  return (
    <div className="min-h-screen bg-[#f8f5ef] text-[#282621]">
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-60 flex-col overflow-y-auto border-r border-[#ded7cc] bg-[#f3eee6] px-5 py-8 md:flex">
        <Wordmark surprise={surprise} />
        <nav className="mt-8 space-y-1" aria-label="Main navigation">{visibleNavigation.map((item) => renderLink(item))}</nav>
        <div className="mt-auto pt-6">
          {membership.tier === "free" && (
            <Link href="/pricing" className="mb-4 flex min-h-10 items-center justify-between border-t border-[#ded7cc] pt-4 text-xs font-medium text-[#923f30] hover:text-[#6f3025]">
              {relationship.upgrade}
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          )}
          <div className="border-t border-[#ded7cc] pt-4 text-xs leading-5 text-[#817a70]">
            <LocaleToggle className="!min-h-9 !px-0 !text-xs !font-medium !text-[#6e685f] hover:!text-[#a34f3d]" />
          </div>
        </div>
      </aside>

      <header className="flex h-16 items-center justify-between border-b border-[#ded7cc] bg-[#f8f5ef] px-5 md:hidden">
        <Wordmark surprise={surprise} />
        <LocaleToggle className="!min-h-9 !px-1 !text-xs !font-medium !text-[#6e685f] hover:!text-[#a34f3d]" />
      </header>

      <main className="pb-28 md:pb-12 md:pl-60">
        <div className="mx-auto w-full max-w-5xl px-5 py-8 sm:px-8 sm:py-10 lg:px-12">
          {showLock && lockedFeature ? <FeatureLock feature={lockedFeature} /> : children}
        </div>
      </main>

      <nav className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t border-[#d8d0c4] bg-[#fffdf8] px-1 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-1 md:hidden" aria-label="Mobile navigation">
        {primaryMobile.map((item) => renderLink(item, true))}
        <button type="button" onClick={() => setMoreOpen(true)} aria-expanded={moreOpen} className={`flex min-h-[58px] flex-col items-center justify-center gap-1 text-[10px] ${moreItems.some((item) => pathname.startsWith(item.href)) ? "text-[#923f30]" : "text-[#756f66]"}`}>
          <Menu className="h-[19px] w-[19px]" />
          <span>{relationship.more}</span>
        </button>
      </nav>

      {moreOpen && (
        <div className="fixed inset-0 z-50 flex items-end bg-[#282621]/35 md:hidden" role="dialog" aria-modal="true" aria-label={relationship.more} onClick={() => setMoreOpen(false)}>
          <div className="w-full rounded-t-2xl bg-[#f8f5ef] px-5 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-5" onClick={(event) => event.stopPropagation()}>
            <div className="mb-3 flex items-center justify-between">
              <p className="font-serif text-2xl">{relationship.more}</p>
              <button type="button" onClick={() => setMoreOpen(false)} aria-label={relationship.closeMore} className="flex min-h-11 min-w-11 items-center justify-center">
                <X className="h-5 w-5" />
              </button>
            </div>
            <nav className="grid grid-cols-2 gap-2">{moreItems.map((item) => renderLink(item))}</nav>
            {membership.tier === "free" && (
              <Link href="/pricing" className="mt-5 flex min-h-12 items-center justify-center gap-2 rounded-[10px] bg-[#a34f3d] px-5 text-sm font-semibold text-white">
                {relationship.upgrade}
                <ArrowRight className="h-4 w-4" />
              </Link>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function FeatureLock({ feature }: { feature: Exclude<ConsoleFeature, "today" | "about" | "people"> }) {
  const { locale } = useLocale();
  const copy = relationshipCopy[locale];
  const featureCopy = copy.lockedFeatures[feature];
  const isPremium = requiredTierForFeature(feature) === "premium";

  if (isPremium) {
    return (
      <section className="mx-auto max-w-2xl py-10 sm:py-16">
        <h1 className="font-serif text-4xl leading-tight tracking-[-0.03em] text-[#282621] sm:text-5xl">{featureCopy.title}</h1>
        <p className="mt-4 font-serif text-xl leading-9 text-[#51483f]">{featureCopy.body}</p>
        <p className="mt-4 text-sm leading-7 text-[#6e685f]">
          {locale === "zh"
            ? "这一功能归属 Premium 方案，目前正在打磨中，暂未开放订阅。"
            : "This space belongs to Premium, which is still in progress and not open for subscription yet."}
        </p>
        <div className="mt-8 flex flex-wrap items-center gap-4">
          <Link href="/chat" className="inline-flex min-h-12 items-center justify-center gap-2 rounded-[10px] bg-[#a34f3d] px-6 text-sm font-semibold text-white transition-colors hover:bg-[#893f31]">
            {locale === "zh" ? "回到对话" : "Back to chat"}
            <ArrowRight className="h-4 w-4" />
          </Link>
          <Link href="/pricing?from=insights" className="text-sm font-medium text-[#813d30] underline underline-offset-4">
            {locale === "zh" ? "查看方案" : "View pricing"}
          </Link>
        </div>
      </section>
    );
  }

  return (
    <section className="mx-auto max-w-2xl py-8 sm:py-14">
      <LockKeyhole className="h-7 w-7 text-[#a34f3d]" strokeWidth={1.35} aria-hidden="true" />
      <h1 className="mt-5 font-serif text-4xl leading-tight tracking-[-0.03em] sm:text-5xl">{featureCopy.title}</h1>
      <p className="mt-4 font-serif text-xl leading-9 text-[#51483f]">{featureCopy.body}</p>
      <p className="mt-4 text-sm leading-7 text-[#6e685f]">{copy.lockBody}</p>
      <ul className="mt-7 divide-y divide-[#ded7cc] border-y border-[#ded7cc]">
        {copy.lockPoints.map((point) => (
          <li key={point} className="flex items-center gap-3 py-3.5 text-sm text-[#49453e]">
            <Check className="h-4 w-4 shrink-0 text-[#a34f3d]" />
            {point}
          </li>
        ))}
      </ul>
      <Link href={`/pricing?from=${feature}`} className="mt-8 inline-flex min-h-12 w-full items-center justify-center gap-3 micro-lift rounded-[10px] bg-[#a34f3d] px-6 text-sm font-semibold text-white transition-colors hover:bg-[#893f31] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#a34f3d] sm:w-auto">
        {copy.upgrade}
        <ArrowRight className="h-4 w-4" />
      </Link>
    </section>
  );
}
