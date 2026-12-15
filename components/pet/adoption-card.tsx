"use client";

import { useId, useState } from "react";
import { apiRequest } from "@/components/amara-ui";
import { useLocale } from "@/components/locale-provider";
import { useConsoleQuery } from "@/components/console-query";
import { normalizePetName, type PetResponse } from "@/lib/pet";
import { Mamo } from "./mamo";
import { MamoKeepsake } from "./keepsake";

export function AdoptionCard({ companionId, turnId, active }: {
  companionId: string; turnId: string; active: boolean;
}) {
  const { locale } = useLocale();
  const zh = locale === "zh";
  const { data, mutate } = useConsoleQuery<PetResponse>("/api/pet");
  const [draft,setDraft] = useState("");
  const [busy,setBusy] = useState(false);
  const [failed,setFailed] = useState(false);
  const inputId = useId();
  const nickname = normalizePetName(draft);

  if (data?.pet?.adoption_turn_id === turnId) return <MamoKeepsake pet={data.pet} />;
  if (!active || data?.pet || data?.invite_turn_id !== turnId) return null;

  async function submit(action: "adopt" | "decline") {
    if (busy || (action === "adopt" && !nickname)) return;
    setBusy(true);
    setFailed(false);
    try {
      await mutate(apiRequest<PetResponse>("/api/pet?companion_id=" + encodeURIComponent(companionId), {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, nickname, turn_id: turnId, locale,
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone }),
      }), { revalidate: false });
    } catch {
      setFailed(true);
      void mutate();
    } finally { setBusy(false); }
  }

  return (
    <form onSubmit={e => { e.preventDefault(); void submit("adopt"); }}
      className="w-[300px] max-w-full rounded-[20px] border border-[#e3d6c6] bg-[#fffaf2] px-5 pb-4 pt-3 text-center shadow-[0_4px_16px_rgba(90,60,40,.035)]">
      <Mamo pose="idle" className="mx-auto w-24 text-brand" />
      <label htmlFor={inputId} className="block text-balance font-serif text-xl tracking-tight text-[#49352a]">
        {zh ? "给它取个小名吧" : "A nickname for Mamo"}
      </label>
      <input id={inputId} className="mt-4 min-h-11 w-full rounded-xl border border-[#dbcebe] bg-[#fffdf9] px-3 text-center text-base text-[#43372e] focus:outline-brand"
        placeholder={zh ? "比如，糯米" : "Something like Mochi"} value={draft} disabled={busy}
        autoComplete="off" onChange={e => setDraft(e.target.value)} aria-invalid={!!draft && !nickname} />
      {draft && !nickname && <p role="status" className="mt-2 text-xs text-brand">{zh ? "用文字或数字开头，最多 20 个字符。" : "Start with a letter or number, up to 20 characters."}</p>}
      {failed && <p role="alert" className="mt-2 text-xs text-brand">{zh ? "暂时没能保存，请重试。" : "Couldn’t save. Please try again."}</p>}
      <div className="mt-4 flex flex-wrap items-center justify-center gap-x-3">
        <button disabled={busy || !nickname} className="min-h-11 rounded-xl bg-[#a34f3d] px-5 text-sm text-white hover:bg-[#893f31] disabled:opacity-50">
          {zh ? "一起领养" : "Adopt together"}
        </button>
        <button type="button" disabled={busy} onClick={() => void submit("decline")} className="min-h-11 px-2 text-sm text-[#776757] hover:text-brand">
          {zh ? "以后再说" : "Maybe later"}
        </button>
      </div>
    </form>
  );
}
