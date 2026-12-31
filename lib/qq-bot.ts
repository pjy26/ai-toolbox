import {
  createHash,
  createPrivateKey,
  createPublicKey,
  sign as ed25519Sign,
  verify as ed25519Verify,
} from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { getAmaraSticker, stickerPublicPath, type AmaraSticker } from "./amara-stickers";

const QQ_API_BASE = "https://api.bot.qq.com";
const PKCS8_ED25519_PREFIX = Buffer.from("302e020100300506032b657004220420", "hex");
const SPKI_ED25519_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

export interface QQCallbackPayload {
  id?: string;
  op: number;
  t?: string;
  d?: any;
}

export interface QQIncomingMessage {
  eventId: string;
  messageId: string;
  authorOpenId: string;
  targetOpenId: string;
  kind: "c2c" | "group";
  content: string;
}

function privateKeyFromSecret(secret: string) {
  let seed = Buffer.from(secret, "utf8");
  while (seed.length > 0 && seed.length < 32) seed = Buffer.concat([seed, seed]);
  if (seed.length === 0) throw new Error("QQ_BOT_APP_SECRET is not configured");
  return createPrivateKey({
    key: Buffer.concat([PKCS8_ED25519_PREFIX, seed.subarray(0, 32)]),
    format: "der",
    type: "pkcs8",
  });
}

// Include the app namespace so rotating bot accounts cannot redirect a subscription.
export function qqOutreachKey(openId: string) {
  return createHash("sha256").update(JSON.stringify([process.env.QQ_BOT_APP_ID, openId])).digest("hex");
}

function publicKeyFromSecret(secret: string) {
  const privateKey = privateKeyFromSecret(secret);
  const der = createPublicKey(privateKey).export({ format: "der", type: "spki" });
  return createPublicKey({
    key: Buffer.concat([SPKI_ED25519_PREFIX, der.subarray(der.length - 32)]),
    format: "der",
    type: "spki",
  });
}

/** QQ callback validation response (opcode 13). */
export function signQQCallbackValidation(
  secret: string,
  eventTs: string,
  plainToken: string,
): string {
  return ed25519Sign(
    null,
    Buffer.from(`${eventTs}${plainToken}`, "utf8"),
    privateKeyFromSecret(secret),
  ).toString("hex");
}

/** Verify the exact timestamp + raw body bytes, before parsing or normalizing JSON. */
export function verifyQQCallbackSignature({
  secret,
  timestamp,
  signature,
  rawBody,
}: {
  secret: string;
  timestamp: string;
  signature: string;
  rawBody: string;
}): boolean {
  try {
    if (!timestamp || !/^[0-9a-f]{128}$/i.test(signature)) return false;
    const signatureBytes = Buffer.from(signature, "hex");
    if (signatureBytes.length !== 64 || (signatureBytes[63] & 224) !== 0) return false;
    return ed25519Verify(
      null,
      Buffer.concat([Buffer.from(timestamp, "utf8"), Buffer.from(rawBody, "utf8")]),
      publicKeyFromSecret(secret),
      signatureBytes,
    );
  } catch {
    return false;
  }
}

export function isFreshQQTimestamp(timestamp: string, nowSeconds = Math.floor(Date.now() / 1000)) {
  const value = Number(timestamp);
  return Number.isFinite(value) && Math.abs(nowSeconds - value) <= 300;
}

export function parseQQIncomingMessage(payload: QQCallbackPayload): QQIncomingMessage | null {
  if (payload.op !== 0 || !payload.d) return null;
  const isC2C = payload.t === "C2C_MESSAGE_CREATE";
  const isGroup = payload.t === "GROUP_AT_MESSAGE_CREATE";
  if (!isC2C && !isGroup) return null;
  const authorOpenId = payload.d.author?.user_openid;
  const targetOpenId = isC2C ? authorOpenId : payload.d.group_openid;
  const messageId = payload.d.id;
  if (
    typeof authorOpenId !== "string" || !authorOpenId ||
    typeof targetOpenId !== "string" || !targetOpenId ||
    typeof messageId !== "string" || !messageId
  ) return null;
  return {
    eventId: typeof payload.id === "string" && payload.id ? payload.id : messageId,
    messageId,
    authorOpenId,
    targetOpenId,
    kind: isC2C ? "c2c" : "group",
    content: typeof payload.d.content === "string" ? payload.d.content.trim() : "",
  };
}

/** Stable idempotency across QQ webhook retries, in the UUID format used by chat_turns. */
export function qqEventTurnId(eventId: string): string {
  const hex = createHash("sha256").update(`amara-qq:${eventId}`).digest("hex").slice(0, 32).split("");
  hex[12] = "4";
  hex[16] = ((Number.parseInt(hex[16], 16) & 0x3) | 0x8).toString(16);
  const value = hex.join("");
  return `${value.slice(0, 8)}-${value.slice(8, 12)}-${value.slice(12, 16)}-${value.slice(16, 20)}-${value.slice(20)}`;
}

export function parseAllowedQQOpenIds(value: string | undefined): Set<string> {
  return new Set((value || "").split(",").map((item) => item.trim()).filter(Boolean));
}

export function splitQQReply(text: string, maxChunks = 4, chunkLength = 1500): string[] {
  const normalized = text.trim();
  if (!normalized || maxChunks < 1 || chunkLength < 1) return [];
  if (normalized.length <= chunkLength) return [normalized];
  // Keep QQ's code-point budget, but split only between complete emoji / graphemes.
  const chunks: string[] = [];
  const current: string[] = [];
  let used = 0;
  for (const { segment } of new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(normalized)) {
    const size = Array.from(segment).length;
    if (used + size > chunkLength) {
      if (chunks.length + 1 === maxChunks || size > chunkLength) {
        if (used === chunkLength) current.pop();
        return [...chunks, current.join("") + "…"];
      }
      chunks.push(current.join(""));
      current.length = 0;
      used = 0;
    }
    current.push(segment);
    used += size;
  }
  if (current.length) chunks.push(current.join(""));
  return chunks;
}

let cachedToken: { value: string; expiresAt: number } | null = null;
let tokenRequest: Promise<string> | null = null;

async function responseJSON(response: Response, operation: string) {
  const body: any = await response.json().catch(() => null);
  if (!response.ok) {
    const detail = typeof body?.message === "string" ? body.message.slice(0, 160) : "unknown error";
    throw new Error(`${operation} failed (${response.status}): ${detail}`);
  }
  return body;
}

async function requestQQAccessToken(): Promise<string> {
  const appId = process.env.QQ_BOT_APP_ID;
  const clientSecret = process.env.QQ_BOT_APP_SECRET;
  if (!appId || !clientSecret) throw new Error("QQ bot credentials are not configured");
  const response = await fetch(`${QQ_API_BASE}/app/getAppAccessToken`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ appId, clientSecret }),
    signal: AbortSignal.timeout(10_000),
    cache: "no-store",
  });
  const body = await responseJSON(response, "QQ access token request");
  const expiresIn = Number(body?.expires_in);
  if (typeof body?.access_token !== "string" || !body.access_token) {
    throw new Error("QQ access token response is invalid");
  }
  cachedToken = {
    value: body.access_token,
    expiresAt: Date.now() + Math.max(60, Number.isFinite(expiresIn) ? expiresIn : 3600) * 1000,
  };
  return body.access_token;
}

async function qqAccessToken(): Promise<string> {
  if (cachedToken && cachedToken.expiresAt - Date.now() > 120_000) return cachedToken.value;
  if (!tokenRequest) {
    tokenRequest = requestQQAccessToken().finally(() => { tokenRequest = null; });
  }
  return tokenRequest;
}

export async function sendQQText(
  message: QQIncomingMessage,
  text: string,
  options?: { maxChunks?: number; startSeq?: number; fetchImpl?: typeof fetch; token?: string },
): Promise<number> {
  const defaultMax = message.kind === "c2c" ? 4 : 5;
  const maxChunks = options?.maxChunks ?? defaultMax;
  const startSeq = options?.startSeq ?? 1;
  const fetchImpl = options?.fetchImpl ?? fetch;
  const chunks = splitQQReply(text, maxChunks);
  if (chunks.length === 0) return 0;
  const token = options?.token ?? await qqAccessToken();
  const path = message.kind === "c2c"
    ? `/v2/users/${encodeURIComponent(message.targetOpenId)}/messages`
    : `/v2/groups/${encodeURIComponent(message.targetOpenId)}/messages`;
  for (let index = 0; index < chunks.length; index += 1) {
    const response = await fetchImpl(`${QQ_API_BASE}${path}`, {
      method: "POST",
      headers: {
        Authorization: `QQBot ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        msg_type: 0,
        content: chunks[index],
        msg_id: message.messageId,
        msg_seq: startSeq + index,
      }),
      signal: AbortSignal.timeout(10_000),
      cache: "no-store",
    });
    await responseJSON(response, "QQ message send");
  }
  return chunks.length;
}

/** A single opted-in C2C wake-up, never a replay of a user's passive message ID. */
export async function sendQQWakeup(openId: string, text: string,
  options?: { fetchImpl?: typeof fetch; token?: string }) {
  if (!parseAllowedQQOpenIds(process.env.QQ_ALLOWED_OPENIDS).has(openId) ||
      !text.trim() || text.length > 240) throw Error("QQ outreach unavailable");
  const token = options?.token ?? await qqAccessToken();
  const response = await (options?.fetchImpl ?? fetch)(
    QQ_API_BASE + "/v2/users/" + encodeURIComponent(openId) + "/messages", {
      method: "POST",
      headers: { Authorization: "QQBot " + token, "Content-Type": "application/json" },
      body: JSON.stringify({ msg_type: 0, content: text, is_wakeup: true }),
      signal: AbortSignal.timeout(8_000),
      cache: "no-store",
    });
  const result = await responseJSON(response, "QQ wake-up");
  if (!result?.id || result.code || result.err_code) throw Error("QQ delivery not confirmed");
}

const STICKER_MEDIA_CACHE_LIMIT = 256;
const stickerMediaCache = new Map<string, { fileInfo: string; expiresAt: number }>();

export function resolveQQStickerPublicUrl(
  sticker: AmaraSticker,
  siteUrl = process.env.NEXT_PUBLIC_SITE_URL,
): string | null {
  const raw = (siteUrl || "").trim();
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "https:") return null;
    if (/^(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])$/i.test(parsed.hostname)) return null;
    return `${parsed.origin}${stickerPublicPath(sticker)}`;
  } catch {
    return null;
  }
}

function readStickerBase64(sticker: AmaraSticker): string | null {
  try {
    const filePath = join(process.cwd(), "public", "stickers", sticker.file);
    return readFileSync(filePath).toString("base64");
  } catch {
    return null;
  }
}

function rememberStickerMedia(cacheKey: string, fileInfo: string, ttlSeconds: number) {
  if (stickerMediaCache.has(cacheKey)) stickerMediaCache.delete(cacheKey);
  stickerMediaCache.set(cacheKey, {
    fileInfo,
    expiresAt: Date.now() + Math.max(60, ttlSeconds) * 1000,
  });
  if (stickerMediaCache.size > STICKER_MEDIA_CACHE_LIMIT) {
    const oldest = stickerMediaCache.keys().next().value;
    if (oldest !== undefined) stickerMediaCache.delete(oldest);
  }
}

export function clearQQStickerMediaCache() {
  stickerMediaCache.clear();
}

async function uploadQQStickerMedia(
  message: QQIncomingMessage,
  sticker: AmaraSticker,
  options: {
    token: string;
    fetchImpl: typeof fetch;
    siteUrl?: string;
    readBase64?: (sticker: AmaraSticker) => string | null;
    bypassCache?: boolean;
  },
): Promise<{ fileInfo: string; fromCache: boolean; cacheKey: string }> {
  const cacheKey = `${message.kind}:${message.targetOpenId}:${sticker.id}`;
  const cached = options.bypassCache ? undefined : stickerMediaCache.get(cacheKey);
  if (cached && cached.expiresAt - Date.now() > 30_000) {
    return { fileInfo: cached.fileInfo, fromCache: true, cacheKey };
  }

  const filesPath = message.kind === "c2c"
    ? `/v2/users/${encodeURIComponent(message.targetOpenId)}/files`
    : `/v2/groups/${encodeURIComponent(message.targetOpenId)}/files`;

  const upload = async (payload: Record<string, unknown>) => {
    const response = await options.fetchImpl(`${QQ_API_BASE}${filesPath}`, {
      method: "POST",
      headers: {
        Authorization: `QQBot ${options.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ file_type: 1, srv_send_msg: false, ...payload }),
      signal: AbortSignal.timeout(10_000),
      cache: "no-store",
    });
    const body = await responseJSON(response, "QQ media upload");
    if (typeof body?.file_info !== "string" || !body.file_info) {
      throw new Error("QQ media upload response missing file_info");
    }
    const ttl = Number.isFinite(Number(body?.ttl)) ? Number(body.ttl) : 300;
    rememberStickerMedia(cacheKey, body.file_info, ttl);
    return { fileInfo: body.file_info as string, fromCache: false, cacheKey };
  };

  const publicUrl = resolveQQStickerPublicUrl(sticker, options.siteUrl);
  if (publicUrl) {
    try {
      return await upload({ url: publicUrl });
    } catch (urlError) {
      const base64 = (options.readBase64 ?? readStickerBase64)(sticker);
      if (!base64) throw urlError;
      return await upload({ file_data: base64, file_name: sticker.file });
    }
  }
  const base64 = (options.readBase64 ?? readStickerBase64)(sticker);
  if (!base64) throw new Error(`Sticker asset unavailable for ${sticker.id}`);
  return await upload({ file_data: base64, file_name: sticker.file });
}

export async function sendQQSticker(
  message: QQIncomingMessage,
  stickerId: string,
  msgSeq: number,
  options?: {
    fetchImpl?: typeof fetch;
    token?: string;
    siteUrl?: string;
    readBase64?: (sticker: AmaraSticker) => string | null;
  },
): Promise<boolean> {
  const sticker = getAmaraSticker(stickerId);
  if (!sticker) return false;
  const fetchImpl = options?.fetchImpl ?? fetch;
  const token = options?.token ?? await qqAccessToken();
  const path = message.kind === "c2c"
    ? `/v2/users/${encodeURIComponent(message.targetOpenId)}/messages`
    : `/v2/groups/${encodeURIComponent(message.targetOpenId)}/messages`;

  const postMedia = async (fileInfo: string) => {
    const response = await fetchImpl(`${QQ_API_BASE}${path}`, {
      method: "POST",
      headers: {
        Authorization: `QQBot ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        msg_type: 7,
        media: { file_info: fileInfo },
        msg_id: message.messageId,
        msg_seq: msgSeq,
      }),
      signal: AbortSignal.timeout(10_000),
      cache: "no-store",
    });
    await responseJSON(response, "QQ sticker send");
  };

  let uploaded = await uploadQQStickerMedia(message, sticker, {
    token,
    fetchImpl,
    siteUrl: options?.siteUrl,
    readBase64: options?.readBase64,
  });
  try {
    await postMedia(uploaded.fileInfo);
    return true;
  } catch (err) {
    stickerMediaCache.delete(uploaded.cacheKey);
    if (!uploaded.fromCache) throw err;
    uploaded = await uploadQQStickerMedia(message, sticker, {
      token,
      fetchImpl,
      siteUrl: options?.siteUrl,
      readBase64: options?.readBase64,
      bypassCache: true,
    });
    try {
      await postMedia(uploaded.fileInfo);
      return true;
    } catch (retryErr) {
      stickerMediaCache.delete(uploaded.cacheKey);
      throw retryErr;
    }
  }
}

/**
 * Sends a text reply and, when present, follows up with a rich-media sticker
 * bubble. Media errors are logged and degraded gracefully so delivered text
 * never triggers a duplicate error reply.
 */
export async function sendQQReply(
  message: QQIncomingMessage,
  text: string,
  stickerId?: string,
  options?: {
    fetchImpl?: typeof fetch;
    token?: string;
    siteUrl?: string;
    readBase64?: (sticker: AmaraSticker) => string | null;
  },
): Promise<{ textChunks: number; stickerSent: boolean }> {
  const sticker = getAmaraSticker(stickerId);
  const maxTextChunks = sticker
    ? (message.kind === "c2c" ? 3 : 4)
    : (message.kind === "c2c" ? 4 : 5);
  const textChunks = await sendQQText(message, text, {
    maxChunks: maxTextChunks,
    startSeq: 1,
    fetchImpl: options?.fetchImpl,
    token: options?.token,
  });
  if (!sticker) return { textChunks, stickerSent: false };
  try {
    const stickerSent = await sendQQSticker(message, sticker.id, textChunks + 1, options);
    return { textChunks, stickerSent };
  } catch (error) {
    console.warn("[QQ Bot] Sticker send skipped", {
      eventId: message.eventId,
      sticker: sticker.id,
      reason: error instanceof Error ? error.message : "unknown",
    });
    return { textChunks, stickerSent: false };
  }
}
