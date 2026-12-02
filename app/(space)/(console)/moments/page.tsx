"use client";

import { useMemo, useState } from "react";
import { HeartHandshake, Trash2 } from "lucide-react";
import { useSWRConfig } from "swr";
import { useConsoleKey, useConsoleQuery } from "@/components/console-query";
import { apiRequest, Companion, ConfirmDialog, ErrorState, formatDate, PageLoader, RelationshipEvent } from "@/components/amara-ui";
import { useLocale } from "@/components/locale-provider";
import { consoleCopy } from "@/lib/console-copy";
import {
  amaraMomentText,
  MOMENT_EVENT_TYPES,
  momentTypeLabel,
  normalizeMomentType,
  type MomentEventType,
} from "@/lib/amara-moments";

type MomentsResponse = {
  companion: Pick<Companion, "id" | "companion_name" | "user_nickname" | "relationship_type"> | null;
  moments: RelationshipEvent[];
};

function eventText(event: RelationshipEvent) {
  return event.summary || event.content || event.description || event.title || "";
}

export default function MomentsPage() {
  const { mutate } = useSWRConfig();
  const homeKey = useConsoleKey("/api/app/home");
  const { locale } = useLocale();
  const copy = consoleCopy[locale].moments;
  const { data, loading, errorMessage: error, mutate: load } = useConsoleQuery<MomentsResponse>("/api/moments");

  const moments = data?.moments || [];
  const nickname = data?.companion?.user_nickname || (locale === "zh" ? "你" : "you");
  const companionName = data?.companion?.companion_name || "Amara";

  const [filter, setFilter] = useState<MomentEventType | "all">("all");
  const [deleting, setDeleting] = useState<RelationshipEvent | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [actionError, setActionError] = useState("");

  const availableTypes = useMemo(() => {
    const counts = new Map<MomentEventType, number>();
    for (const item of moments) {
      const normalized = normalizeMomentType(item.event_type);
      if (normalized) counts.set(normalized, (counts.get(normalized) || 0) + 1);
    }
    return MOMENT_EVENT_TYPES.filter((type) => (counts.get(type) || 0) > 0).map((type) => ({
      type,
      count: counts.get(type) || 0,
    }));
  }, [moments]);

  const visibleMoments = useMemo(() => {
    if (filter === "all") return moments;
    return moments.filter((item) => normalizeMomentType(item.event_type) === filter);
  }, [moments, filter]);

  async function handleDeleteMoment() {
    if (!deleting || deleteBusy) return;
    setDeleteBusy(true);
    setActionError("");
    const targetId = deleting.id;
    try {
      await apiRequest(`/api/moments/${encodeURIComponent(targetId)}`, { method: "DELETE" });
      await load(
        (current) => current && { ...current, moments: current.moments.filter((m) => m.id !== targetId) },
        { revalidate: false },
      );
      await mutate(homeKey);
      setDeleting(null);
    } catch {
      setActionError(locale === "zh" ? "暂时未能删除这个瞬间，请稍后重试。" : "Could not remove this moment. Please try again.");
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
      </header>

      {actionError && (
        <div className="mt-6 border-l-2 border-[#b75c47] bg-[#f6eae4] px-4 py-3 text-sm text-[#813d30]" role="alert">
          {actionError}
        </div>
      )}

      {loading ? (
        <PageLoader />
      ) : error ? (
        <ErrorState message={error} onRetry={() => void load()} />
      ) : moments.length === 0 ? (
        <div className="py-16 sm:py-20">
          <HeartHandshake className="h-8 w-8 text-[#a98a78]" strokeWidth={1.3} />
          <h2 className="mt-5 font-serif text-3xl">{copy.emptyTitle}</h2>
          <p className="mt-3 max-w-lg text-sm leading-7 text-[#6e685f]">{copy.emptyBody}</p>
        </div>
      ) : (
        <div className="mt-6">
          {availableTypes.length > 1 && (
            <div className="mb-7 flex flex-wrap gap-2" role="tablist" aria-label={copy.title}>
              <button
                type="button"
                role="tab"
                aria-selected={filter === "all"}
                onClick={() => setFilter("all")}
                className={`min-h-9 rounded-full border px-3.5 text-xs font-medium transition-colors ${
                  filter === "all"
                    ? "border-[#9e4837] bg-[#9e4837] text-white"
                    : "border-[#d8cfc2] bg-[#fffdf8] text-[#5c564e] hover:border-[#b9917f]"
                }`}
              >
                {locale === "zh" ? "全部" : "All"} ({moments.length})
              </button>
              {availableTypes.map(({ type, count }) => (
                <button
                  key={type}
                  type="button"
                  role="tab"
                  aria-selected={filter === type}
                  onClick={() => setFilter(type)}
                  className={`min-h-9 rounded-full border px-3.5 text-xs font-medium transition-colors ${
                    filter === type
                      ? "border-[#9e4837] bg-[#9e4837] text-white"
                      : "border-[#d8cfc2] bg-[#fffdf8] text-[#5c564e] hover:border-[#b9917f]"
                  }`}
                >
                  {momentTypeLabel(type, locale)} ({count})
                </button>
              ))}
            </div>
          )}

          <ol className="space-y-5">
            {visibleMoments.map((event, index) => {
              const monologue = amaraMomentText(eventText(event), nickname, locale);
              return (
                <li key={event.id}>
                  <article className="relative overflow-hidden border border-[#e0d4c7] bg-[#fffaf2] px-6 py-7 sm:px-9 sm:py-9">
                    <span className="absolute right-5 top-3 font-serif text-6xl italic text-[#eaded2]" aria-hidden="true">
                      {String(index + 1).padStart(2, "0")}
                    </span>
                    <div className="relative max-w-3xl">
                      <div className="flex flex-wrap items-center gap-2.5 text-xs">
                        <span className="rounded-full border border-[#dccfc0] bg-[#f7eee3] px-2.5 py-0.5 font-medium text-[#813d30]">
                          {momentTypeLabel(event.event_type, locale)}
                        </span>
                        <span className="font-medium tracking-wide text-[#94513f]">
                          {formatDate(event.occurred_at || event.created_at, false, locale)}
                        </span>
                      </div>
                      <p className="mt-5 font-serif text-[1.35rem] leading-9 text-[#413b34] sm:text-2xl sm:leading-10">
                        “{monologue}”
                      </p>
                      <div className="mt-5 flex items-center justify-between gap-4">
                        <button
                          type="button"
                          onClick={() => setDeleting(event)}
                          className="inline-flex min-h-9 items-center gap-1.5 text-xs text-[#9a8e82] transition-colors hover:text-[#9e4837]"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          {locale === "zh" ? "移除" : "Remove"}
                        </button>
                        <p className="font-serif text-sm italic text-[#a34f3d]">— {companionName}</p>
                      </div>
                    </div>
                  </article>
                </li>
              );
            })}
          </ol>
        </div>
      )}

      {deleting && (
        <ConfirmDialog
          title={locale === "zh" ? "让这个瞬间离开吗？" : "Let this moment go?"}
          description={locale === "zh"
            ? "删除后这个共同瞬间将从记录中移除，无法恢复。"
            : "This shared moment will be permanently removed from your timeline."}
          confirmLabel={locale === "zh" ? "确认删除" : "Delete"}
          busy={deleteBusy}
          onCancel={() => setDeleting(null)}
          onConfirm={() => void handleDeleteMoment()}
        />
      )}
    </>
  );
}
