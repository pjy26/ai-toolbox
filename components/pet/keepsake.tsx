"use client";

import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { formatDate } from "@/components/amara-ui";
import { useConsoleQuery } from "@/components/console-query";
import { useLocale } from "@/components/locale-provider";
import type { PetResponse } from "@/lib/pet";
import { Mamo } from "./mamo";

// Read the same record as /pet, never a synthetic relationship event.
export function PetKeepsake() {
  const { locale } = useLocale();
  const { data, error } = useConsoleQuery<PetResponse>("/api/pet");
  const pet = data?.pet;
  if (error || !pet?.show_in_chronicles) return null;
  return (
    <Link href="/pet" className="flex items-center gap-4 rounded-2xl border border-[#e3d9cc] bg-[#fffaf2] px-4 py-5 transition-colors hover:bg-[#faf0e2] sm:px-7">
      <Mamo pose="invite" className="w-20 shrink-0 text-brand" />
      <span className="min-w-0 flex-1">
        <time className="text-xs text-[#78695c]" dateTime={pet.adopted_at}>{formatDate(pet.adopted_at, false, locale, true)}</time>
        <span className="mt-1 block break-words font-serif text-xl">
          {locale === "zh" ? `这一天，我们一起领养了 ${pet.name}。` : `The day we adopted ${pet.name} together.`}
        </span>
      </span>
      <ChevronRight className="h-4 w-4 shrink-0 text-brand" aria-hidden="true" />
    </Link>
  );
}
