"use client";

import { AlertCircle, Loader2, MoonStar, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useLocale } from "@/components/locale-provider";
import type { MemoryCategoryId } from "@/lib/memory-categories";

export type Memory = {
  webRecall?: boolean;
  id: string;
  summary: string;
  importance: number;
  source_session_id: string | null;
  memory_key?: string | null;
  profile_section?: string | null;
  category?: MemoryCategoryId;
  created_at: string;
  updated_at: string;
  source_message_id?: string | null;
  revision?: number;
  provenance?: string;
  is_pinned?: boolean;
  pinned_at?: string | null;
  expectedValue?: unknown;
  record_type?: "summary" | "profile";
};

export type Dream = {
  id: string;
  title: string | null;
  content: string;
  emotional_theme: string | null;
  local_date: string | null;
  generated_at: string | null;
  created_at: string;
  next_day_hook?: string | null;
  source_message_ids?: string[] | null;
  source_memory_ids?: string[] | null;
  source_event_ids?: string[] | null;
};

export type Companion = {
  id: string;
  relationship_type: "friend" | "lover" | string;
  companion_name: string | null;
  user_nickname: string | null;
  relationship_stage: string | number | null;
  live_state: unknown;
  last_active_at: string | null;
};

export type RelationshipEvent = {
  voice_speaker?: "user" | "amara";
  id: string;
  title?: string | null;
  summary?: string | null;
  content?: string | null;
  description?: string | null;
  event_type?: string | null;
  occurred_at?: string | null;
  created_at: string;
};

export function formatDate(
  value?: string | null,
  includeTime = false,
  locale: "en" | "zh" = "en",
  alwaysIncludeYear = false,
) {
  if (!value) return locale === "zh" ? "日期未知" : "Date unavailable";
  const date = new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T12:00:00` : value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(locale === "zh" ? "zh-CN" : "en", {
    month: "short",
    day: "numeric",
    year: alwaysIncludeYear || date.getFullYear() !== new Date().getFullYear() ? "numeric" : undefined,
    ...(includeTime ? { hour: "numeric", minute: "2-digit" } : {}),
  }).format(date);
}

export function getLiveState(value: unknown): { text: string | null; updatedAt: string | null; lastTopic: string | null } {
  if (typeof value === "string") return { text: value.trim() || null, updatedAt: null, lastTopic: null };
  if (!value || typeof value !== "object") return { text: null, updatedAt: null, lastTopic: null };
  const state = value as Record<string, unknown>;
  const candidate = state.current_activity ?? state.text ?? state.description ?? state.activity ?? state.status;
  const updated = state.updated_at ?? state.updatedAt;
  const topic = state.last_topic;
  return {
    text: typeof candidate === "string" && candidate.trim() ? candidate : null,
    updatedAt: typeof updated === "string" ? updated : null,
    lastTopic: typeof topic === "string" && topic.trim() ? topic : null,
  };
}

export function isFreshState(updatedAt: string | null, lastActiveAt: string | null) {
  const timestamp = updatedAt || lastActiveAt;
  if (!timestamp) return false;
  const time = new Date(timestamp).getTime();
  return Number.isFinite(time) && Date.now() - time >= 0 && Date.now() - time < 6 * 60 * 60 * 1000;
}

export class ApiError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

export async function apiRequest<T>(url: string, options?: RequestInit): Promise<T> {
  const response = await fetch(url, options);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401) throw new ApiError("Your session has expired. Please sign in again.", response.status);
    if (response.status === 404) throw new ApiError("This item could not be found. It may have been removed.", response.status);
    const serverMessage =
      typeof (data as { error?: unknown })?.error === "string"
        ? (data as { error: string }).error.trim()
        : "";
    if ([400, 403, 409, 422].includes(response.status) && serverMessage && serverMessage.length <= 240) {
      throw new ApiError(serverMessage, response.status);
    }
    throw new ApiError("The request couldn’t be completed. Please try again.", response.status);
  }
  return data as T;
}

export function PageLoader({ label }: { label?: string }) {
  const { locale } = useLocale();
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setVisible(true), 300);
    return () => window.clearTimeout(timer);
  }, []);
  return (
    <div className="flex min-h-[45vh] items-center justify-center px-4" role={visible ? "status" : undefined} aria-live="polite">
      {visible && (
        <div className="w-full max-w-md" aria-label={label || (locale === "zh" ? "加载中…" : "Loading…")}>
          <div className="skeleton-block h-3 w-24" />
          <div className="skeleton-block mt-5 h-8 w-3/4" />
          <div className="mt-8 space-y-3 rounded-2xl border border-black/[0.05] bg-[#fdfcfa] p-6">
            <div className="skeleton-block h-3 w-full" />
            <div className="skeleton-block h-3 w-11/12" />
            <div className="skeleton-block h-3 w-2/3" />
          </div>
          <span className="sr-only">{label || (locale === "zh" ? "加载中…" : "Loading…")}</span>
        </div>
      )}
    </div>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry: () => void }) {
  const { locale } = useLocale();
  return (
    <div className="my-8 rounded-2xl border border-[#b75c47]/20 bg-[#f6eae4] px-5 py-5" role="alert">
      <div className="flex items-start gap-3">
        <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-[#9e4837]" aria-hidden="true" />
        <div>
          <p className="font-medium text-[#65372d]">{locale === "zh" ? "暂时无法打开这里。" : "We couldn’t load this just now."}</p>
          <p className="mt-1 text-sm leading-6 text-[#805b50]">{message}</p>
          <button type="button" onClick={onRetry} className="micro-lift mt-4 min-h-11 rounded-[10px] border border-[#b75c47] px-4 text-sm font-medium text-[#813d30] hover:bg-[#eedbd2]">{locale === "zh" ? "重试" : "Try again"}</button>
        </div>
      </div>
    </div>
  );
}

export function ImaginationLabel() {
  const { locale } = useLocale();
  return (
    <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.16em] text-[#a34f3d]">
      <MoonStar className="h-3.5 w-3.5" aria-hidden="true" />{locale === "zh" ? "想象，不是事实" : "Imagination, not fact"}
    </span>
  );
}

export function ConfirmDialog({ title, description, confirmLabel, busy, onConfirm, onCancel }: {
  title: string;
  description: string;
  confirmLabel: string;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  const { locale } = useLocale();
  useEffect(() => {
    cancelRef.current?.focus();
    const handleKey = (event: KeyboardEvent) => { if (event.key === "Escape" && !busy) onCancel(); };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [busy, onCancel]);

  return (
    <div className="fixed inset-0 z-[80] flex items-end justify-center bg-[#211f1b]/45 p-4 backdrop-blur-sm sm:items-center" role="presentation">
      <div role="alertdialog" aria-modal="true" aria-labelledby="confirm-title" aria-describedby="confirm-description" className="w-full max-w-md rounded-2xl border border-black/[0.08] bg-[#fdfcfa] p-6 shadow-float">
        <div className="flex items-start justify-between gap-4">
          <h2 id="confirm-title" className="font-serif text-2xl text-[#282621]">{title}</h2>
          <button type="button" onClick={onCancel} disabled={busy} className="micro-lift flex h-11 w-11 items-center justify-center rounded-full text-[#756f66] hover:bg-black/[0.04] hover:text-[#282621] disabled:opacity-50" aria-label={locale === "zh" ? "关闭确认框" : "Close confirmation"}><X className="h-5 w-5" /></button>
        </div>
        <p id="confirm-description" className="mt-2 text-sm leading-6 text-[#6e685f]">{description}</p>
        <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button ref={cancelRef} type="button" onClick={onCancel} disabled={busy} className="micro-lift min-h-11 rounded-[10px] border border-[#d9d0c4] px-5 text-sm font-medium text-[#49453e] hover:bg-[#f3eee6] disabled:opacity-50">{locale === "zh" ? "保留" : "Keep it"}</button>
          <button type="button" onClick={onConfirm} disabled={busy} className="micro-lift flex min-h-11 items-center justify-center gap-2 rounded-[10px] bg-[#9e4837] px-5 text-sm font-medium text-white hover:bg-[#843a2c] disabled:opacity-60">
            {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}{busy ? (locale === "zh" ? "正在删除…" : "Deleting…") : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
