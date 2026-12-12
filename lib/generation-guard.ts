import { createServerAdminClient } from "@/lib/supabase";

type GuardClient = { rpc: (name: string, args: Record<string, unknown>) => PromiseLike<{ data: any; error: any }> };

function limit(name: string, fallback: number) {
  const value = Number(process.env[name]);
  return Number.isInteger(value) && value > 0 ? value : fallback;
}

export type GenerationGuardScope = "interactive" | "background";

export const INTERACTIVE_GUARD_LEASE_SECONDS = 35;
export const BACKGROUND_GUARD_LEASE_SECONDS = 65;

function isMissingScopedGuardRpc(result: { data?: any; error?: any } | null | undefined): boolean {
  if (!result) return true;
  if (!result.error && result.data == null) return true;
  const code = result.error?.code;
  const message = String(result.error?.message || "");
  return (
    code === "42883" ||
    code === "PGRST202" ||
    /does not exist|schema cache/i.test(message)
  );
}

/** Durable fairness controls, not a lifetime free-message quota. */
export async function withGenerationGuard(
  userId: string,
  run: () => Promise<Response>,
  client: GuardClient = createServerAdminClient(),
  scope: GenerationGuardScope = "interactive",
): Promise<Response> {
  const token = crypto.randomUUID();
  // Separate interactive and background quota buckets so background traffic
  // (memory extraction, compaction, Knapp judge, persona calibration) can never
  // cause interactive chat to receive 429 — neither per-user nor globally.
  const userLimit =
    scope === "background"
      ? limit("GENERATION_BACKGROUND_USER_PER_MINUTE", 24)
      : limit("GENERATION_USER_PER_MINUTE", 36);
  const globalLimit =
    scope === "background"
      ? limit("GENERATION_BACKGROUND_GLOBAL_PER_MINUTE", 240)
      : limit("GENERATION_GLOBAL_PER_MINUTE", 240);
  const concurrency = scope === "background" ? 3 : 5;
  const leaseSeconds =
    scope === "background"
      ? BACKGROUND_GUARD_LEASE_SECONDS
      : INTERACTIVE_GUARD_LEASE_SECONDS;

  let usedScopedRpc = true;
  let result: { data: any; error: any };
  try {
    result = await client.rpc("acquire_scoped_generation_slot", {
      p_user_id: userId,
      p_token: token,
      p_scope: scope,
      p_user_limit: userLimit,
      p_global_limit: globalLimit,
      p_concurrency: concurrency,
      p_lease_seconds: leaseSeconds,
    });
    if (isMissingScopedGuardRpc(result)) {
      usedScopedRpc = false;
      result = await client.rpc("acquire_generation_slot", {
        p_user_id: userId,
        p_token: token,
        p_user_limit: userLimit,
        p_global_limit: globalLimit,
        p_concurrency: concurrency,
      });
    }
  } catch {
    result = { error: true, data: null };
  }
  if (result.error || typeof result.data?.allowed !== "boolean") {
    console.error("[generation-guard] shared protection unavailable");
    return Response.json(
      { error: "Service temporarily unavailable. Please try again shortly.", code: "PROTECTION_UNAVAILABLE" },
      { status: 503 },
    );
  }
  if (!result.data.allowed) {
    return Response.json(
      { error: "Please wait a moment before trying again.", code: "RATE_LIMITED" },
      { status: 429, headers: { "Retry-After": "60", "Cache-Control": "no-store" } },
    );
  }
  let released = false;
  const release = async () => {
    if (released) return;
    released = true;
    try {
      const { error } = usedScopedRpc
        ? await client.rpc("release_scoped_generation_slot", {
            p_user_id: userId,
            p_token: token,
            p_scope: scope,
          })
        : await client.rpc("release_generation_slot", { p_user_id: userId, p_token: token });
      if (error) console.warn("[generation-guard] release failed; lease will expire");
    } catch {
      console.warn("[generation-guard] release failed; lease will expire");
    }
  };
  try {
    const response = await run();
    if (!response.body || !response.headers.get("content-type")?.includes("text/event-stream")) {
      await release();
      return response;
    }
    const reader = response.body.getReader();
    return new Response(new ReadableStream({
      async pull(controller) {
        try {
          const { done, value } = await reader.read();
          if (done) { await release(); controller.close(); }
          else controller.enqueue(value);
        } catch (error) { await release(); controller.error(error); }
      },
      async cancel(reason) {
        try { await reader.cancel(reason); } finally { await release(); }
      },
    }), { status: response.status, statusText: response.statusText, headers: response.headers });
  } catch (error) {
    await release();
    throw error;
  }
}
