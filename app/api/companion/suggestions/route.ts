import { mentionsMamo } from "@/lib/mamo-policy";
import { NextResponse } from "next/server";
import { getAuthUser, getMembershipStatus } from "@/lib/auth";
import { scanWaffoContent } from "@/lib/content-safety";
import {
  CompanionSuggestionsNotFoundError,
  createSupabaseSuggestionsStore,
  genericCompanionSuggestions,
  getCompanionSuggestions,
  rewriteSuggestionsWithModel,
  type SuggestionLocale,
} from "@/lib/companion-suggestions";
import { normalizeConversationLocale } from "@/lib/conversation-context";
import { withGenerationGuard } from "@/lib/generation-guard";
import { createServerAdminClient } from "@/lib/supabase";
import { createRouteHandlerClient } from "@/lib/supabase-server";
import { resolveEffectiveTimeZone } from "@/lib/timezone";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

const NO_STORE = { "Cache-Control": "private, no-store" };

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

export async function GET(req: Request) {
  const url = new URL(req.url);
  const locale = normalizeConversationLocale(url.searchParams.get("locale")) as SuggestionLocale;
  const requestedTimezone = url.searchParams.get("timezone");
  const companionId = url.searchParams.get("companion_id")?.trim() || "";

  let user;
  try {
    user = await getAuthUser();
  } catch {
    return json({ error: "Authentication unavailable" }, 401);
  }
  if (!user) return json({ error: "请先登录" }, 401);
  if (!companionId) return json({ error: "缺少 companion_id" }, 400);

  try {
    const supabase = await createRouteHandlerClient();
    const admin = createServerAdminClient();
    const tzRes = await supabase
      .from("user_settings")
      .select("timezone")
      .eq("user_id", user.id)
      .maybeSingle();
    const timezone = resolveEffectiveTimeZone(tzRes.data?.timezone, requestedTimezone);
    const store = createSupabaseSuggestionsStore(supabase, admin);
    const result = await getCompanionSuggestions({
      userId: user.id,
      companionId,
      locale,
      timezone,
    }, {
      store,
      async getMembershipTier(userId) {
        // getMembershipStatus resolves paid/manual expiry on every source snapshot.
        return (await getMembershipStatus(userId, supabase)).tier;
      },
      async guard<T>(run: () => Promise<T>): Promise<T | null> {
        let value: T | undefined;
        let ran = false;
        const guarded = await withGenerationGuard(user.id, async () => {
          value = await run();
          ran = true;
          return new Response(null, { status: 204 });
        }, admin);
        return guarded.ok && ran ? value as T : null;
      },
      rewrite(candidates, requestedLocale) {
        return rewriteSuggestionsWithModel(candidates, requestedLocale, { signal: req.signal });
      },
      async scanOutput(text, requestedLocale) {
        // Unavailable/blocked safety never returns or caches unreviewed model copy.
        return Boolean(await scanWaffoContent(text, requestedLocale, "output"));
      },
    });
    return json({ suggestions: result.suggestions.filter(item => !mentionsMamo(item.text)) });
  } catch (error) {
    if (error instanceof CompanionSuggestionsNotFoundError) {
      return json({ error: "陪伴角色不存在" }, 404);
    }
    // Authenticated storage/policy failures still receive locale-correct, non-personalized openers.
    return json({ suggestions: genericCompanionSuggestions(locale) });
  }
}
