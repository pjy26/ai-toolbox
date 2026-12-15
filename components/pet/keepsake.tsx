"use client";

import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { useConsoleQuery } from "@/components/console-query";
import { useLocale } from "@/components/locale-provider";
import { adoptionDate, type Pet, type PetResponse } from "@/lib/pet";
import { Mamo } from "./mamo";

// One keepsake backed by the adoption itself. Chronicles visibility never gates the original.
export function MamoKeepsake({ pet, home = false }: { pet: Pet; home?: boolean }) {
  const { locale } = useLocale();
  const content = <>
    <Mamo pose="invite" className="w-16 shrink-0 text-brand sm:w-20" />
    <span className="min-w-0 flex-1">
      <time className="text-xs text-[#78695c]" dateTime={pet.adopted_on || pet.adopted_at}>{adoptionDate(pet, locale)}</time>
      <span className="mt-1 block text-balance font-serif text-lg leading-snug text-[#49352a] sm:text-xl">The Day We Met Mamo</span>
      <span className="mt-1 block break-words text-sm text-[#795848]">
        {locale === "zh" ? `这一天，我们一起带「${pet.name}」回家。` : `We brought ${pet.name} home together.`}
      </span>
    </span>
  </>;
  const style = "flex max-w-full items-center gap-3 rounded-2xl border border-[#e3d9cc] bg-[#fffaf2] px-4 py-5 sm:gap-4 sm:px-6";
  return home ? <section className={style}>{content}</section> :
    <Link href="/pet" className={style + " transition-colors hover:bg-[#faf0e2]"}>
      {content}
      <ChevronRight className="h-4 w-4 shrink-0 text-brand" aria-hidden="true" />
    </Link>;
}

export function PetKeepsake() {
  const { data, error } = useConsoleQuery<PetResponse>("/api/pet");
  if (error || !data?.pet?.show_in_chronicles) return null;
  return <MamoKeepsake pet={data.pet} />;
}
