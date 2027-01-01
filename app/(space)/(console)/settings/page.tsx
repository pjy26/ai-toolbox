"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useInvalidateMemoryViews } from "@/components/console-query";
import { useSessionContext } from "@supabase/auth-helpers-react";
import { BookOpen, Check, ChevronRight, ExternalLink, Loader2, LogOut, MessageCircle, Trash2, WalletCards } from "lucide-react";
import { useMembership } from "@/components/membership-provider";
import { useCompanionSpace } from "@/components/companion-space";
import { apiRequest, ErrorState, formatDate, PageLoader } from "@/components/amara-ui";
import { useLocale } from "@/components/locale-provider";
import { CompanionSwitcher } from "@/components/companion-switcher";
import { consoleCopy } from "@/lib/console-copy";
import { openWaffoPortal } from "@/lib/waffo-browser";

type Settings = { locale: string; timezone: string; dream_enabled: boolean; proactive_enabled: boolean; memory_enabled: boolean };
type SettingsResponse = { settings: Settings };
const fallbackTimezones = ["UTC", "America/New_York", "America/Los_Angeles", "Europe/London", "Europe/Paris", "Asia/Shanghai", "Asia/Tokyo", "Australia/Sydney"];
const FEEDBACK_HREF = process.env.NEXT_PUBLIC_FEEDBACK_URL?.trim() || "/contact";
const FEEDBACK_EXTERNAL = /^https?:\/\//i.test(FEEDBACK_HREF);

export default function SettingsPage() {
  const invalidateMemoryViews = useInvalidateMemoryViews();
  const { session, supabaseClient } = useSessionContext();
  const activeCompanionId = useCompanionSpace().profiles?.activeCompanionId || null;
  const { tier, expiresAt, loading: membershipLoading } = useMembership();
  const { setLocale, locale } = useLocale();
  const isFree = tier === "free";
  const copy = consoleCopy[locale].settings;
  const [settings, setSettings] = useState<Settings | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [actionError, setActionError] = useState("");
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState("");
  const [clearDialogOpen, setClearDialogOpen] = useState(false);
  const [clearExcludeHistory, setClearExcludeHistory] = useState(false);
  const [clearingMemories, setClearingMemories] = useState(false);
  const [clearDone, setClearDone] = useState(false);
  const [openingPortal, setOpeningPortal] = useState(false);
  const [portalError, setPortalError] = useState("");
  const [signingOut, setSigningOut] = useState(false);

  const accountIdentifier = useMemo(() => {
    const raw = session?.user.email?.trim() || "";
    return raw.endsWith("@phone.pjytoolbox.xyz") ? raw.slice(0, -"@phone.pjytoolbox.xyz".length) : raw;
  }, [session?.user.email]);

  const detectedTimezone = useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC", []);
  const timezones = useMemo(() => {
    let zones = fallbackTimezones;
    if (typeof Intl.supportedValuesOf === "function") {
      try { zones = Intl.supportedValuesOf("timeZone"); } catch { /* Keep fallback on older browsers. */ }
    }
    return Array.from(new Set([detectedTimezone, settings?.timezone, ...zones].filter((zone): zone is string => Boolean(zone))));
  }, [detectedTimezone, settings?.timezone]);

  const load = useCallback(async () => {
    if (!session) { setLoading(false); return; }
    setLoading(true);
    setError("");
    try {
      const result = await apiRequest<SettingsResponse>("/api/settings");
      setSettings(result.settings);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Please try again.");
    } finally { setLoading(false); }
  }, [session]);

  useEffect(() => { void load(); }, [load]);

  async function updateSettings(patch: Partial<Settings>) {
    if (!settings || saving) return;
    const previous = settings;
    const previousLocale = locale;
    setSettings({ ...settings, ...patch });
    if (patch.locale) setLocale(patch.locale.toLowerCase().startsWith("zh") ? "zh" : "en", false);
    setSaving(true);
    setSaved(false);
    setActionError("");
    try {
      await apiRequest<SettingsResponse>("/api/settings", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(patch) });
      if (patch.memory_enabled !== undefined) void invalidateMemoryViews();
      setSaved(true);
    } catch (cause) {
      setSettings(previous);
      if (patch.locale) setLocale(previousLocale, false);
      setActionError(cause instanceof Error ? cause.message : "Your change couldn’t be saved.");
    } finally { setSaving(false); }
  }

  async function exportData() {
    if (exporting) return;
    setExporting(true);
    setExportError("");
    try {
      const response = await fetch("/api/account/export", { cache: "no-store" });
      if (!response.ok) throw new Error("Export failed");
      const url = URL.createObjectURL(await response.blob());
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `amavey-data-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      setExportError(copy.exportFailed);
    } finally {
      setExporting(false);
    }
  }

  async function handleClearAllMemories() {
    if (clearingMemories) return;
    setClearingMemories(true);
    setActionError("");
    setClearDone(false);
    try {
      await apiRequest("/api/memories", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          companion_id: activeCompanionId,
          exclude_history: clearExcludeHistory,
        }),
      });
      setClearDialogOpen(false);
      setClearExcludeHistory(false);
      setClearDone(true);
      void invalidateMemoryViews();
    } catch {
      setActionError(copy.clearMemoriesFailed);
    } finally {
      setClearingMemories(false);
    }
  }

  async function handleOpenPortal() {
    if (openingPortal) return;
    setOpeningPortal(true);
    setPortalError("");
    try {
      await openWaffoPortal();
    } catch (cause) {
      setPortalError(cause instanceof Error ? cause.message : copy.portalFailed);
      setOpeningPortal(false);
    }
  }

  async function handleSignOut() {
    if (signingOut) return;
    setSigningOut(true);
    try {
      const keys = Object.keys(sessionStorage).filter((k) => k.startsWith("amara_"));
      keys.forEach((k) => sessionStorage.removeItem(k));
    } catch { /* ignore */ }
    await supabaseClient.auth.signOut();
    window.location.href = "/?logged_out=1";
  }

  return (
    <>
      <header className="max-w-3xl border-b border-[#ded7cc] pb-7">
        <h1 className="font-serif text-4xl tracking-[-0.03em] sm:text-5xl">{copy.title}</h1>
        <p className="mt-3 text-sm leading-7 text-[#6e685f]">{copy.body}</p>
      </header>

      {actionError && <div className="mt-6 border-l-2 border-[#b75c47] bg-[#f6eae4] px-4 py-3 text-sm text-[#813d30]" role="alert">{actionError} {copy.restored}</div>}
      {saved && !saving && <p className="mt-5 flex items-center gap-2 text-sm text-[#53634b]" role="status"><Check className="h-4 w-4" />{copy.saved}</p>}

      {loading ? <PageLoader /> : error ? <ErrorState message={error} onRetry={() => void load()} /> : settings ? (
        <div className="max-w-4xl">
          <section className="border-b border-[#ded7cc] py-8">
            <h2 className="font-serif text-2xl">{locale === "zh" ? "陪伴对象" : "Companion"}</h2>
            <p className="mt-2 text-sm text-[#6e685f]">{locale === "zh" ? "不同角色的记忆与对话相互独立。" : "Each companion keeps separate memories and conversations."}</p>
            <div className="mt-5">
              <CompanionSwitcher />
            </div>
          </section>

          <section className="border-b border-[#ded7cc] py-8">
            <h2 className="font-serif text-2xl">{copy.languageTime}</h2><p className="mt-2 text-sm text-[#6e685f]">{copy.languageBody}</p>
            <div className="mt-6 grid gap-5 sm:grid-cols-2">
              <label className="block text-sm font-medium text-[#49453e]">{copy.language}
                <select value={locale === "zh" ? "zh-CN" : "en"} onChange={(event) => void updateSettings({ locale: event.target.value })} disabled={saving} className="mt-2 min-h-12 w-full border border-[#cfc5b7] bg-[#fffdf8] px-3 text-base outline-none focus:border-[#a34f3d] focus:ring-2 focus:ring-[#a34f3d]/15 disabled:opacity-60"><option value="en">English</option><option value="zh-CN">简体中文</option></select>
              </label>
              <label className="block text-sm font-medium text-[#49453e]">{copy.timezone}
                <select value={settings.timezone} onChange={(event) => void updateSettings({ timezone: event.target.value })} disabled={saving} className="mt-2 min-h-12 w-full border border-[#cfc5b7] bg-[#fffdf8] px-3 text-base outline-none focus:border-[#a34f3d] focus:ring-2 focus:ring-[#a34f3d]/15 disabled:opacity-60">{timezones.map((zone) => <option key={zone} value={zone}>{zone}{zone === detectedTimezone ? ` (${copy.device})` : ""}</option>)}</select>
              </label>
            </div>
          </section>

          <section className="border-b border-[#ded7cc] py-8">
            <div className="flex items-center justify-between gap-4"><div><h2 className="font-serif text-2xl">{copy.continuity}</h2><p className="mt-2 text-sm text-[#6e685f]">{copy.continuityBody}</p></div>{saving && <Loader2 className="h-5 w-5 animate-spin text-[#a34f3d]" aria-label={copy.continuityBody} />}</div>
            <div className="mt-4 divide-y divide-[#e4ddd3]">
              <SettingToggle title={copy.memories} description={copy.memoriesBody} checked={settings.memory_enabled} disabled={saving} onChange={(value) => void updateSettings({ memory_enabled: value })} />
              <SettingToggle title={copy.dreams} description={copy.dreamsBody} checked={!isFree && settings.dream_enabled} disabled={saving || membershipLoading || isFree} onChange={(value) => void updateSettings({ dream_enabled: value })} />
            </div>
            {isFree && !membershipLoading && <div className="mt-2 flex flex-col gap-3 border-l-2 border-[#c98c72] bg-[#f4ebe2] px-4 py-4 text-sm leading-6 text-[#6e685f] sm:flex-row sm:items-center sm:justify-between"><span>{locale === "zh" ? "梦境记忆属于 Plus。升级后即可开启，记忆开关不受影响。" : "Dreams are part of Plus. Upgrade to turn them on; your memory setting is unaffected."}</span><Link href="/pricing" className="shrink-0 font-semibold text-[#923f30] underline underline-offset-4">{locale === "zh" ? "查看 Plus" : "Explore Plus"}</Link></div>}
          </section>

          <section className="py-8">
            <h2 className="font-serif text-2xl">{copy.membership}</h2>
            {!membershipLoading && (
              <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#ded7cc] bg-[#fffdf8] px-4 py-3.5 text-sm">
                <div className="flex flex-wrap items-center gap-2.5">
                  <span className="font-semibold text-[#282621]">
                    {tier === "premium"
                      ? "Amavey Premium"
                      : tier === "plus"
                        ? "Amavey Plus"
                        : locale === "zh"
                          ? "免费版"
                          : "Free"}
                  </span>
                  {tier !== "free" && expiresAt && (
                    <span className="text-xs text-[#6e685f]">
                      {locale === "zh"
                        ? `有效期至 ${formatDate(expiresAt, false, locale, true)}`
                        : `Active until ${formatDate(expiresAt, false, locale, true)}`}
                    </span>
                  )}
                </div>
                {tier === "free" ? (
                  <Link href="/pricing" className="text-xs font-semibold text-[#923f30] underline underline-offset-4">
                    {locale === "zh" ? "升级 Plus" : "Upgrade to Plus"}
                  </Link>
                ) : (
                  <button
                    type="button"
                    onClick={() => void handleOpenPortal()}
                    disabled={openingPortal}
                    className="inline-flex min-h-9 items-center gap-1.5 text-xs font-semibold text-[#923f30] underline underline-offset-4 disabled:cursor-wait disabled:opacity-60"
                  >
                    {openingPortal ? copy.openingPortal : copy.openPortal}
                    <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>
            )}
            {portalError && <p role="alert" className="mt-2 text-xs text-[#923f30]">{portalError}</p>}
            <div className="mt-4 divide-y divide-[#ded7cc] border-y border-[#ded7cc]">
              <Link href="/memories" className="flex min-h-16 items-center justify-between gap-4 py-4 text-sm font-medium hover:text-[#923f30]"><span className="flex items-center gap-3"><BookOpen className="h-5 w-5 text-[#a34f3d]" strokeWidth={1.6} />{copy.viewMemories}</span><ChevronRight className="h-4 w-4 shrink-0" /></Link>
              <button type="button" onClick={() => void exportData()} disabled={exporting} className="flex min-h-16 w-full items-center justify-between gap-4 py-4 text-left text-sm font-medium hover:text-[#923f30] disabled:cursor-wait disabled:opacity-60"><span>{exporting ? copy.exporting : copy.exportData}</span>{exporting ? <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" /> : <ChevronRight className="h-4 w-4 shrink-0" />}</button>
              <button
                type="button"
                disabled={clearingMemories}
                onClick={() => {
                  setClearExcludeHistory(false);
                  setClearDialogOpen(true);
                }}
                className="flex min-h-16 w-full items-center justify-between gap-4 py-4 text-left text-sm font-medium text-[#923f30] hover:text-[#783024] disabled:cursor-wait disabled:opacity-60"
              >
                <span className="flex items-center gap-3">
                  <Trash2 className="h-5 w-5 text-[#a34f3d]" strokeWidth={1.6} />
                  {clearingMemories ? copy.clearingMemories : copy.clearMemories}
                </span>
                <ChevronRight className="h-4 w-4 shrink-0" />
              </button>
              <Link href="/cancellation" className="flex min-h-16 items-center justify-between gap-4 py-4 text-sm font-medium hover:text-[#923f30]"><span className="flex items-center gap-3"><WalletCards className="h-5 w-5 text-[#a34f3d]" strokeWidth={1.6} />{copy.cancel}</span><ChevronRight className="h-4 w-4 shrink-0" /></Link>
              {FEEDBACK_EXTERNAL ? (
                <a href={FEEDBACK_HREF} target="_blank" rel="noopener noreferrer" className="flex min-h-16 items-center justify-between gap-4 py-4 text-sm font-medium hover:text-[#923f30]"><span className="flex items-center gap-3"><MessageCircle className="h-5 w-5 text-[#a34f3d]" strokeWidth={1.6} />{locale === "zh" ? "体验反馈与问题回报" : "Send feedback or report an issue"}</span><ChevronRight className="h-4 w-4 shrink-0" /></a>
              ) : (
                <Link href={FEEDBACK_HREF} className="flex min-h-16 items-center justify-between gap-4 py-4 text-sm font-medium hover:text-[#923f30]"><span className="flex items-center gap-3"><MessageCircle className="h-5 w-5 text-[#a34f3d]" strokeWidth={1.6} />{locale === "zh" ? "体验反馈与问题回报" : "Send feedback or report an issue"}</span><ChevronRight className="h-4 w-4 shrink-0" /></Link>
              )}
            </div>
            <p className="mt-3 text-xs leading-6 text-[#817a70]">{copy.exportBody}</p>
            {clearDone && (
              <p role="status" className="mt-3 flex items-center gap-2 text-sm text-[#53634b]">
                <Check className="h-4 w-4" />
                {copy.clearMemoriesDone}
              </p>
            )}
            {exportError && <p role="alert" className="mt-3 text-sm text-[#923f30]">{exportError}</p>}
            <p className="mt-6 text-xs leading-6 text-[#817a70]">
              {copy.renewal}{" "}
              <Link href="/privacy" className="font-semibold text-[#6e685f] underline underline-offset-4">{copy.privacy}</Link>
              {" · "}
              <Link href="/refund-policy" className="font-semibold text-[#6e685f] underline underline-offset-4">{locale === "zh" ? "退款政策" : "Refund Policy"}</Link>
              {" · "}
              <Link href="/content-policy" className="font-semibold text-[#6e685f] underline underline-offset-4">{locale === "zh" ? "内容政策" : "Content Policy"}</Link>.
            </p>
          </section>

          <section className="border-t border-[#ded7cc] py-8">
            <h2 className="font-serif text-2xl">{copy.account}</h2>
            <div className="mt-4 flex flex-col gap-4 rounded-xl border border-[#ded7cc] bg-[#fffdf8] px-4 py-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <p className="text-xs text-[#817a70]">{copy.signedInAs}</p>
                <p className="mt-1 truncate text-sm font-medium text-[#282621]">{accountIdentifier || "—"}</p>
              </div>
              <button
                type="button"
                onClick={() => void handleSignOut()}
                disabled={signingOut}
                className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-[10px] border border-[#cfc5b7] bg-white px-4 text-sm font-semibold text-[#8d3f30] transition-colors hover:border-[#a34f3d] hover:bg-[#f6eae4] disabled:cursor-wait disabled:opacity-60"
              >
                {signingOut ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <LogOut className="h-4 w-4" aria-hidden="true" />}
                {signingOut ? copy.signingOut : copy.signOut}
              </button>
            </div>
          </section>
        </div>
      ) : null}

      {clearDialogOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#282621]/45 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="clear-memories-dialog-title"
        >
          <div className="w-full max-w-md border border-[#d8c7b8] bg-[#fffdf8] p-6 shadow-xl">
            <h2 id="clear-memories-dialog-title" className="font-serif text-2xl text-[#282621]">
              {copy.clearMemoriesTitle}
            </h2>
            <p className="mt-3 text-sm leading-6 text-[#5e584f]">{copy.clearMemoriesBody}</p>
            <label className="mt-4 flex cursor-pointer items-start gap-2.5 border-t border-[#ebe3d8] pt-3.5 text-xs leading-5 text-[#574f45]">
              <input
                type="checkbox"
                checked={clearExcludeHistory}
                onChange={(event) => setClearExcludeHistory(event.target.checked)}
                className="mt-0.5 h-4 w-4 shrink-0 accent-[#9e4837]"
              />
              <span>{copy.clearMemoriesExcludeHistory}</span>
            </label>
            <div className="mt-6 flex justify-end gap-3">
              <button
                type="button"
                disabled={clearingMemories}
                onClick={() => {
                  setClearDialogOpen(false);
                  setClearExcludeHistory(false);
                }}
                className="min-h-10 px-4 text-sm text-[#6e685f] hover:text-[#282621]"
              >
                {locale === "zh" ? "取消" : "Cancel"}
              </button>
              <button
                type="button"
                disabled={clearingMemories}
                onClick={() => void handleClearAllMemories()}
                className="min-h-10 rounded-[10px] bg-[#9e4837] px-5 text-sm font-semibold text-white hover:bg-[#833a2c] disabled:opacity-45"
              >
                {clearingMemories ? copy.clearingMemories : copy.clearMemoriesConfirm}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

function SettingToggle({ title, description, checked, disabled, onChange }: { title: string; description: string; checked: boolean; disabled: boolean; onChange: (checked: boolean) => void }) {
  return (
    <div className="flex items-center justify-between gap-5 py-6">
      <div className="max-w-xl"><h3 className="text-sm font-semibold text-[#413d36]">{title}</h3><p className="mt-1 text-sm leading-6 text-[#6e685f]">{description}</p></div>
      <button type="button" role="switch" aria-checked={checked} aria-label={title} disabled={disabled} onClick={() => onChange(!checked)} className="relative h-11 w-14 shrink-0 disabled:cursor-wait disabled:opacity-60">
        <span className={`absolute left-0 top-1.5 h-8 w-14 rounded-full border transition-colors ${checked ? "border-[#9e4837] bg-[#9e4837]" : "border-[#bdb3a5] bg-[#ddd5ca]"}`} aria-hidden="true" />
        <span className={`absolute top-[11px] h-[22px] w-[22px] rounded-full bg-white shadow-sm transition-transform ${checked ? "translate-x-[27px]" : "translate-x-1"}`} aria-hidden="true" />
      </button>
    </div>
  );
}
