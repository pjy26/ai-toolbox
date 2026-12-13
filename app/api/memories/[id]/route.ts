import { NextResponse } from "next/server";
import { getAuthUser } from "@/lib/auth";
import { createServerAdminClient } from "@/lib/supabase";
import { createRouteHandlerClient } from "@/lib/supabase-server";
import {
  parseProfileMemoryId,
  PROFILE_MEMORY_PREFIX,
} from "@/lib/memory-records";
import { embedText } from "@/lib/embedding";
import { invalidateCompanionSuggestionCache } from "@/lib/suggestion-cache-invalidation";
import {
  buildRetractionHashes,
  extractDistinctiveEntityTokens,
  findSiblingDerivativeMemories,
  hashRetractionToken,
} from "@/lib/memory-retraction";
import { eraseInteractionEventsForRetraction } from "@/lib/interaction-extraction";
import { normalizeMemoryText } from "@/lib/memory-reliability";

export const dynamic = "force-dynamic";
type RouteContext = { params: Promise<{ id: string }> };

export async function GET(_req: Request, { params }: RouteContext) {
  const user = await getAuthUser();
  if (!user)
    return NextResponse.json({ error: "Sign in required" }, { status: 401 });
  const { id } = await params;
  const db = await createRouteHandlerClient();
  const { data: memory, error } = await db
    .from("memory_summaries")
    .select(
      "source_message_id,source_session_id,companion_id,provenance,revision",
    )
    .eq("id", id)
    .maybeSingle();
  if (error || !memory)
    return NextResponse.json(
      { error: "Memory unavailable" },
      { status: error ? 503 : 404 },
    );
  let source = null;
  if (memory.source_message_id && memory.source_session_id) {
    const { data, error } = await db
      .from("chat_messages")
      .select("id,content,created_at,chat_sessions!inner(companion_id,user_id)")
      .eq("id", memory.source_message_id)
      .eq("session_id", memory.source_session_id)
      .eq("role", "user")
      .eq("chat_sessions.companion_id", memory.companion_id)
      .eq("chat_sessions.user_id", user.id)
      .maybeSingle();
    if (error)
      return NextResponse.json(
        { error: "Source unavailable" },
        { status: 503 },
      );
    if (data)
      source = { messageId: data.id, text: data.content, at: data.created_at };
  }
  const versions = await createServerAdminClient()
    .from("memory_versions")
    .select("revision,summary,created_at,companions!inner(user_id)")
    .eq("companions.user_id", user.id)
    .eq("companion_id", memory.companion_id)
    .eq("memory_id", id)
    .eq("status", "superseded")
    .order("revision", { ascending: false })
    .limit(10);
  if (versions.error)
    return NextResponse.json({ error: "History unavailable" }, { status: 503 });
  const history = (versions.data || []).map(({ revision, summary }) => ({
    revision,
    summary,
  }));
  return NextResponse.json(
    {
      source,
      history,
      provenance: memory.provenance,
      revision: memory.revision,
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}

async function change(req: Request, { params }: RouteContext, forget: boolean) {
  const user = await getAuthUser();
  if (!user)
    return NextResponse.json({ error: "Sign in required" }, { status: 401 });
  const { id } = await params;
  const body = await req.json().catch(() => null);
  if (
    !forget &&
    (typeof body?.text !== "string" ||
      !body.text.trim() ||
      body.text.trim().length > 1000)
  ) {
    return NextResponse.json({ error: "Invalid correction" }, { status: 400 });
  }
  const db = createServerAdminClient();
  const text = forget ? null : body.text.trim();
  const profile = parseProfileMemoryId(id);
  if (id.startsWith(PROFILE_MEMORY_PREFIX) && !profile)
    return NextResponse.json({ error: "Invalid memory ID" }, { status: 400 });
  if (
    !forget &&
    (profile
      ? !Number.isFinite(Date.parse(body.updated_at))
      : !Number.isInteger(body.revision))
  ) {
    return NextResponse.json({ error: "Missing version" }, { status: 400 });
  }
  // Resolve ownership & snapshot summary/key BEFORE forget removes the source row.
  let suggestionCompanionId: string | undefined = profile?.companionId;
  let forgottenSummary = "";
  let forgottenKey: string | null = null;
  if (!profile) {
    const { data: targetRow } = await db
      .from("memory_summaries")
      .select("companion_id, summary, memory_key, companions!inner(user_id)")
      .eq("id", id)
      .eq("companions.user_id", user.id)
      .maybeSingle();
    suggestionCompanionId = targetRow?.companion_id as string | undefined;
    if (forget && typeof targetRow?.summary === "string") {
      forgottenSummary = targetRow.summary.trim();
      forgottenKey = typeof targetRow.memory_key === "string" ? targetRow.memory_key : null;
    }
  } else if (forget && typeof body?.expectedValue === "string") {
    forgottenSummary = body.expectedValue.trim();
  }
  const result = profile
    ? await db.rpc("edit_profile_fact", {
        p_user: user.id,
        p_companion: profile.companionId,
        p_path: profile.path.map(String),
        p_at: body?.updated_at || null,
        p_text: text,
        p_expected: body?.expectedValue ?? null,
      })
    : await db.rpc("edit_trusted_memory", {
        p_user: user.id,
        p_memory: id,
        p_revision: body?.revision ?? null,
        p_text: text,
      });
  if (result.error)
    return NextResponse.json(
      { error: "Memory storage unavailable" },
      { status: 503 },
    );
  if (result.data !== "ok")
    return NextResponse.json(
      { error: result.data },
      {
        status:
          result.data === "missing"
            ? 404
            : result.data === "conflict"
              ? 409
              : 400,
      },
    );

  // Backfill embedding for user-corrected memories so they remain searchable via semantic recall.
  if (!forget && text) {
    try {
      const vec = await embedText(text, 2000);
      if (vec?.length === 1024) {
        const serialized = JSON.stringify(vec);
        if (!profile) {
          await db
            .from("memory_summaries")
            .update({ embedding: serialized })
            .eq("id", id);
        } else {
          const { data: migrated } = await db
            .from("memory_summaries")
            .select("id")
            .eq("companion_id", profile.companionId)
            .eq("provenance", "user_edit")
            .eq("summary", text)
            .is("embedding", null)
            .order("created_at", { ascending: false })
            .limit(1)
            .maybeSingle();
          if (migrated?.id) {
            await db
              .from("memory_summaries")
              .update({ embedding: serialized })
              .eq("id", migrated.id);
          }
        }
      }
    } catch {
      // Silent fallback per CLAUDE.md rule 4: embedding failures never block edits.
    }
  }

  // Entity-linked forget cleanup (P1-03): record privacy-preserving hashed retraction
  // tombstones, remove sibling derivative cards sharing the forgotten entity, exclude
  // pre-deletion turns mentioning the distinctive entity, and clear rolling compaction summary.
  if (forget && suggestionCompanionId && forgottenSummary) {
    try {
      const entityHashes = buildRetractionHashes(forgottenSummary);
      const keyHash = forgottenKey ? hashRetractionToken(forgottenKey) : null;
      if (entityHashes.length > 0) {
        await db
          .from("memory_retractions")
          .insert({
            companion_id: suggestionCompanionId,
            memory_key_hash: keyHash,
            entity_hashes: entityHashes,
          })
          .then(() => undefined, () => undefined);
      }

      const { data: siblingRows } = await db
        .from("memory_summaries")
        .select("id, summary, revision")
        .eq("companion_id", suggestionCompanionId)
        .limit(120);
      if (Array.isArray(siblingRows) && siblingRows.length > 0) {
        const siblings = findSiblingDerivativeMemories(
          forgottenSummary,
          siblingRows as Array<{ id: string; summary: string; revision: number }>,
          id,
        );
        for (const sibling of siblings) {
          await db.rpc("edit_trusted_memory", {
            p_user: user.id,
            p_memory: sibling.id,
            p_revision: null,
            p_text: null,
          });
        }
      }

      // Exclude recent pre-deletion turns mentioning distinctive entity tokens (length >= 3)
      // so manually-created cards (source_message_id IS NULL) cannot leak back via turn_history
      // or delayed background extraction.
      const distinctiveTokens = extractDistinctiveEntityTokens(forgottenSummary).filter((t) => t.length >= 3);
      if (distinctiveTokens.length > 0) {
        const { data: recentTurns } = await db
          .from("chat_turns")
          .select("id, user_message_id")
          .eq("companion_id", suggestionCompanionId)
          .eq("excluded", false)
          .order("created_at", { ascending: false })
          .limit(60);
        const messageIds = (recentTurns || [])
          .map((t: any) => t.user_message_id)
          .filter((mid: unknown): mid is string => typeof mid === "string");
        if (messageIds.length > 0) {
          const { data: userMsgs } = await db
            .from("chat_messages")
            .select("id, content")
            .in("id", messageIds);
          const matchedTurnIds = new Set<string>();
          for (const msg of (userMsgs || []) as Array<{ id: string; content: string }>) {
            const norm = normalizeMemoryText(msg.content || "");
            if (distinctiveTokens.some((tok) => norm.includes(tok))) {
              const turn = (recentTurns || []).find((t: any) => t.user_message_id === msg.id);
              if (turn?.id) matchedTurnIds.add(turn.id);
            }
          }
          if (matchedTurnIds.size > 0) {
            await db
              .from("chat_turns")
              .update({ excluded: true })
              .in("id", Array.from(matchedTurnIds));
          }
        }
      }

      await db
        .from("chat_session_summaries")
        .delete()
        .eq("companion_id", suggestionCompanionId)
        .then(() => undefined, () => undefined);

      // Synchronously write contentless `erase` tombstones in interaction_events so delayed
      // async extraction tasks or stale records can never resurrect forgotten phrases/topics.
      await eraseInteractionEventsForRetraction(db, {
        userId: user.id,
        companionId: suggestionCompanionId,
        forgottenSummary,
      });
    } catch {
      // Non-fatal: primary deletion already succeeded atomically.
    }
  }

  if (suggestionCompanionId) {
    await invalidateCompanionSuggestionCache(db, user.id, suggestionCompanionId);
  }
  return NextResponse.json({ ok: true });
}
export const PATCH = (req: Request, ctx: RouteContext) =>
  change(req, ctx, false);
export const DELETE = (req: Request, ctx: RouteContext) =>
  change(req, ctx, true);
