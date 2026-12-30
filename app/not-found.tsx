"use client";

import Link from "next/link";
import { ArrowRight, Home, MessageCircle } from "lucide-react";
import { AmaraLogo } from "@/components/amara-brand";
import { LocaleToggle, useLocale } from "@/components/locale-provider";

export default function NotFound() {
  const { locale } = useLocale();
  const zh = locale === "zh";

  return (
    <div className="min-h-screen bg-[#f8f5ef] text-[#282621]">
      <div className="mx-auto flex min-h-screen max-w-3xl flex-col px-5 py-8 sm:px-8 sm:py-12">
        <header className="flex items-center justify-between gap-4">
          <Link href="/" className="inline-flex min-h-11 items-center" aria-label="Amavey home">
            <AmaraLogo height={25} decorative />
          </Link>
          <LocaleToggle className="!min-h-11 !px-2 !text-xs !font-medium !text-[#6e685f] hover:!text-[#a34f3d]" />
        </header>

        <main className="my-auto py-16">
          <div className="max-w-xl border border-[#d8cfc2] bg-[#fffdf8] p-7 shadow-[8px_8px_0_#e9e1d6] sm:p-10">
            <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[#a34f3d]">404</p>
            <h1 className="mt-4 font-serif text-4xl tracking-[-0.03em] sm:text-5xl">
              {zh ? "这一页不在这里。" : "This page isn’t here."}
            </h1>
            <p className="mt-4 text-sm leading-7 text-[#6e685f]">
              {zh
                ? "链接可能已经失效，或者地址拼写有误。你可以先回到首页，或者直接去和 Amavey 说话。"
                : "The link may have moved or been mistyped. You can head back home or jump straight into your space with Amavey."}
            </p>
            <div className="mt-8 flex flex-col gap-3 sm:flex-row">
              <Link
                href="/"
                className="inline-flex min-h-12 items-center justify-center gap-2 rounded-[10px] bg-[#a34f3d] px-6 text-sm font-semibold text-white transition-colors hover:bg-[#893f31]"
              >
                <Home className="h-4 w-4" aria-hidden="true" />
                {zh ? "回到首页" : "Back to home"}
              </Link>
              <Link
                href="/chat"
                className="inline-flex min-h-12 items-center justify-center gap-2 rounded-[10px] border border-[#cfc5b7] px-6 text-sm font-semibold text-[#49453e] transition-colors hover:border-[#a34f3d] hover:text-[#923f30]"
              >
                <MessageCircle className="h-4 w-4" aria-hidden="true" />
                {zh ? "打开对话" : "Open chat"}
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}
