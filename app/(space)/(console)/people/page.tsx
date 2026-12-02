"use client";

import Link from "next/link";
import { useState } from "react";
import { ChevronDown, ChevronUp, LockKeyhole, Plus, Trash2, UserRound, UsersRound, X } from "lucide-react";
import { useMembership } from "@/components/membership-provider";
import { useCompanionSpace } from "@/components/companion-space";
import { useConsoleQuery } from "@/components/console-query";
import { apiRequest, ConfirmDialog, ErrorState, formatDate, PageLoader } from "@/components/amara-ui";
import { useLocale } from "@/components/locale-provider";
import { consoleCopy } from "@/lib/console-copy";
import { relationshipCopy } from "@/lib/relationship-copy";
import type { ImportantPerson } from "@/lib/people-records";

type PeopleResponse = {
  companionId: string | null;
  people: ImportantPerson[];
  totalCount: number;
  limit: number | null;
};

export default function PeoplePage() {
  const { locale } = useLocale();
  const copy = consoleCopy[locale].people;
  const relationship = relationshipCopy[locale];
  const membership = useMembership();
  const activeCompanionId = useCompanionSpace().profiles?.activeCompanionId || null;
  const { data, loading, errorMessage: error, mutate: load } = useConsoleQuery<PeopleResponse>("/api/people");

  const people = data?.people || [];
  const limit = data?.limit ?? (membership.tier === "free" ? 1 : null);
  const canAddMore = limit === null || (data?.totalCount ?? people.length) < limit;

  const [openId, setOpenId] = useState<string | null>(null);
  const [actionError, setActionError] = useState("");
  const [busy, setBusy] = useState(false);

  // Add person form
  const [addOpen, setAddOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const [newRelation, setNewRelation] = useState("");
  const [newNote, setNewNote] = useState("");

  // Per-person update draft & relation edit
  const [noteDrafts, setNoteDrafts] = useState<Record<string, string>>({});
  const [editingRelationId, setEditingRelationId] = useState<string | null>(null);
  const [relationDraft, setRelationDraft] = useState("");
  const [deleting, setDeleting] = useState<ImportantPerson | null>(null);

  const labels: Record<string, string> = locale === "zh"
    ? { relation: "关系", relationship: "关系", description: "关于这个人", notes: "记得的事", birthday: "生日", personality: "性格", 关系: "关系", 描述: "关于这个人", 备注: "记得的事" }
    : { relation: "Relationship", relationship: "Relationship", description: "About them", notes: "Remembered", birthday: "Birthday", personality: "Personality", 关系: "Relationship", 描述: "About them", 备注: "Remembered" };

  async function handleAddPerson() {
    if (!newName.trim() || busy) return;
    setBusy(true);
    setActionError("");
    try {
      const updated = await apiRequest<PeopleResponse>("/api/people", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: newName.trim(),
          relation: newRelation.trim(),
          note: newNote.trim(),
          companion_id: activeCompanionId,
          locale,
        }),
      });
      await load(updated, { revalidate: false });
      setNewName("");
      setNewRelation("");
      setNewNote("");
      setAddOpen(false);
      const added = updated.people[updated.people.length - 1];
      if (added) setOpenId(added.id);
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : (locale === "zh" ? "未能保存，请稍后重试。" : "Could not save. Please try again."));
    } finally {
      setBusy(false);
    }
  }

  async function handleAddUpdate(person: ImportantPerson) {
    const text = (noteDrafts[person.id] || "").trim();
    if (!text || busy) return;
    setBusy(true);
    setActionError("");
    try {
      const updated = await apiRequest<PeopleResponse>("/api/people", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: person.id,
          addNote: text,
          companion_id: activeCompanionId,
          locale,
        }),
      });
      await load(updated, { revalidate: false });
      setNoteDrafts((current) => ({ ...current, [person.id]: "" }));
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : (locale === "zh" ? "未能添加近况，请重试。" : "Could not add update. Please try again."));
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveRelation(person: ImportantPerson) {
    if (busy) return;
    setBusy(true);
    setActionError("");
    try {
      const updated = await apiRequest<PeopleResponse>("/api/people", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: person.id,
          relation: relationDraft.trim(),
          companion_id: activeCompanionId,
          locale,
        }),
      });
      await load(updated, { revalidate: false });
      setEditingRelationId(null);
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : (locale === "zh" ? "未能更新关系，请重试。" : "Could not update relationship. Please try again."));
    } finally {
      setBusy(false);
    }
  }

  async function handleRemoveUpdate(person: ImportantPerson, index: number) {
    if (busy) return;
    setBusy(true);
    setActionError("");
    try {
      const updated = await apiRequest<PeopleResponse>("/api/people", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: person.id,
          removeNoteIndex: index,
          companion_id: activeCompanionId,
          locale,
        }),
      });
      await load(updated, { revalidate: false });
    } catch {
      setActionError(locale === "zh" ? "未能删除这条记录，请重试。" : "Could not remove that note. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  async function handleDeletePerson() {
    if (!deleting || busy) return;
    setBusy(true);
    setActionError("");
    try {
      const updated = await apiRequest<PeopleResponse>("/api/people", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: deleting.id,
          companion_id: activeCompanionId,
        }),
      });
      await load(updated, { revalidate: false });
      if (openId === deleting.id) setOpenId(null);
      setDeleting(null);
    } catch {
      setActionError(locale === "zh" ? "未能删除，请重试。" : "Could not delete. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <header className="flex flex-col gap-5 border-b border-[#ded7cc] pb-8 sm:flex-row sm:items-end sm:justify-between">
        <div className="max-w-2xl">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#a34f3d]">{copy.eyebrow}</p>
          <h1 className="mt-3 font-serif text-4xl tracking-[-0.03em] sm:text-5xl">{copy.title}</h1>
          <p className="mt-4 text-sm leading-7 text-[#6e685f]">{copy.body}</p>
        </div>
        {canAddMore && (
          <button
            type="button"
            onClick={() => {
              setAddOpen(true);
              setActionError("");
            }}
            className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-[10px] bg-[#9e4837] px-5 text-sm font-semibold text-white transition-colors hover:bg-[#833a2c]"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            {locale === "zh" ? "介绍一位重要的人" : "Add someone"}
          </button>
        )}
      </header>

      {membership.tier === "free" && (
        <aside className="mt-6 flex flex-col gap-4 border-y border-[#d8cfc2] py-5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex max-w-2xl items-start gap-3">
            <LockKeyhole className="mt-1 h-4 w-4 shrink-0 text-[#a34f3d]" />
            <p className="text-sm leading-6 text-[#625d55]">{relationship.peopleLimit}</p>
          </div>
          <Link href="/pricing?from=people" className="shrink-0 text-sm font-semibold text-[#923f30] underline underline-offset-4">
            {relationship.peopleLimitAction}
          </Link>
        </aside>
      )}

      {actionError && (
        <div className="mt-6 border-l-2 border-[#b75c47] bg-[#f6eae4] px-4 py-3 text-sm text-[#813d30]" role="alert">
          {actionError}
        </div>
      )}

      {addOpen && (
        <section className="mt-6 border border-[#d8c7b8] bg-[#fffaf2] p-5 sm:p-6">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="font-serif text-2xl text-[#282621]">
                {locale === "zh" ? "把重要的人介绍给 Amara" : "Introduce someone important"}
              </h2>
              <p className="mt-1 text-xs leading-6 text-[#6e685f]">
                {locale === "zh"
                  ? "以后聊天再提起 TA 时，Amara 会自然接着这些线索，也会把新的近况持续收在这里。"
                  : "When you bring them up in future talks, Amara will remember who they are and keep new updates here."}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setAddOpen(false)}
              aria-label={locale === "zh" ? "取消" : "Cancel"}
              className="flex h-9 w-9 items-center justify-center rounded-full text-[#756f66] hover:bg-[#efe6da]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <form
            className="mt-4 space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              void handleAddPerson();
            }}
          >
            <div className="grid gap-3 sm:grid-cols-2">
              <input
                type="text"
                required
                maxLength={60}
                value={newName}
                onChange={(event) => setNewName(event.target.value)}
                placeholder={locale === "zh" ? "名字或称呼（如：林琳、阿哲）" : "Name (e.g., Maya, Dad)"}
                className="min-h-11 border border-[#cfc5b7] bg-[#fffdf8] px-3 text-sm outline-none focus:border-[#a34f3d]"
              />
              <input
                type="text"
                maxLength={40}
                value={newRelation}
                onChange={(event) => setNewRelation(event.target.value)}
                placeholder={locale === "zh" ? "和你的关系（如：妹妹、最好的朋友）" : "Relationship (e.g., Sister, Best friend)"}
                className="min-h-11 border border-[#cfc5b7] bg-[#fffdf8] px-3 text-sm outline-none focus:border-[#a34f3d]"
              />
            </div>
            <textarea
              rows={2}
              maxLength={500}
              value={newNote}
              onChange={(event) => setNewNote(event.target.value)}
              placeholder={locale === "zh" ? "关于 TA 的一点近况或背景（可选）" : "Anything worth remembering about them right now (optional)"}
              className="block w-full border border-[#cfc5b7] bg-[#fffdf8] p-3 text-sm outline-none focus:border-[#a34f3d]"
            />
            <div className="flex justify-end gap-3">
              <button type="button" disabled={busy} onClick={() => setAddOpen(false)} className="min-h-10 px-4 text-sm text-[#6e685f]">
                {locale === "zh" ? "取消" : "Cancel"}
              </button>
              <button
                type="submit"
                disabled={busy || !newName.trim()}
                className="min-h-10 rounded-[10px] bg-[#9e4837] px-5 text-sm font-semibold text-white hover:bg-[#833a2c] disabled:opacity-45"
              >
                {locale === "zh" ? "记下来" : "Save"}
              </button>
            </div>
          </form>
        </section>
      )}

      {loading ? (
        <PageLoader />
      ) : error ? (
        <ErrorState message={error} onRetry={() => void load()} />
      ) : people.length === 0 ? (
        <div className="py-16 sm:py-20">
          <UsersRound className="h-8 w-8 text-[#a98a78]" strokeWidth={1.3} />
          <h2 className="mt-5 font-serif text-3xl">{copy.emptyTitle}</h2>
          <p className="mt-3 max-w-lg text-sm leading-7 text-[#6e685f]">{copy.emptyBody}</p>
        </div>
      ) : (
        <div className="mt-8 grid items-start gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {people.map((person) => {
            const open = openId === person.id;
            const noteCount = person.updates.length + person.extraDetails.length;
            return (
              <article
                key={person.id}
                className={`border bg-[#fffdf8] transition-colors ${open ? "border-[#b9917f] sm:col-span-2 lg:col-span-2" : "border-[#ded7cc]"}`}
              >
                <button
                  type="button"
                  onClick={() => setOpenId(open ? null : person.id)}
                  aria-expanded={open}
                  className="flex min-h-24 w-full items-center justify-between gap-4 px-5 py-5 text-left"
                >
                  <span className="flex min-w-0 items-center gap-4">
                    <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#f0e4d8] text-[#94513f]">
                      <UserRound className="h-5 w-5" strokeWidth={1.5} />
                    </span>
                    <span className="min-w-0">
                      <span className="flex flex-wrap items-center gap-2">
                        <span className="truncate font-serif text-2xl text-[#37332d]">{person.name}</span>
                        {person.relation && (
                          <span className="rounded-full border border-[#dccfc0] bg-[#f8f1e9] px-2.5 py-0.5 text-[11px] font-medium text-[#813d30]">
                            {person.relation}
                          </span>
                        )}
                      </span>
                      <span className="mt-1 block text-xs text-[#817a70]">
                        {noteCount > 0
                          ? (locale === "zh" ? `${noteCount} 条记得的线索` : `${noteCount} remembered notes`)
                          : (locale === "zh" ? "点开补充关于 TA 的事" : "Open to add details")}
                      </span>
                    </span>
                  </span>
                  <span className="flex shrink-0 items-center gap-2 text-xs text-[#817a70]">
                    {open ? copy.close : copy.open}
                    {open ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                  </span>
                </button>

                {open && (
                  <div className="border-t border-[#e7ddd2] bg-[#f8f1e9] px-6 py-6 space-y-5">
                    {/* Relation editor */}
                    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#e5d9cc] pb-4">
                      {editingRelationId === person.id ? (
                        <form
                          className="flex flex-1 flex-wrap items-center gap-2"
                          onSubmit={(event) => {
                            event.preventDefault();
                            void handleSaveRelation(person);
                          }}
                        >
                          <input
                            type="text"
                            maxLength={40}
                            value={relationDraft}
                            onChange={(event) => setRelationDraft(event.target.value)}
                            placeholder={locale === "zh" ? "关系标签（如：妹妹、大学室友）" : "Relationship label"}
                            className="min-h-9 flex-1 border border-[#cfc5b7] bg-[#fffdf8] px-3 text-xs outline-none focus:border-[#a34f3d]"
                          />
                          <button type="submit" disabled={busy} className="text-xs font-semibold text-[#9e4837] underline">
                            {locale === "zh" ? "保存" : "Save"}
                          </button>
                          <button type="button" onClick={() => setEditingRelationId(null)} className="text-xs text-[#6e685f]">
                            {locale === "zh" ? "取消" : "Cancel"}
                          </button>
                        </form>
                      ) : (
                        <>
                          <div className="text-xs text-[#6e574d]">
                            <span className="font-semibold uppercase tracking-[0.12em] text-[#94513f]">
                              {locale === "zh" ? "关系" : "Relationship"}
                            </span>
                            <span className="ml-2 text-sm text-[#37332d]">
                              {person.relation || (locale === "zh" ? "未注明" : "Not specified")}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingRelationId(person.id);
                              setRelationDraft(person.relation);
                            }}
                            className="text-xs text-[#6e574d] underline underline-offset-2"
                          >
                            {locale === "zh" ? "修改关系" : "Edit relationship"}
                          </button>
                        </>
                      )}
                    </div>

                    {/* Timeline updates */}
                    {person.updates.length > 0 ? (
                      <div>
                        <p className="text-xs font-semibold uppercase tracking-[0.13em] text-[#94513f]">
                          {locale === "zh" ? "记得的事与近况" : "Remembered updates"}
                        </p>
                        <ol className="mt-3 space-y-3 border-l border-[#d5c3b3] pl-4">
                          {person.updates.map((update, index) => (
                            <li key={`${person.id}-u-${index}`} className="flex items-start justify-between gap-3">
                              <div>
                                <p className="text-sm leading-6 text-[#3f3a34]">{update.text}</p>
                                {update.at && (
                                  <p className="mt-0.5 text-[11px] text-[#817a70]">
                                    {formatDate(update.at, false, locale)}
                                  </p>
                                )}
                              </div>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleRemoveUpdate(person, index)}
                                aria-label={locale === "zh" ? "删除这条近况" : "Remove note"}
                                className="shrink-0 p-1 text-[#9a8e82] hover:text-[#9e4837]"
                              >
                                <X className="h-3.5 w-3.5" />
                              </button>
                            </li>
                          ))}
                        </ol>
                      </div>
                    ) : person.extraDetails.length === 0 ? (
                      <p className="text-sm leading-7 text-[#625d55]">{copy.detailFallback}</p>
                    ) : null}

                    {person.extraDetails.length > 0 && (
                      <dl className="space-y-3">
                        {person.extraDetails.map(([key, value]) => (
                          <div key={key}>
                            <dt className="text-xs font-semibold uppercase tracking-[0.13em] text-[#94513f]">
                              {labels[key] || key.replaceAll("_", " ")}
                            </dt>
                            <dd className="mt-1 text-sm leading-7 text-[#49453e]">{value}</dd>
                          </div>
                        ))}
                      </dl>
                    )}

                    {/* Add a new update for this person */}
                    <form
                      className="flex flex-col gap-2 border-t border-[#e5d9cc] pt-4 sm:flex-row"
                      onSubmit={(event) => {
                        event.preventDefault();
                        void handleAddUpdate(person);
                      }}
                    >
                      <input
                        type="text"
                        maxLength={500}
                        value={noteDrafts[person.id] || ""}
                        onChange={(event) => setNoteDrafts((current) => ({ ...current, [person.id]: event.target.value }))}
                        placeholder={locale === "zh" ? `补充一条关于 ${person.name} 的近况…` : `Add a new update about ${person.name}…`}
                        className="min-h-10 flex-1 border border-[#cfc5b7] bg-[#fffdf8] px-3 text-sm outline-none focus:border-[#a34f3d]"
                      />
                      <button
                        type="submit"
                        disabled={busy || !(noteDrafts[person.id] || "").trim()}
                        className="min-h-10 shrink-0 rounded-[10px] bg-[#9e4837] px-4 text-xs font-semibold text-white hover:bg-[#833a2c] disabled:opacity-45"
                      >
                        {locale === "zh" ? "添加近况" : "Add update"}
                      </button>
                    </form>

                    <div className="flex justify-end pt-1">
                      <button
                        type="button"
                        onClick={() => setDeleting(person)}
                        className="inline-flex min-h-9 items-center gap-1.5 text-xs font-medium text-[#9e4837] hover:underline"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        {locale === "zh" ? "移除这个人" : "Remove person"}
                      </button>
                    </div>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}

      {deleting && (
        <ConfirmDialog
          title={locale === "zh" ? `移除 ${deleting.name} 的记录吗？` : `Remove ${deleting.name}?`}
          description={locale === "zh"
            ? "移除后，Amara 不会再把这些记录带进之后的对话，且无法恢复。"
            : "Their saved notes will be removed from Amara’s memory and future conversations."}
          confirmLabel={locale === "zh" ? "确认移除" : "Remove"}
          busy={busy}
          onCancel={() => setDeleting(null)}
          onConfirm={() => void handleDeletePerson()}
        />
      )}
    </>
  );
}
