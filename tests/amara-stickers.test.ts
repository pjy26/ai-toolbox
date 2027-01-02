import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { createClient } from "@supabase/supabase-js";
import type OpenAI from "openai";
import {
  AMARA_STICKERS,
  canHaveReplySticker,
  getAmaraSticker,
  getAmaraStickerByFile,
  isStickersEnabled,
  parseReplySticker,
  stickerClientCatalog,
  stickerPromptLines,
} from "../lib/amara-stickers";
import { prepareVoiceTurn } from "../lib/amara-lab";
import { CHAT_EMOJI, MAMO_STICKERS, composeUserMessage, readUserMessage } from "../lib/chat-expressions";
import { readChatReply, readSavedReply } from "../lib/chat-reply";
import { recoverPersistedReply } from "../lib/chat-recovery";
import { createCompanionStream } from "../lib/companion-stream";
import { clearQQStickerMediaCache, resolveQQStickerPublicUrl, sendQQReply, type QQIncomingMessage } from "../lib/qq-bot";
import { persistChatReply, persistVoiceReply, readReplyMeta } from "../lib/reply-cue-store";
import { previewServer } from "../scripts/try-amara";

const now = new Date("2026-12-30T04:00:00Z");
const emptyMemory = { entries: [], invited: [], focus: [] };

test("Sticker manifest contains only the 6 Mamo stickers and every PNG asset exists on disk", () => {
  assert.deepEqual(
    AMARA_STICKERS.map((s) => s.id),
    ["mamo_hello", "mamo_pat", "mamo_heart", "mamo_cheer", "mamo_letter", "mamo_nap"],
  );
  for (const removed of ["smirk", "laugh", "soft_heart", "listen", "hug", "think", "deadpan", "hmm", "cheer", "goodnight"]) {
    assert.equal(getAmaraSticker(removed), undefined, `${removed} should be removed`);
  }
  const seenIds = new Set<string>();
  const seenFiles = new Set<string>();
  const pngMagic = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

  for (const sticker of AMARA_STICKERS) {
    assert.ok(!seenIds.has(sticker.id), `duplicate sticker id: ${sticker.id}`);
    assert.ok(!seenFiles.has(sticker.file), `duplicate sticker file: ${sticker.file}`);
    seenIds.add(sticker.id);
    seenFiles.add(sticker.file);
    assert.ok(sticker.label.zh.trim() && sticker.label.en.trim());
    assert.ok(sticker.hint.zh.trim() && sticker.hint.en.trim());
    assert.ok(sticker.fallbackEmoji.trim());
    assert.equal(getAmaraSticker(sticker.id)?.id, sticker.id);
    assert.equal(getAmaraStickerByFile(sticker.file)?.id, sticker.id);

    const bytes = readFileSync(join(process.cwd(), "public", "stickers", sticker.file));
    assert.ok(bytes.length > 1024, `${sticker.file} should be a real image`);
    assert.ok(bytes.subarray(0, 8).equals(pngMagic), `${sticker.file} should have PNG magic header`);
  }

  const catalog = stickerClientCatalog();
  assert.equal(Object.keys(catalog).length, AMARA_STICKERS.length);
  assert.equal(catalog.mamo_hello.url, "/stickers/mamo_hello.png");
});

test("Emoji are whole graphemes and Mamo can be sent alone or with a caption in either locale", () => {
  const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
  assert.equal(new Set(CHAT_EMOJI).size, CHAT_EMOJI.length);
  assert.ok(CHAT_EMOJI.length >= 64);
  for (const emoji of CHAT_EMOJI) assert.equal(Array.from(segmenter.segment(emoji)).length, 1);
  assert.deepEqual(MAMO_STICKERS.map(s => s.id), ["mamo_hello", "mamo_pat", "mamo_heart", "mamo_cheer", "mamo_letter", "mamo_nap"]);
  for (const item of MAMO_STICKERS) {
    for (const locale of ["zh", "en"] as const) {
      for (const text of ["", "  早安 👋\n\n❤️‍🔥  "]) {
        const message = composeUserMessage(text, item, locale);
        assert.ok(!message.includes("[sticker:"));
        assert.deepEqual(readUserMessage(message), { text, sticker: item });
      }
    }
  }
  for (const text of ["🐘", "🐘 Mamo · 其他", "🐘 Mamo · 晚安\n说明", "[sticker:mamo_nap]", "😂🙈"]) {
    assert.equal(composeUserMessage(text, undefined, "zh"), text);
    assert.deepEqual(readUserMessage(text), { text });
  }
});

test("Voice offers emoji and Mamo stickers in both languages and skips sensitive turns", () => {
  for (const locale of ["zh", "en"] as const) {
    const user = locale === "zh" ? "发个 Mamo 的晚安表情" : "Send me a goodnight Mamo sticker";
    const voice = prepareVoiceTurn({ user, locale, memory: emptyMemory, history: [], now });
    const prompt = voice.messages[0].content;
    assert.match(prompt, /🌙/);
    assert.equal(prompt.includes("smirk"), false);
    for (const item of MAMO_STICKERS) {
      assert.ok(prompt.includes(item.id));
      assert.deepEqual(voice.parseSticker("[sticker:" + item.id + "]"), { text: item.fallbackEmoji, sticker: item.id });
    }
    assert.deepEqual(voice.parseSticker("🌙\n[sticker:mamo_nap]"), { text: "🌙", sticker: "mamo_nap" });
  }
  for (const user of ["我还没说完", "我今天特别难过", "别发 Mamo", "no Mamo please", "只回文字", "翻译这句话", "我不能保证安全"]) {
    const voice = prepareVoiceTurn({ user, locale: "zh", memory: emptyMemory, history: [], now });
    assert.ok(!voice.messages[0].content.includes("mamo_nap"), user);
    assert.deepEqual(voice.parseSticker("嗯。[sticker:mamo_nap]"), { text: "嗯。" });
  }
});

test("parseReplySticker strips tags cleanly, validates manifest IDs, preserves verbatim non-tagged text, and enforces guardrails", () => {
  const untouched = "  保留空白\n\n还有换行。  ";
  assert.deepEqual(parseReplySticker(untouched), { text: untouched });

  assert.deepEqual(
    parseReplySticker("被你看穿了 😌\n[sticker:mamo_hello]"),
    { text: "被你看穿了 😌", sticker: "mamo_hello" },
  );

  assert.deepEqual(
    parseReplySticker("第一段。\n\n第二段。\n【sticker：MAMO_CHEER】\n[sticker:mamo_heart]"),
    { text: "第一段。\n\n第二段。", sticker: "mamo_cheer" },
  );

  // Unknown or removed sticker tags are stripped cleanly without leaking raw markup.
  assert.deepEqual(
    parseReplySticker("先收着这个点子。[sticker:not_a_real_sticker]"),
    { text: "先收着这个点子。" },
  );
  assert.deepEqual(
    parseReplySticker("先收着这个点子。[sticker:smirk]"),
    { text: "先收着这个点子。" },
  );

  // Inline tag does not leave broken spacing before punctuation or leading spaces at line start.
  assert.deepEqual(
    parseReplySticker("被逗乐了 [sticker:mamo_cheer] ，今天算你赢。"),
    { text: "被逗乐了，今天算你赢。", sticker: "mamo_cheer" },
  );
  assert.deepEqual(
    parseReplySticker("[sticker:mamo_hello] 被你看穿了。"),
    { text: "被你看穿了。", sticker: "mamo_hello" },
  );

  // Sticker-only reply falls back to fallbackEmoji so persisted message text is never empty.
  assert.deepEqual(
    parseReplySticker("  [sticker:mamo_nap]  "),
    { text: "🐘💤", sticker: "mamo_nap" },
  );

  // Disallowed turn still strips the tag cleanly and drops the sticker.
  assert.deepEqual(
    parseReplySticker("翻译结果如下。[sticker:mamo_hello]", { allowSticker: false }),
    { text: "翻译结果如下。" },
  );

  // Guardrails: safety, utility task, user opt-out, and env kill-switch.
  assert.equal(isStickersEnabled({ AMARA_STICKER_ENABLED: "0" }), false);
  assert.equal(isStickersEnabled({}), true);
  assert.deepEqual(stickerPromptLines("zh", { AMARA_STICKER_ENABLED: "0" }), []);
  assert.equal(stickerPromptLines("zh").length, 2);
  assert.equal(stickerPromptLines("en").length, 2);

  for (const user of [
    "我不能保证安全",
    "请翻译“Hello”",
    "帮我写一段台词",
    "怎么开口问她比较好",
    "不要发表情包",
    "只回文字",
    "reply with text only please",
  ]) {
    const prepared = prepareVoiceTurn({ user, history: [], locale: "zh", memory: emptyMemory, now });
    assert.equal(canHaveReplySticker(prepared.turn, "zh"), false, user);
    assert.equal(prepared.messages[0].content.includes("[sticker:"), false, `${user} should not inject sticker prompt`);
    assert.equal(prepared.messages[0].content.includes("【可用表情包】"), false, `${user} should not inject sticker catalog`);
    assert.deepEqual(prepared.parseSticker("好的。[sticker:mamo_hello]"), { text: "好的。" });
  }

  // Ordinary sentences containing 只说/只回/只发 must not falsely suppress stickers.
  for (const casual of ["我跟她只说了两句话", "他只回了一个嗯", "今天只发了一张照片"]) {
    const prepared = prepareVoiceTurn({ user: casual, history: [], locale: "zh", memory: emptyMemory, now });
    assert.equal(canHaveReplySticker(prepared.turn, "zh"), true, casual);
  }

  const safetyTurn = prepareVoiceTurn({ user: "我不能保证安全", history: [], locale: "zh", memory: emptyMemory, now });
  assert.equal(safetyTurn.messages[0].content.includes("[sticker:"), false);

  const normalTurn = prepareVoiceTurn({ user: "承认吧你刚才故意逗我", history: [], locale: "zh", memory: emptyMemory, now });
  assert.equal(canHaveReplySticker(normalTurn.turn, "zh"), true);
  assert.ok(normalTurn.messages[0].content.includes("[sticker:mamo_hello]"));
  assert.deepEqual(normalTurn.parseSticker("被你看穿了。\n[sticker:mamo_hello]"), {
    text: "被你看穿了。",
    sticker: "mamo_hello",
  });
});

test("Stream, replay, recovery, and DB storage carry stickers cleanly and degrade on rolling upgrades", async () => {
  const reply = "被你看穿了 😌";
  const cue = "（挑了个没那么客气的说法）";
  const sticker = "mamo_hello";

  const makeStream = (blocked = false) =>
    new Response(
      createCompanionStream({
        requestId: "sticker-test",
        locale: "zh",
        generate: async () => ({ text: reply, sticker }),
        review: async (text) => {
          assert.equal(text, reply);
          return { status: blocked ? "blocked" : "allowed", verdict: null } as any;
        },
        onPersist: async (text, savedCue, savedSticker) => {
          assert.equal(blocked, false);
          assert.equal(text, reply);
          assert.equal(savedSticker, sticker);
          return { cue: savedCue ?? cue, sticker: savedSticker };
        },
      }),
    );

  const rawSse = await makeStream().text();
  assert.equal(rawSse.split('"sticker":"mamo_hello"').length, 2, "sticker should be emitted only on the first SSE chunk");
  assert.equal((await makeStream(true).text()).includes("mamo_hello"), false, "blocked output must not emit sticker");
  assert.equal(await readSavedReply(makeStream(), "err"), reply);
  assert.deepEqual(await readChatReply(makeStream(), "err"), { reply, cue, sticker });

  const recovered = await recoverPersistedReply({
    fetchImpl: async () => makeStream(),
    requestPayload: "{}",
    networkError: "err",
    isCancelled: () => false,
    sleep: async () => {},
  });
  assert.equal(recovered?.reply, reply);
  assert.equal(recovered?.cue, cue);
  assert.equal(recovered?.sticker, sticker);

  // Rolling-upgrade fallbacks for persistChatReply, persistVoiceReply, and readReplyMeta.
  const rpcCalls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const makeAdmin = (missingRpcs: Set<string>, missingStickerCol = false) =>
    createClient("https://offline.invalid", "offline", {
      global: {
        fetch: async (url, init) => {
          const parsedUrl = new URL(String(url));
          if (parsedUrl.pathname.includes("/rpc/")) {
            const name = parsedUrl.pathname.split("/").at(-1)!;
            const args = JSON.parse(String(init?.body));
            rpcCalls.push({ name, args });
            if (missingRpcs.has(name)) return Response.json({ code: "PGRST202" }, { status: 404 });
            return new Response(null, { status: 204 });
          }
          const select = parsedUrl.searchParams.get("select") || "";
          if (missingStickerCol && select.includes("reply_sticker")) {
            return Response.json({ code: "42703" }, { status: 400 });
          }
          return Response.json([
            {
              assistant_message_id: "m1",
              reply_cue: cue,
              ...(missingStickerCol ? {} : { reply_sticker: sticker }),
            },
          ]);
        },
      },
      auth: { persistSession: false, autoRefreshToken: false },
    });

  await persistChatReply(makeAdmin(new Set()), "t1", "l1", reply, cue, sticker);
  assert.equal(rpcCalls.at(-1)?.name, "finish_companion_turn_with_meta");
  assert.equal(rpcCalls.at(-1)?.args.p_sticker, sticker);

  rpcCalls.length = 0;
  await persistChatReply(makeAdmin(new Set(["finish_companion_turn_with_meta"])), "t1", "l1", reply, cue, sticker);
  assert.deepEqual(
    rpcCalls.map((c) => c.name),
    ["finish_companion_turn_with_meta", "finish_companion_turn_with_cue"],
  );

  rpcCalls.length = 0;
  await persistVoiceReply(makeAdmin(new Set()), "t2", "l2", reply, { mode: "normal" }, cue, sticker);
  assert.equal(rpcCalls.at(-1)?.name, "finish_voice_turn_with_sticker");
  assert.equal(rpcCalls.at(-1)?.args.p_sticker, sticker);

  rpcCalls.length = 0;
  await persistVoiceReply(
    makeAdmin(new Set(["finish_voice_turn_with_sticker"])),
    "t2",
    "l2",
    reply,
    { mode: "normal" },
    cue,
    sticker,
  );
  assert.deepEqual(
    rpcCalls.map((c) => c.name),
    ["finish_voice_turn_with_sticker", "finish_voice_turn"],
  );

  const meta = await readReplyMeta(makeAdmin(new Set()), "u1", "c1", ["m1"]);
  assert.deepEqual(meta.get("m1"), { cue, sticker });

  const legacyMeta = await readReplyMeta(makeAdmin(new Set(), true), "u1", "c1", ["m1"]);
  assert.deepEqual(legacyMeta.get("m1"), { cue });
});

test("QQ bot sends rich-media sticker after text, caches file_info, falls back to base64, and degrades gracefully", async () => {
  clearQQStickerMediaCache();
  const hello = getAmaraSticker("mamo_hello")!;
  assert.equal(resolveQQStickerPublicUrl(hello, "https://amavey.com/"), "https://amavey.com/stickers/mamo_hello.png");
  assert.equal(resolveQQStickerPublicUrl(hello, "http://localhost:3000"), null);

  const msg: QQIncomingMessage = {
    eventId: "ev-1",
    messageId: "msg-1",
    authorOpenId: "user-open-1",
    targetOpenId: "user-open-1",
    kind: "c2c",
    content: "承认吧",
  };

  const requests: Array<{ path: string; body: any }> = [];
  const fakeFetch: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const body = JSON.parse(String(init?.body));
    requests.push({ path: url.pathname, body });
    if (url.pathname.endsWith("/files")) {
      return Response.json({ file_info: "FI_MAMO_HELLO_1", ttl: 300 });
    }
    return Response.json({ id: "sent-ok" });
  };

  const first = await sendQQReply(msg, "被你看穿了 😌", "mamo_hello", {
    fetchImpl: fakeFetch,
    token: "test-token",
    siteUrl: "https://amavey.com",
  });
  assert.deepEqual(first, { textChunks: 1, stickerSent: true });
  assert.equal(requests.length, 3);
  assert.equal(requests[0].path, "/v2/users/user-open-1/messages");
  assert.equal(requests[0].body.msg_type, 0);
  assert.equal(requests[0].body.msg_seq, 1);
  assert.equal(requests[1].path, "/v2/users/user-open-1/files");
  assert.equal(requests[1].body.file_type, 1);
  assert.equal(requests[1].body.srv_send_msg, false);
  assert.equal(requests[1].body.url, "https://amavey.com/stickers/mamo_hello.png");
  assert.equal(requests[2].path, "/v2/users/user-open-1/messages");
  assert.equal(requests[2].body.msg_type, 7);
  assert.equal(requests[2].body.media.file_info, "FI_MAMO_HELLO_1");
  assert.equal(requests[2].body.msg_seq, 2);

  // Second turn reuses cached file_info without calling /files again.
  requests.length = 0;
  const second = await sendQQReply(msg, "又被抓到了。", "mamo_hello", {
    fetchImpl: fakeFetch,
    token: "test-token",
    siteUrl: "https://amavey.com",
  });
  assert.deepEqual(second, { textChunks: 1, stickerSent: true });
  assert.equal(requests.length, 2);
  assert.equal(requests[1].body.msg_type, 7);

  // Evict stale cached file_info and retry once with a fresh upload when msg_type: 7 rejects it.
  requests.length = 0;
  let staleRejected = false;
  const staleCacheFetch: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const body = JSON.parse(String(init?.body));
    requests.push({ path: url.pathname, body });
    if (url.pathname.endsWith("/files")) {
      return Response.json({ file_info: "FI_MAMO_HELLO_REFRESHED", ttl: 300 });
    }
    if (body.msg_type === 7 && body.media?.file_info === "FI_MAMO_HELLO_1" && !staleRejected) {
      staleRejected = true;
      return Response.json({ message: "expired file_info" }, { status: 400 });
    }
    return Response.json({ id: "sent-ok" });
  };
  const refreshed = await sendQQReply(msg, "缓存过期也能自愈。", "mamo_hello", {
    fetchImpl: staleCacheFetch,
    token: "test-token",
    siteUrl: "https://amavey.com",
  });
  assert.deepEqual(refreshed, { textChunks: 1, stickerSent: true });
  assert.equal(staleRejected, true);
  assert.equal(requests.filter((r) => r.path.endsWith("/files")).length, 1);
  assert.equal(requests.at(-1)?.body.media?.file_info, "FI_MAMO_HELLO_REFRESHED");

  // Fallback to base64 file_data when URL upload fails.
  clearQQStickerMediaCache();
  requests.length = 0;
  let uploadTries = 0;
  const fallbackFetch: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const body = JSON.parse(String(init?.body));
    requests.push({ path: url.pathname, body });
    if (url.pathname.endsWith("/files")) {
      uploadTries += 1;
      if (uploadTries === 1) return Response.json({ message: "url unreachable" }, { status: 400 });
      return Response.json({ file_info: "FI_BASE64", ttl: 300 });
    }
    return Response.json({ id: "sent-ok" });
  };
  const third = await sendQQReply(msg, "试试发图。", "mamo_cheer", {
    fetchImpl: fallbackFetch,
    token: "test-token",
    siteUrl: "https://amavey.com",
    readBase64: () => "iVBORw0KGgo=",
  });
  assert.deepEqual(third, { textChunks: 1, stickerSent: true });
  assert.equal(requests[1].body.url, "https://amavey.com/stickers/mamo_cheer.png");
  assert.equal(requests[2].body.file_data, "iVBORw0KGgo=");
  assert.equal(requests[2].body.file_name, "mamo_cheer.png");

  // Graceful degradation when sticker media upload fails after text succeeded.
  clearQQStickerMediaCache();
  const failingMediaFetch: typeof fetch = async (input) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/files")) return Response.json({ message: "quota" }, { status: 500 });
    return Response.json({ id: "sent-text" });
  };
  const degraded = await sendQQReply(msg, "正文照常发出去。", "mamo_pat", {
    fetchImpl: failingMediaFetch,
    token: "test-token",
    siteUrl: "",
    readBase64: () => "iVBORw0KGgo=",
  });
  assert.deepEqual(degraded, { textChunks: 1, stickerSent: false });
});

test("Local /lab server serves manifest stickers safely and separates sticker tags from persisted reply and memory extraction", async (t: TestContext) => {
  const dir = mkdtempSync(join(tmpdir(), "amara-lab-stickers-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "trial.json");
  let extractedReply = "";

  const server = previewServer(
    "",
    () =>
      ({
        chat: {
          completions: {
            create: async (req: any) => {
              const sys = String(req.messages?.[0]?.content || "");
              if (!req.stream && !req.response_format) {
                return { choices: [{ message: { content: "ALLOW" }, finish_reason: "stop" }] };
              }
              if (sys.includes("括号微反应")) {
                return { choices: [{ message: { content: JSON.stringify({ cue: "差点没绷住" }) }, finish_reason: "stop" }] };
              }
              if (sys.includes("对话原文索引")) {
                const payload = JSON.parse(String(req.messages[1].content));
                extractedReply = payload.reply;
                return { choices: [{ message: { content: JSON.stringify({ items: [] }) }, finish_reason: "stop" }] };
              }
              if (req.response_format?.type === "json_object") {
                return { choices: [{ message: { content: JSON.stringify({ items: [] }) }, finish_reason: "stop" }] };
              }
              if (req.stream) {
                return (async function* () {
                  yield { choices: [{ delta: { content: "被你看穿了 😌\n[sticker:mamo_hello]" }, finish_reason: "stop" }] };
                })();
              }
              return { choices: [{ message: { content: "被你看穿了 😌\n[sticker:mamo_hello]" }, finish_reason: "stop" }] };
            },
          },
        },
      }) as unknown as OpenAI,
    file,
  );
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const addr = server.address();
  assert(addr && typeof addr !== "string");
  const base = `http://127.0.0.1:${addr.port}`;

  const configRes = await fetch(`${base}/config`);
  const cfg = await configRes.json() as any;
  assert.equal(cfg.stickers.mamo_hello.url, "/stickers/mamo_hello.png");
  assert.equal(cfg.stickers.smirk, undefined);
  assert.deepEqual(cfg.emoji, CHAT_EMOJI);
  assert.equal(cfg.mamo.length, MAMO_STICKERS.length);
  for (const item of cfg.mamo) {
    assert.equal(readUserMessage(item.caption).sticker?.id, item.id);
    assert.equal((await fetch(base + cfg.stickers[item.id].url)).status, 200);
  }

  const validImg = await fetch(`${base}/stickers/mamo_hello.png`);
  assert.equal(validImg.status, 200);
  assert.equal(validImg.headers.get("content-type"), "image/png");

  const removedImg = await fetch(`${base}/stickers/smirk.png`);
  assert.equal(removedImg.status, 404);

  const badImg = await fetch(`${base}/stickers/nonexistent.png`);
  assert.equal(badImg.status, 404);

  const traversal = await fetch(`${base}/stickers/..%2F..%2Fpackage.json`);
  assert.equal(traversal.status, 404);

  const readRes = await fetch(`${base}/lab-api`, {
    method: "POST",
    headers: { origin: base, "content-type": "application/json" },
    body: JSON.stringify({ action: "read" }),
  });
  const initial = await readRes.json() as any;

  const sendRes = await fetch(`${base}/lab-api`, {
    method: "POST",
    headers: { origin: base, "content-type": "application/json", accept: "application/x-ndjson" },
    body: JSON.stringify({
      action: "send",
      revision: initial.revision,
      key: "private-trial-key",
      message: "承认吧你刚才故意逗我",
    }),
  });
  assert.equal(sendRes.status, 200);
  const lines = (await sendRes.text()).trim().split("\n").map((line) => JSON.parse(line));
  assert.equal(lines[0].reply, "被你看穿了 😌");
  assert.equal(lines[0].sticker, "mamo_hello");
  const finalTurn = lines.at(-1).data.turns.at(-1);
  assert.equal(finalTurn.reply, "被你看穿了 😌");
  assert.equal(finalTurn.sticker, "mamo_hello");
  assert.equal(extractedReply, "被你看穿了 😌", "memory extractor must receive clean reply without sticker tag");
});
