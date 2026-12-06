"use client";

import { useSessionContext } from "@supabase/auth-helpers-react";
import { useLocale } from "@/components/locale-provider";
import { DayJourneyStage } from "@/components/home/day-journey-stage";
import { DawnFinale } from "@/components/home/dawn-finale";
import { homeCopy } from "@/lib/home-copy";

export function HomeExperience() {
  const { session, isLoading } = useSessionContext();
  const { locale } = useLocale();
  const t = homeCopy[locale];
  const primaryHref = session ? "/chat" : "/login?redirect=/chat";
  const primaryLabel = isLoading ? t.meet : session ? t.returnToAmara : t.meet;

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
