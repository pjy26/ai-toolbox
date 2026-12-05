"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useSessionContext } from "@supabase/auth-helpers-react";
import { useLocale } from "@/components/locale-provider";
import { DayJourneyStage } from "@/components/home/day-journey-stage";
import { DawnFinale } from "@/components/home/dawn-finale";
import { homeCopy } from "@/lib/home-copy";

export function HomeExperience() {
  const { session, isLoading } = useSessionContext();
  const { locale } = useLocale();
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  const t = homeCopy[locale];
  const primaryHref = session ? "/chat" : "/login?redirect=/chat";
  const primaryLabel = isLoading ? t.meet : session ? t.returnToAmara : t.meet;

  // Translator-proof SSR shell: delivers clean semantic Hero HTML on first paint.
  if (!mounted) {
    const ssrCopy = homeCopy.en;
    return (
      <main className="home-editorial min-h-screen bg-[#faf7f2] text-[#201c18]">
        <header className="mx-auto flex h-20 max-w-6xl items-center justify-between gap-4 px-6 sm:px-10 lg:px-16">
          <span className="inline-flex min-h-11 items-center gap-2.5">
            <span className="flex h-5 w-5 items-center justify-center rounded-full border border-[#9e4323]" aria-hidden="true">
              <span className="h-1.5 w-1.5 rounded-full bg-[#9e4323]" />
            </span>
            <span suppressHydrationWarning className="font-editorial text-[24px] tracking-[-0.025em]">
              Amara
            </span>
          </span>
        </header>

        <section className="flex min-h-[calc(100dvh-5rem)] flex-col justify-center px-6 pb-16 pt-8 sm:px-10 sm:pb-20 lg:px-16">
          <div className="mx-auto grid w-full max-w-5xl items-center gap-12 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,0.95fr)] lg:gap-16">
            <div className="max-w-xl">
              <h1
                suppressHydrationWarning
                className="font-editorial text-[2.35rem] font-normal leading-[1.15] tracking-[-0.028em] text-[#201c18] sm:text-5xl lg:text-[3.4rem] lg:leading-[1.14]"
              >
                {ssrCopy.heroTitle}
              </h1>
              <p
                suppressHydrationWarning
                className="mt-5 max-w-[42ch] text-[16px] leading-[1.82] text-[#524a41] sm:mt-6 sm:text-[17px]"
              >
                {ssrCopy.heroSubtitle}
              </p>
              <div className="mt-8 flex flex-wrap items-center gap-5 sm:mt-9">
                <Link
                  href="/login?redirect=/chat"
                  suppressHydrationWarning
                  className="home-cta-primary inline-flex min-h-12 items-center justify-center rounded-full px-8 text-sm font-medium text-[#fffaf4]"
                >
                  {ssrCopy.meet}
                </Link>
              </div>
            </div>
            <div
              aria-hidden="true"
              className="min-h-[240px] rounded-2xl bg-[#fdfbf7]/80 p-6 sm:p-7"
              style={{ boxShadow: "var(--surface-ring-light)" }}
            />
          </div>
        </section>
      </main>
    );
  }

  return (
    <main className="home-editorial min-h-screen bg-[#faf7f2] text-[#201c18]">
      <DayJourneyStage
        key={`stage-${locale}`}
        t={t}
        primaryHref={primaryHref}
        primaryLabel={primaryLabel}
        signedIn={Boolean(session)}
      />
      <DawnFinale
        key={`finale-${locale}`}
        t={t}
        primaryHref={primaryHref}
        primaryLabel={primaryLabel}
      />
    </main>
  );
}
