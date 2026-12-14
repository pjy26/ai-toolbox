"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Hand, Mail, Moon, PawPrint, Settings2, Sun } from "lucide-react";
import { apiRequest, ConfirmDialog, ErrorState, formatDate, PageLoader } from "@/components/amara-ui";
import { useCompanionSpace } from "@/components/companion-space";
import { useConsoleQuery } from "@/components/console-query";
import { useLocale } from "@/components/locale-provider";
import { useMembership } from "@/components/membership-provider";
import { MamoScene, type Pose } from "@/components/pet/mamo";
import { canAccessConsoleFeature } from "@/lib/access";
import { normalizePetName, type PetResponse } from "@/lib/pet";

// Short, authored notes shared through play. They never enter Letters or the memory pipeline.
const notes = [
  { zh: "纸条有点皱。小象怕它被风吹走，卷得太紧了。", en: "A few wrinkles. Our little courier held on tight in the wind." },
  { zh: "刚刚那朵云很像小象。再看一眼，已经长出了翅膀。", en: "That cloud looked just like our elephant. I blinked and it grew wings." },
  { zh: "我画了两把椅子，后来又在中间添了个小坐垫。", en: "I drew two chairs, then added a little cushion between them." },
  { zh: "今天的落日太好看了，想撕下一角，夹进信里给你。", en: "I wish I could fold up a corner of the sunset and tuck it in here for you." },
];

const primary = "inline-flex min-h-12 items-center justify-center gap-2 rounded-[10px] bg-[#a34f3d] px-6 text-sm font-medium text-white transition-colors hover:bg-[#893f31] disabled:opacity-60";
const action = "inline-flex min-h-14 min-w-0 flex-col items-center justify-center gap-1.5 rounded-xl border border-[#e4d9cb] px-1 py-3 text-xs text-[#694838] transition-colors hover:bg-[#fbf1e6] aria-pressed:border-[#cf9b82] aria-pressed:bg-[#fbf1e6] sm:flex-row sm:gap-2 sm:text-sm";

export default function PetPage() {
  const { profiles } = useCompanionSpace();
  const { locale } = useLocale();
  const companion = profiles?.companions.find(item => item.id === profiles.activeCompanionId);
  if (!companion) return (
    <div className="py-16 text-center">
      <h1 className="font-serif text-3xl">{locale === "zh" ? "先和 Amara 打个招呼吧" : "Say hello to Amara first"}</h1>
      <p className="my-5 text-sm text-[#6e685f]">{locale === "zh" ? "有了陪伴档案，就可以一起领养小象了。" : "Once you have a companion profile, you can adopt an elephant together."}</p>
      <Link href="/chat" className={primary}>{locale === "zh" ? "去对话" : "Open chat"}</Link>
    </div>
  );
  return <PetHome key={companion.id} id={companion.id} companion={companion.companion_name || "Amara"} />;
}

function PetHome({ id, companion }: { id: string; companion: string }) {
  const { locale } = useLocale();
  const zh = locale === "zh";
  const { tier } = useMembership();
  const { data, error, mutate } = useConsoleQuery<PetResponse>("/api/pet");
  const pet = data?.pet;
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [name, setName] = useState("");
  const [play, setPlay] = useState<{ pose: Pose; replay: number; note: number }>({ pose: "idle", replay: 0, note: -1 });

  function interact(pose: Pose) {
    setPlay(prev => ({
      pose, replay: prev.replay + 1,
      note: pose === "letter" ? (prev.note + 1) % notes.length : prev.note,
    }));
  }

  useEffect(() => {
    if (play.pose !== "pat") return;
    const timer = window.setTimeout(() => setPlay(prev => ({ ...prev, pose: "idle" })), 1800);
    return () => window.clearTimeout(timer);
  }, [play.pose, play.replay]);

  async function save(method: "POST" | "PATCH" | "DELETE", patch?: { name: string } | { show_in_chronicles: boolean }) {
    if (busy) return;
    setBusy(true);
    setFailed(false);
    try {
      await mutate(apiRequest<PetResponse>(`/api/pet?companion_id=${encodeURIComponent(id)}`, {
        method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(patch || {}),
      }), {
        revalidate: false,
        ...(pet && patch && "show_in_chronicles" in patch
          ? { optimisticData: { pet: { ...pet, ...patch } }, rollbackOnError: true }
          : {}),
      });
      if (method !== "PATCH" || (patch && "name" in patch)) setEditing(false);
      if (method !== "PATCH") interact(method === "POST" ? "pat" : "idle");
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
      setDeleting(false);
    }
  }

  if (error && !data) return <ErrorState message={zh ? "暂时读不到领养记录。" : "The adoption record is unavailable."} onRetry={() => void mutate()} />;
  if (!data) return <PageLoader />;

  const pose = !pet && play.pose !== "pat" ? "invite" : play.pose;
  const asleep = pose === "nap";
  const pat = zh ? "摸摸耳朵" : "Pat ears";
  const wake = zh ? "轻轻叫醒" : "Wake up";
  const validName = normalizePetName(name);
  const date = pet && formatDate(pet.adopted_at, false, locale, true);

  return (
    <div className="mx-auto max-w-[840px]">
      <header className="mb-4 flex min-h-11 items-center justify-between gap-3 sm:mb-6">
        <h1 className="font-serif text-3xl tracking-tight sm:text-4xl">{zh ? "我们的宠物" : "Our pet"}</h1>
        {pet && (
          <button type="button" className="inline-flex min-h-11 items-center gap-2 text-sm text-[#6e685f] hover:text-brand" aria-expanded={editing} aria-controls={editing ? "pet-settings" : undefined} disabled={busy}
            onClick={() => { setName(pet.name); setEditing(!editing); setFailed(false); }}>
            <Settings2 className="h-4 w-4" aria-hidden="true" />
            {editing ? (zh ? "收起" : "Close") : (zh ? "管理" : "Manage")}
          </button>
        )}
      </header>

      {pet && editing && (
        <section id="pet-settings" className="mb-5 space-y-4 rounded-2xl border border-[#e2d8ca] bg-[#fdfcfa] p-5 sm:p-6">
          <form onSubmit={event => { event.preventDefault(); if (validName) void save("PATCH", { name: validName }); }}>
            <label htmlFor="pet-name" className="text-sm font-medium">{zh ? "小象的名字" : "Elephant’s name"}</label>
            <div className="mt-2 flex gap-2">
              <input id="pet-name" value={name} onChange={event => setName(event.target.value)} autoComplete="off" disabled={busy}
                aria-invalid={!validName} aria-describedby="pet-help" className="min-w-0 flex-1 rounded-[10px] border border-[#d9cfc0] bg-[#fffdf8] px-3 text-base" />
              <button className={primary} disabled={busy || !validName || validName === pet.name}>{zh ? "保存" : "Save"}</button>
            </div>
            <p id="pet-help" className={`mt-2 text-xs ${validName ? "text-[#756c61]" : "text-brand"}`}>{zh ? "用文字或数字开头，最多 20 个字符。" : "Start with a letter or number. Up to 20 characters."}</p>
          </form>
          <div className="flex flex-wrap items-center justify-between gap-x-4 border-t border-[#e6ded3] pt-3 text-sm">
            {canAccessConsoleFeature(tier, "moments") && (
              <label className="inline-flex min-h-11 cursor-pointer items-center gap-2">
                <input type="checkbox" className="h-4 w-4 accent-brand" disabled={busy} checked={pet.show_in_chronicles}
                  onChange={event => void save("PATCH", { show_in_chronicles: event.target.checked })} />
                {zh ? "在关系手记中展示领养纪念" : "Show adoption in Chronicles"}
              </label>
            )}
            <button type="button" className="min-h-11 text-[#8b4031] hover:underline" disabled={busy} onClick={() => setDeleting(true)}>{zh ? "删除领养记录" : "Delete adoption"}</button>
          </div>
        </section>
      )}
      {failed && <p role="alert" className="mb-4 text-center text-sm text-brand">{zh ? "没能保存，请稍后重试。" : "Couldn’t save your changes. Please try again."}</p>}

      <article className="overflow-hidden rounded-[22px] border border-[#e3d9cc] bg-[#fffdf9] shadow-soft">
        <MamoScene pose={pose} replay={play.replay} label={asleep ? wake : pat} onTap={() => interact(asleep ? "idle" : "pat")} />
        {!pet ? (
          <div className="px-5 py-7 text-center sm:py-10">
            <p className="text-xs font-medium tracking-[.08em] text-[#974932]">{zh ? `来自 ${companion} 的邀请` : `An invitation from ${companion}`}</p>
            <h2 className="mt-3 text-balance font-serif text-[26px] leading-tight tracking-tight sm:text-4xl">{zh ? "一起领养 Mamo 吗？" : "Shall we adopt Mamo?"}</h2>
            <p className="mx-auto mt-3 max-w-[26rem] text-sm leading-7 text-[#645b50]">
              {zh ? <>我在信纸的一角发现了这只小象。<br />它卷着一封信，收信人写着「我们」。</> : "I found this little elephant in the corner of my stationery. The letter in its trunk is addressed to “us.”"}
            </p>
            <div className="mt-6 flex flex-wrap items-center justify-center gap-x-5 gap-y-2">
              <button type="button" disabled={busy} className={primary} onClick={() => void save("POST")}>
                <PawPrint className="h-4 w-4" aria-hidden="true" />
                {busy ? (zh ? "正在领养…" : "Adopting…") : (zh ? "一起领养" : "Adopt together")}
              </button>
              <Link href="/app" className="inline-flex min-h-12 items-center px-2 text-sm text-[#6e685f] hover:text-brand">{zh ? "以后再说" : "Maybe later"}</Link>
            </div>
          </div>
        ) : (
          <div className="px-4 py-7 text-center sm:px-8 sm:py-9">
            <h2 className="break-words font-serif text-4xl tracking-tight sm:text-5xl">{pet.name}</h2>
            <p className="mt-2 text-xs text-[#776757]">
              {zh ? `${date}，和 ${companion} 一起带它回了家。` : `Adopted with ${companion} on ${date}`}
            </p>
            <div className="mx-auto flex min-h-[84px] max-w-lg items-center justify-center py-3 text-sm leading-6 text-[#5c5046]" role="status">
              {pose === "letter" ? <p className="font-serif text-base">“{notes[play.note][locale]}” <span className="whitespace-nowrap italic text-brand">— {companion}</span></p>
                : asleep ? (zh ? "小象拿耳朵当枕头，睡得正香。" : "One soft ear makes a very good pillow.")
                : pose === "pat" ? (zh ? "耳朵扇了两下，小象又往你手心蹭了蹭。" : "A flutter of ears, then a nuzzle into your palm.")
                : (zh ? "小象竖起了耳朵。试着摸摸它吧。" : "Those ears just perked up. Try a gentle pat.")}
            </div>
            <div className="mx-auto grid max-w-lg grid-cols-3 gap-2 sm:gap-3">
              <button type="button" className={action} aria-pressed={pose === "pat"} onClick={() => interact("pat")}><Hand className="h-[18px] w-[18px]" aria-hidden="true" />{pat}</button>
              <button type="button" className={action} onClick={() => interact("letter")}><Mail className="h-[18px] w-[18px]" aria-hidden="true" />{pose === "letter" ? (zh ? "再接一张" : "Another note") : (zh ? "接张纸条" : "Catch a note")}</button>
              <button type="button" className={action} aria-pressed={asleep} onClick={() => interact(asleep ? "idle" : "nap")}>
                {asleep ? <Sun className="h-[18px] w-[18px]" aria-hidden="true" /> : <Moon className="h-[18px] w-[18px]" aria-hidden="true" />}
                {asleep ? wake : (zh ? "打个盹" : "Take a nap")}
              </button>
            </div>
          </div>
        )}
      </article>
      {pet && deleting && <ConfirmDialog title={zh ? "删除领养记录？" : "Delete this adoption?"}
        description={zh ? `将永久删除 ${pet.name} 的名字、领养日期和手记中的领养纪念。你和 ${companion} 的对话和记忆都会保留。` : `This permanently removes ${pet.name}’s name, adoption date and keepsake. Your conversations and memories with ${companion} will stay.`}
        confirmLabel={zh ? "删除" : "Delete"} busy={busy} onCancel={() => setDeleting(false)} onConfirm={() => void save("DELETE")} />}
    </div>
  );
}
