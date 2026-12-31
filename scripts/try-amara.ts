/** Local-only voice preview. Deliberately outside the Next.js application. */
import { createServer, type IncomingMessage } from "node:http";
import { readFileSync } from "node:fs";
import { loadEnvConfig } from "@next/env";
import OpenAI from "openai";
import { buildCompanionMessages, HISTORY_TURNS } from "../lib/companion-context";
import { MAX_CHAT_MESSAGE_LENGTH } from "../lib/chat-input";
import { CompanionModelError, generateCompanionText, getCompanionExpressionModel, getCompanionModel } from "../lib/companion-model";
import { classifyWithModel, contentSafetyMessage, contentSafetyUnavailableMessage } from "../lib/content-safety";
import { createLab, LabError, labFile, localProjects } from "./amara-lab";
import { dirname, join } from "node:path";
import { startInnerClock } from "../lib/amara-inner";
import { getAmaraStickerByFile, stickerClientCatalog } from "../lib/amara-stickers";
import { CHAT_EMOJI, MAMO_STICKERS, mamoCaption } from "../lib/chat-expressions";

const HOST = "127.0.0.1";
const DEEPSEEK = "https://api.deepseek.com";
type Turn = { user: string; reply: string; at: string };

async function readBody(req: IncomingMessage) {
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > 1_000_000) return null;
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); }
  catch { return null; }
}

function validText(text: unknown, max: number): text is string {
  return typeof text === "string" && text.length <= max && !!text.trim();
}

function validHistory(turns: unknown): turns is Turn[] {
  return Array.isArray(turns) && turns.length <= HISTORY_TURNS && turns.every(t =>
    validText(t?.user, MAX_CHAT_MESSAGE_LENGTH) && validText(t?.reply, 10000) &&
    typeof t.at === "string" && Number.isFinite(Date.parse(t.at)));
}

function clientForKey(apiKey: string) {
  // A key typed in this page must never follow a custom OPENAI_BASE_URL.
  return new OpenAI({ apiKey, baseURL: DEEPSEEK, maxRetries: 0, timeout: 20_000 });
}

export function previewServer(defaultKey = "", createClient = clientForKey, saveFile = labFile(),
  projects?: ReturnType<typeof localProjects>) {
  const model = getCompanionModel();
  const expressionModel = getCompanionExpressionModel();
  const lab = createLab(saveFile, defaultKey, createClient, model, projects?.read, projects?.write, projects?.writeNarrative, expressionModel);
  return createServer(async (req, res) => {
    const host = HOST + ":" + req.socket.localPort;
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Content-Security-Policy", "default-src 'none'; img-src 'self'; connect-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    const send = (status: number, data: object) => {
      res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify(data));
    };
    const fail = (status: number, error: string) => send(status, { error });
    if (req.headers.host !== host) return fail(403, "仅允许本机访问");
    try {
      if (req.method === "GET") {
        if (req.url === "/config") {
          return send(200, {
            model,
            expressionModel,
            configured: !!defaultKey,
            limit: HISTORY_TURNS,
            lab: 1,
            stickers: stickerClientCatalog(),
            emoji: CHAT_EMOJI,
            mamo: MAMO_STICKERS.map(item => ({ id: item.id, caption: mamoCaption(item, "zh") })),
          });
        }
        if (req.url?.startsWith("/stickers/")) {
          const fileName = req.url.slice("/stickers/".length).split("?")[0];
          const sticker = getAmaraStickerByFile(fileName);
          if (!sticker) return fail(404, "表情不存在");
          const ext = sticker.file.split(".").pop()?.toLowerCase();
          const mime = ext === "webp" ? "image/webp" : ext === "gif" ? "image/gif" : ext === "jpg" || ext === "jpeg" ? "image/jpeg" : "image/png";
          res.setHeader("Content-Type", mime);
          res.setHeader("Cache-Control", "public, max-age=3600");
          res.end(readFileSync(join("public", "stickers", sticker.file)));
          return;
        }
        const asset = req.url === "/" ? ["text/html", "scripts/try-amara.html"]
          : req.url === "/lab" || req.url === "/lab/" ? ["text/html", "scripts/amara-lab.html"]
          : req.url === "/lab.js" ? ["text/javascript", "scripts/amara-lab.js"]
          : req.url === "/lab.css" ? ["text/css", "scripts/amara-lab.css"]
          : req.url === "/preview.js" ? ["text/javascript", "scripts/try-amara.js"]
          : req.url === "/logo.svg" ? ["image/svg+xml", "public/brand/amara-symbol-day.svg"] : null;
        if (!asset) return fail(404, "页面不存在");
        res.setHeader("Content-Type", asset[0] + "; charset=utf-8");
        res.end(readFileSync(asset[1]));
        return;
      }
      if (req.method !== "POST" || req.headers.origin !== "http://" + host ||
          req.headers["content-type"] !== "application/json") return fail(403, "请从本机试聊页发送");
      if (req.url !== "/copy" && req.url !== "/chat" && req.url !== "/lab-api") return fail(404, "页面不存在");
      const input = await readBody(req);
      if (req.url === "/lab-api") {
        const controller = new AbortController();
        res.on("close", () => { if (!res.writableEnded) controller.abort(); });
        // Let the user read a reviewed answer while the memory index is being
        // extracted. Only the final event acknowledges a durable turn.
        const stream = req.headers.accept === "application/x-ndjson";
        const data = await lab(input, controller.signal, stream ? (reply, cue, sticker) => {
          res.writeHead(200, { "Content-Type": "application/x-ndjson; charset=utf-8" });
          res.write(JSON.stringify({ reply, cue, ...(sticker ? { sticker } : {}) }) + "\n");
        } : undefined);
        if (res.headersSent) { res.end(JSON.stringify({ data }) + "\n"); return; }
        return send(200, data);
      }
      if (!validText(input?.message, MAX_CHAT_MESSAGE_LENGTH)) return fail(400, "请输入 1 到 4000 字");
      const message = input.message;
      if (req.url === "/copy") {
        const [system] = buildCompanionMessages({ message, history: [], locale: "zh" });
        return send(200, { prompt: system.content + "\n\n请从下面这句开始直接和我聊天，不用介绍上面这些。\n\n" + message });
      }

      if (!validHistory(input.turns)) return fail(400, "请重新开始一段对话");
      const key = typeof input.key === "string" && input.key.trim() || defaultKey;
      if (!key || !/^[!-~]{1,256}$/.test(key)) return fail(400, "请填写有效的 DeepSeek API Key");
      const client = createClient(key);
      const controller = new AbortController();
      res.on("close", () => { if (!res.writableEnded) controller.abort(); });
      const review = async (text: string, stage: "input" | "output") => {
        const decision = await classifyWithModel(client, model, text, "zh", stage);
        if (decision === "allowed") return true;
        if (decision === "blocked") fail(422, contentSafetyMessage("zh", stage));
        else fail(503, contentSafetyUnavailableMessage("zh"));
        return false;
      };
      if (!await review(message, "input") || controller.signal.aborted) return;
      const history = input.turns.flatMap((t: Turn) => [
        { role: "user" as const, content: t.user, created_at: t.at },
        { role: "assistant" as const, content: t.reply, created_at: t.at },
      ]);
      const messages = buildCompanionMessages({ message, history, locale: "zh" });
      const { text } = await generateCompanionText({ client, model, messages, mode: "stream", signal: controller.signal });
      if (!text.trim()) return fail(502, "这次没有收到正文，请再试一次。");
      if (controller.signal.aborted || !await review(text, "output")) return;
      send(200, { reply: text });
    } catch (err) {
      // Don't return SDK errors, request bodies or credentials.
      if (res.destroyed) return;
      if (res.headersSent) {
        const error = err instanceof LabError ? err.message : "本轮未保存，请重试。";
        res.end(JSON.stringify({ error }) + "\n");
        return;
      }
      if (err instanceof LabError) return fail(err.status, err.message);
      const status = err instanceof CompanionModelError || err instanceof OpenAI.APIError ? err.status : null;
      if (status === 401 || status === 403) return fail(401, "DeepSeek 未接受密钥，请检查 API Key。");
      if (status === 402) return fail(402, "DeepSeek API 余额不足。");
      if (status === 429) return fail(429, "请求太频繁，请稍后再试。");
      fail(502, "这次没能获得完整回复，请检查网络后重试。");
    }
  });
}

if (require.main === module) {
  loadEnvConfig(process.cwd(), true);
  const configuredBase = (process.env.OPENAI_BASE_URL || DEEPSEEK).replace(/\/+$/, "");
  const key = configuredBase === DEEPSEEK || configuredBase === DEEPSEEK + "/v1" ? process.env.OPENAI_API_KEY : "";
  const port = 3217;
  const file = labFile();
  const projects = localProjects(join(dirname(file), "projects-v1.json"));
  const server = previewServer(key?.trim(), clientForKey, file, projects);
  server.listen(port, HOST, () => {
    const stop = startInnerClock(() => {
      try {
        projects.advance(Date.now());
        if (key && process.env.AMARA_MONOLOGUE_ENABLED === "1") {
          void projects.write(clientForKey(key), getCompanionModel(), AbortSignal.timeout(40000), true)
            .then(() => {
              if (process.env.AMARA_NARRATIVE_ENABLED !== "0") {
                return projects.writeNarrative(clientForKey(key), getCompanionModel(), AbortSignal.timeout(32000), true);
              }
            })
            .catch(() => console.warn("这次未能写完独白或阶段自述，已保留之前的记录。"));
        }
      }
      catch { console.warn("无法更新作品存档，试聊仍可使用。"); }
    });
    server.once("close", stop);
    console.log("Amavey  http://" + HOST + ":" + port + "/lab");
  });
}
