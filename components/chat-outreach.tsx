"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ChatTimelineMessage } from "@/lib/chat-timeline";

type Status = {
  enabled: boolean;
  available: boolean;
  pausedByMemory?: boolean;
  pausedByAccount?: boolean;
  latest?: ChatTimelineMessage | null;
};

export function useChatOutreach(companionId: string | null, active: boolean, drawer: boolean, receive: (message: ChatTimelineMessage) => void) {
  const [status, setStatus] = useState<Status | null>(null);
  const [loading, setLoading] = useState(Boolean(companionId));
  const [loadError, setLoadError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const revision = useRef(0);
  const pendingRef = useRef(false);
  const busyRef = useRef(false);
  const activeRef = useRef(active);
  const receiveRef = useRef(receive);
  const controllerRef = useRef<AbortController | null>(null);
  activeRef.current = active;
  receiveRef.current = receive;

  const url = companionId ? "/api/companion/outreach?companion_id=" + encodeURIComponent(companionId) : null;

  const refresh = useCallback(async (force = false) => {
    if (!url || pendingRef.current || busyRef.current || (!force && document.hidden)) return;
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    pendingRef.current = true;
    const version = revision.current;
    try {
      const res = await fetch(url, { cache: "no-store", signal: controller.signal });
      if (!res.ok) throw Error();
      const data: Status = await res.json();
      if (controller.signal.aborted || revision.current !== version) return;
      setStatus(data);
      setLoadError(false);
      if (activeRef.current && data.latest?.id) {
        receiveRef.current({ ...data.latest, localId: "server:" + data.latest.id, animate: true });
      }
    } catch {
      if (!controller.signal.aborted && revision.current === version) setLoadError(true);
    } finally {
      if (controllerRef.current === controller) {
        controllerRef.current = null;
        pendingRef.current = false;
        if (revision.current === version) setLoading(false);
      }
    }
  }, [url]);

  useEffect(() => {
    controllerRef.current?.abort();
    controllerRef.current = null;
    pendingRef.current = false;
    busyRef.current = false;
    setStatus(null);
    setLoading(Boolean(url));
    setLoadError(false);
    setError(false);
    setBusy(false);
    if (url) void refresh();
    return () => {
      revision.current++;
      controllerRef.current?.abort();
      controllerRef.current = null;
      pendingRef.current = false;
    };
  }, [url, refresh]);

  useEffect(() => {
    if (!url) return;
    const onVisibility = () => { if (!document.hidden) void refresh(); };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [url, refresh]);

  const enabled = Boolean(status?.enabled);
  useEffect(() => {
    if (!url || !active || !enabled) return;
    const timer = window.setInterval(() => { void refresh(); }, 120_000);
    return () => window.clearInterval(timer);
  }, [url, active, enabled, refresh]);

  const prevDrawer = useRef(drawer);
  useEffect(() => {
    const opened = drawer && !prevDrawer.current;
    prevDrawer.current = drawer;
    if (opened && url) void refresh(true);
  }, [drawer, url, refresh]);

  const prevActive = useRef(active);
  useEffect(() => {
    const resumed = active && !prevActive.current;
    prevActive.current = active;
    if (resumed && url) void refresh();
  }, [active, url, refresh]);

  async function toggle() {
    if (!url || !status || busyRef.current) return;
    controllerRef.current?.abort();
    controllerRef.current = null;
    pendingRef.current = false;
    const version = ++revision.current;
    busyRef.current = true;
    setBusy(true);
    setError(false);
    try {
      const res = await fetch(url, {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: !status.enabled }),
      });
      if (!res.ok) throw Error();
      if (revision.current === version) setStatus({ ...status, enabled: !status.enabled });
    } catch {
      if (revision.current === version) setError(true);
    } finally {
      if (revision.current === version) {
        busyRef.current = false;
        setBusy(false);
      }
    }
  }
  return { status, loading, loadError, busy, error, toggle };
}

export function OutreachSwitch({ locale, control }: { locale: "zh" | "en"; control: ReturnType<typeof useChatOutreach> }) {
  const { status, loading, loadError, busy, error, toggle } = control;
  const zh = locale === "zh";
  const enabled = !!status?.enabled;
  const disabled = busy || !status || (!status.available && !enabled);
  const description = !status
    ? loading
      ? zh ? "正在读取主动留言设置…" : "Checking note settings…"
      : loadError
        ? zh ? "暂时无法读取主动留言设置，请稍后重试。" : "Couldn’t load note settings. Try again later."
        : zh ? "主动留言暂不可用。" : "Messages are temporarily unavailable."
    : !status.available
      ? zh ? "主动留言暂不可用。" : "Messages are temporarily unavailable."
      : zh ? "只在这段网页聊天里。安静一天后，她偶尔会在当地 10 点到 21 点留言。没接话就不会再发。关闭记忆也会暂停留言。"
        : "After a day of quiet, she may leave a note here between 10 am and 9 pm local time. No follow-ups until you write back. Turning memory off pauses notes.";
  return (
    <div className="mx-4 mb-4 rounded-2xl border border-[#E0D7CB] bg-[#FFFDF8] px-4 pb-4 pt-2">
      <button type="button" role="switch" aria-checked={enabled} aria-describedby="outreach-description"
        disabled={disabled} onClick={toggle}
        className="flex min-h-11 w-full items-center justify-between gap-3 rounded-lg text-left text-sm text-[#37332D] focus-visible:ring-2 focus-visible:ring-[#A34F3D] disabled:opacity-60">
        {zh ? "允许 Amavey 主动留言" : "Let Amavey write first"}
        <span aria-hidden="true" className={"flex h-6 w-10 shrink-0 items-center rounded-full p-1 " + (enabled ? "justify-end bg-[#A34F3D]" : "justify-start bg-[#C6BDB2]")}>
          <span className="h-4 w-4 rounded-full bg-white shadow-sm" />
        </span>
      </button>
      <p id="outreach-description" className="text-xs leading-5 text-[#75695D]">{description}</p>
      {enabled && status?.available && status.pausedByMemory && (
        <p className="mt-1 text-xs leading-5 text-[#8A5A32]">
          {zh ? "当前已关闭记忆，主动留言会保持暂停。" : "Memory is currently off, so proactive notes are paused."}
        </p>
      )}
      {enabled && status?.available && !status.pausedByMemory && status.pausedByAccount && (
        <p className="mt-1 text-xs leading-5 text-[#8A5A32]">
          {zh ? "账号级主动联系开关已关闭，暂不会发送留言。" : "Account-level proactive outreach is turned off."}
        </p>
      )}
      {error && <p role="alert" className="mt-1 text-xs text-[#A34F3D]">{zh ? "没能保存，请再试一次。" : "Couldn’t save. Try again."}</p>}
    </div>
  );
}
