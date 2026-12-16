import test from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";
import { ensureWebChatSession, webChatSessionId } from "../lib/chat-session";
import { HISTORY_TURNS, loadSessionHistory } from "../lib/companion-context";

const scope = {
  userId: "user-A", companionId: "companion-A", sessionId: "new-session",
  turnId: "current", lease: "lease", ephemeral: false,
};
const before = "2026-12-16T01:00:00.123456+00:00";

function db(fetcher: (url: URL, init: RequestInit) => Response) {
  return createClient("https://offline.invalid", "offline", {
    global: { fetch: async (resource, init) => fetcher(new URL(String(resource)), init ?? {}) },
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

test("Web chat has a stable new session per account and profile, with no overwrite on reopen", async () => {
  const id = webChatSessionId("U", "C");
  assert.notEqual(id, webChatSessionId("U2", "C"));
  assert.notEqual(id, webChatSessionId("U", "C2"));
  assert.equal(id, webChatSessionId("u", "c"));
  const admin = db((url, init) => {
    assert.equal(url.pathname, "/rest/v1/chat_sessions");
    assert.equal(init.method, "POST");
    assert.match(new Headers(init.headers).get("prefer") || "", /resolution=ignore-duplicates/);
    assert.deepEqual(JSON.parse(String(init.body)), { id, user_id: "U", companion_id: "C", title: "新对话" });
    return new Response(null, { status: 201 });
  });
  assert.equal(await ensureWebChatSession(admin, "U", "C"), id);
});

test("Only previous completed pairs in the same session and privacy mode can reach the model", async () => {
  for (const ephemeral of [false, true]) {
    const calls: string[] = [];
    const pair = (n: number) => ({
      question: { session_id: scope.sessionId, role: "user", content: "question " + n },
      answer: { session_id: scope.sessionId, role: "assistant", content: "answer " + n },
    });
    const admin = db((url, init) => {
      calls.push(String(init.method));
      assert.equal(url.pathname, "/rest/v1/chat_turns");
      const params = url.searchParams;
      assert.equal(params.get("user_id"), "eq.user-A");
      assert.equal(params.get("companion_id"), "eq.companion-A");
      assert.equal(params.get("session_id"), "eq.new-session");
      assert.equal(params.get("is_ephemeral"), "eq." + ephemeral);
      if (init.method === "PATCH") {
        assert.equal(params.get("id"), "eq.current");
        assert.equal(params.get("request_lease"), "eq.lease");
        assert.equal(params.get("assistant_message_id"), "is.null");
        assert.deepEqual(JSON.parse(String(init.body)), { allow_memory: false });
        return Response.json({ created_at: before });
      }
      assert.equal(params.get("assistant_message_id"), "not.is.null");
      assert.equal(params.get("excluded"), "eq.false");
      assert.equal(params.get("created_at"), "lt." + before);
      assert.equal(params.get("order"), "created_at.desc,id.desc");
      assert.equal(params.get("limit"), String(HISTORY_TURNS));
      return Response.json([
        pair(2), { ...pair(3), answer: null },
        { ...pair(4), question: { ...pair(4).question, session_id: "legacy" } },
        { ...pair(5), answer: { ...pair(5).answer, role: "system" } }, pair(1),
      ]);
    });
    const result = await loadSessionHistory(admin, { ...scope, ephemeral });
    assert.deepEqual(calls, ["PATCH", "GET"]);
    assert.deepEqual(result.map(item => item.content), ["question 1", "answer 1", "question 2", "answer 2"]);
  }
});

test("Lost lease or unavailable history cannot fall back to old messages or start extraction", async () => {
  for (const method of ["PATCH", "GET"]) {
    const calls: string[] = [];
    const admin = db((url, init) => {
      calls.push(String(init.method));
      return init.method === method
        ? Response.json({ message: "offline" }, { status: 403 })
        : Response.json({ created_at: before });
    });
    await assert.rejects(loadSessionHistory(admin, scope), /isolate|History unavailable/);
    assert.deepEqual(calls, method === "PATCH" ? ["PATCH"] : ["PATCH", "GET"]);
  }
});
