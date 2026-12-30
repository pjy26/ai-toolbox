"use client";

import Link from "next/link";
import { useEffect } from "react";
import { Home, MessageCircle, RotateCcw } from "lucide-react";
import { AmaraLogo } from "@/components/amara-brand";
import { useLocale } from "@/components/locale-provider";

export default function SpaceError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const { locale } = useLocale();
  const zh = locale === "zh";

  useEffect(() => {
    console.error("[amara] Space error", error?.digest || error?.name || "unknown");
  }, [error]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#f8f5ef] px-5 py-16 text-[#282621]">
      <div className="w-full max-w-lg border border-[#d8cfc2] bg-[#fffdf8] p-7 shadow-[8px_8px_0_#e9e1d6] sm:p-9" role="alert">
        <AmaraLogo height={24} decorative />
        <h1 className="mt-6 font-serif text-3xl tracking-[-0.02em] sm:text-4xl">
          {zh ? "这个空间刚刚打了个盹。" : "This view ran into a snag."}
        </h1>
        <p className="mt-3 text-sm leading-7 text-[#6e685f]">
          {zh
            ? "已保存的聊天和记忆不会丢失。点一下重试，或切回对话和今天。"
            : "Nothing you saved was lost. Try again, or head back to Chat or Today."}
        </p>
        <div className="mt-7 flex flex-wrap gap-3">
          <button
            type="button"
            onClick={reset}
            className="inline-flex min-h-11 items-center justify-center gap-2 rounded-[10px] bg-[#a34f3d] px-5 text-sm font-semibold text-white transition-colors hover:bg-[#893f31]"
          >
            <RotateCcw className="h-4 w-4" aria-hidden="true" />
            {zh ? "重试" : "Try again"}
          </button>
          <Link
            href="/chat"
            className="inline-flex min-h-11 items-center justify-center gap-2 rounded-[10px] border border-[#cfc5b7] px-5 text-sm font-semibold text-[#49453e] hover:border-[#a34f3d] hover:text-[#923f30]"
          >
            <MessageCircle className="h-4 w-4" aria-hidden="true" />
            {zh ? "回到对话" : "Chat"}
          </Link>
          <Link
            href="/app"
            className="inline-flex min-h-11 items-center justify-center gap-2 rounded-[10px] border border-[#cfc5b7] px-5 text-sm font-semibold text-[#49453e] hover:border-[#a34f3d] hover:text-[#923f30]"
          >
            <Home className="h-4 w-4" aria-hidden="true" />
            {zh ? "今天" : "Today"}
          </Link>
        </div>
      </div>
    </div>
  );
}
