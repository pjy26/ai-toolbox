"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

type MessageStats = {
  total_chars: number;
  count: number;
  items: Array<{ index: number; role: string; chars: number }>;
};

type Attempt = {
  kind: "primary" | "regenerate";
  temperature: number | null;
  extra_system: string | null;
  text: string | null;
  finish_reason: string | null;
  fallback_used: boolean;
  attempts: number;
  duration_ms: number | null;
  saw_reasoning: boolean;
  usage: {
    promptTokens: number | null;
    completionTokens: number | null;
    totalTokens: number | null;
    reasoningTokens: number | null;
    cacheHitTokens: number | null;
    cacheMissTokens: number | null;
  } | null;
  error: string | null;
};

type Summary = {
  id: string;
  created_at: string;
  user_id: string;
  companion_id: string | null;
  status: string;
  model: string | null;
  user_message: string | null;
  message_stats: MessageStats | null;
  final_reply: string | null;
  meta: Record<string, any>;
};

type Detail = Summary & {
  session_id: string | null;
  turn_id: string | null;
  request_id: string | null;
  messages: Array<{ role: string; content: string }>;
  attempts: Attempt[];
};

type ListResponse = {
  records: Summary[];
  tableMissing?: boolean;
  error?: string;
  mode: "off" | "admin" | "all";
  retentionDays: number;
  userIdsConfigured: boolean;
};

const statusNames: Record<string, string> = {
  completed: "成功",
  EMPTY_MODEL_RESPONSE: "空回复",
  REPEATED_MODEL_RESPONSE: "重复被拦",
  OUTPUT_REVIEW_BLOCKED: "安全拦截",
  OUTPUT_REVIEW_UNAVAILABLE: "审核不可用",
  STREAM_ERROR: "生成出错",
};

const metaNames: Record<string, string> = {
  persona: "人格",
  analysis_model: "分析模型（①~⑤）",
  expression_model: "表达模型（⑥）",
  knapp_stage: "关系阶段",
  knapp_peak_stage: "最高阶段",
  crash_drift_score: "疏离分",
  membership_tier: "会员",
  distress_mode: "情绪托底",
  session_rest_cue: "两小时提醒",
  light_mid_turn: "应声轻量模式",
  max_bubbles: "最多气泡",
  history_messages: "历史原文条数",
  has_session_summary: "有会话摘要",
  memory_enabled: "记忆开启",
  total_ms: "总耗时 ms",
};

const thinkingModuleLabels: Record<string, string> = {
  memory: "① 记忆联想",
  psychology: "② 心理推测",
  emotion: "③ 情绪生成",
  persona: "④ 人格观点",
  association: "⑤ 自由联想",
};

const thinkingReasonLabels: Record<string, string> = {
  full_reflection: "按需并行分析",
  topic_discussion: "观点讨论（跳过心理）",
  light_casual: "轻度闲聊（跳过心理/观点）",
  factual_lookup: "事实记忆查询（仅记忆）",
  pinned_memory_only: "指定记忆（仅记忆）",
  simple_phatic: "简单对话（全部跳过）",
  utility_task: "直接任务（全部跳过）",
  user_opt_out: "收住话题（全部跳过）",
  user_holding_floor: "用户未说完（全部跳过）",
  safety_priority: "安全优先（全部跳过）",
  memory_disabled: "未开记忆",
  ephemeral_mode: "无痕模式",
  no_candidate_memories: "本轮未选中记忆",
  thinking_disabled: "已关闭分析模块",
};

function formatTime(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("zh-CN", { dateStyle: "short", timeStyle: "medium" }).format(date);
}

function formatValue(value: unknown): string {
  if (value === null || value === undefined) return "—";
  if (typeof value === "boolean") return value ? "是" : "否";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

function roleLabel(role: string, index: number, total: number) {
  if (role === "system" && index === 0) return "system · 系统指令";
  if (role === "system" && index === total - 2) return "system · 动态状态（此刻/记忆）";
  if (role === "user" && index === total - 1) return "user · 本条消息";
  return role;
}

export default function PromptDebugPage() {
  const [list, setList] = useState<ListResponse | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [unauthorized, setUnauthorized] = useState(false);

  const loadList = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/prompt-debug?limit=50", { cache: "no-store" });
      if (res.status === 401) {
        setUnauthorized(true);
        return;
      }
      const json = (await res.json()) as ListResponse;
      if (!res.ok) throw new Error(json.error || "加载失败");
      setList(json);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "加载失败");
    } finally {
      setLoading(false);
    }
  }, []);

  const loadDetail = useCallback(async (id: string) => {
    setSelectedId(id);
    setDetail(null);
    try {
      const res = await fetch(`/api/admin/prompt-debug?id=${id}`, { cache: "no-store" });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "加载失败");
      setDetail(json.record as Detail);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "加载失败");
    }
  }, []);

  const clearAll = useCallback(async () => {
    if (!window.confirm("确定清空全部调试记录？")) return;
    await fetch("/api/admin/prompt-debug", { method: "DELETE" });
    setDetail(null);
    setSelectedId(null);
    await loadList();
  }, [loadList]);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  if (unauthorized) {
    return (
      <main className="mx-auto max-w-xl p-8 text-sm">
        <p className="mb-4">需要先登录管理员账号。</p>
        <Link href="/admin" className="text-blue-600 underline">去管理后台登录</Link>
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-7xl p-4 text-sm text-neutral-800">
      <header className="mb-4 flex flex-wrap items-center gap-3">
        <Link href="/admin" className="text-blue-600 underline">← 管理后台</Link>
        <h1 className="text-lg font-semibold">提示词调试</h1>
        {list && (
          <span
            className={`rounded px-2 py-0.5 text-xs ${
              list.mode === "off" ? "bg-neutral-200 text-neutral-600" : "bg-green-100 text-green-700"
            }`}
          >
            {list.mode === "off" ? "记录已关闭" : list.mode === "all" ? "记录全部用户（仅开发环境）" : "仅记录指定账号"}
            {` · 保留 ${list.retentionDays} 天`}
          </span>
        )}
        <div className="ml-auto flex gap-2">
          <button onClick={() => void loadList()} className="rounded border px-3 py-1 hover:bg-neutral-50" disabled={loading}>
            {loading ? "加载中…" : "刷新"}
          </button>
          <button onClick={() => void clearAll()} className="rounded border border-red-300 px-3 py-1 text-red-600 hover:bg-red-50">
            清空
          </button>
        </div>
      </header>

      {list?.mode === "off" && (
        <p className="mb-3 rounded bg-amber-50 p-3 text-amber-800">
          还没开启记录。在环境变量里设置 <code>COMPANION_PROMPT_DEBUG=1</code>（只记录 ADMIN_USER_IDS 里的账号）后重新部署，再去聊几句。
        </p>
      )}
      {list?.mode === "admin" && !list.userIdsConfigured && (
        <p className="mb-3 rounded bg-amber-50 p-3 text-amber-800">
          已开启，但没有配置 <code>COMPANION_PROMPT_DEBUG_USER_IDS</code> 或 <code>ADMIN_USER_IDS</code>，所以不会记录任何人。
        </p>
      )}
      {list?.tableMissing && (
        <p className="mb-3 rounded bg-amber-50 p-3 text-amber-800">
          数据库里还没有调试表，请先在 Supabase SQL Editor 执行 <code>migrations/prompt_debug_v1.sql</code>。
        </p>
      )}
      {error && <p className="mb-3 rounded bg-red-50 p-3 text-red-700">{error}</p>}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[320px_1fr]">
        <aside className="max-h-[80vh] overflow-y-auto rounded border">
          {list?.records.length === 0 && <p className="p-3 text-neutral-500">暂无记录</p>}
          {list?.records.map((record) => (
            <button
              key={record.id}
              onClick={() => void loadDetail(record.id)}
              className={`block w-full border-b p-3 text-left hover:bg-neutral-50 ${selectedId === record.id ? "bg-blue-50" : ""}`}
            >
              <div className="flex items-center justify-between text-xs text-neutral-500">
                <span>{formatTime(record.created_at)}</span>
                <span className={record.status === "completed" ? "text-green-600" : "text-red-600"}>
                  {statusNames[record.status] || record.status}
                </span>
              </div>
              <div className="mt-1 line-clamp-2">🙂 {record.user_message || "—"}</div>
              <div className="mt-1 line-clamp-2 text-neutral-500">💬 {record.final_reply || "—"}</div>
              <div className="mt-1 text-xs text-neutral-400">
                {record.meta?.knapp_stage ? `${record.meta.knapp_stage} · ` : ""}{record.message_stats?.total_chars ?? 0} 字
                {record.meta?.distress_mode ? " · 托底" : ""}
              </div>
            </button>
          ))}
        </aside>

        <section className="min-w-0">
          {!selectedId && <p className="text-neutral-500">点左边一条记录查看完整内容。</p>}
          {selectedId && !detail && <p className="text-neutral-500">加载中…</p>}
          {detail && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-semibold">{formatTime(detail.created_at)}</h2>
                <span className="text-xs text-neutral-500">{detail.model}</span>
                <button
                  className="ml-auto rounded border px-2 py-0.5 text-xs hover:bg-neutral-50"
                  onClick={() => void navigator.clipboard.writeText(JSON.stringify(detail, null, 2))}
                >
                  复制全部 JSON
                </button>
              </div>

              <div className="grid grid-cols-2 gap-x-4 gap-y-1 rounded border p-3 md:grid-cols-3">
                {Object.entries(metaNames).filter(([key]) => Object.hasOwn(detail.meta ?? {}, key)).map(([key, label]) => (
                  <div key={key} className="flex justify-between gap-2">
                    <span className="text-neutral-500">{label}</span>
                    <span className="font-mono">{formatValue(detail.meta?.[key])}</span>
                  </div>
                ))}
                {detail.meta?.memory_lines && (
                  <div className="col-span-full mt-1 text-xs text-neutral-500">
                    记忆条数 {formatValue(detail.meta.memory_lines)}
                  </div>
                )}
                {detail.meta?.persona_rhythm && (
                  <div className="col-span-full text-xs text-neutral-500">
                    节奏校准：{formatValue(detail.meta.persona_rhythm)}
                  </div>
                )}
              </div>

              {detail.meta?.thinking && Array.isArray(detail.meta.thinking.modules) && (
                <div className="rounded border p-3">
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                    <h3 className="font-semibold">内部思考素材（5 × Flash 并行 → ⑥ Pro 自主表达）</h3>
                    <span className="text-xs text-neutral-500">
                      {thinkingReasonLabels[detail.meta.thinking.plan_reason] || detail.meta.thinking.plan_reason || "—"}
                      {typeof detail.meta.thinking.total_ms === "number" ? ` · ${detail.meta.thinking.total_ms} ms` : ""}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
                    {detail.meta.thinking.modules.map((mod: any) => {
                      const badge =
                        mod.status === "ok"
                          ? { text: `产出 ${mod.items?.length ?? 0} 条 · ${mod.durationMs ?? 0} ms`, cls: "bg-green-100 text-green-700" }
                          : mod.status === "empty"
                            ? { text: `空结果 · ${mod.durationMs ?? 0} ms`, cls: "bg-neutral-100 text-neutral-600" }
                            : mod.status === "skipped"
                              ? { text: `跳过（${thinkingReasonLabels[mod.skipReason] || mod.skipReason || "简单对话"}）`, cls: "bg-slate-100 text-slate-600" }
                              : { text: `${mod.status === "timeout" ? "超时" : "失败"} · ${mod.durationMs ?? 0} ms`, cls: "bg-amber-100 text-amber-800" };
                      return (
                        <div key={mod.module} className="rounded bg-neutral-50 p-2.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-medium text-neutral-800">
                              {thinkingModuleLabels[mod.module] || mod.module}
                            </span>
                            <span className={`rounded px-1.5 py-0.5 text-[11px] ${badge.cls}`}>{badge.text}</span>
                          </div>
                          {Array.isArray(mod.items) && mod.items.length > 0 && (
                            <ul className="mt-1.5 list-disc space-y-1 pl-4 text-xs text-neutral-700">
                              {mod.items.map((item: string, idx: number) => (
                                <li key={idx}>{item}</li>
                              ))}
                            </ul>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="rounded border p-3">
                <h3 className="mb-2 font-semibold">最终展示给用户的回复</h3>
                <pre className="whitespace-pre-wrap break-words font-sans">{detail.final_reply || "（无）"}</pre>
              </div>

              <div className="rounded border p-3">
                <h3 className="mb-2 font-semibold">模型原始输出（{detail.attempts.length} 次）</h3>
                {detail.attempts.map((attempt, index) => (
                  <div key={index} className="mb-3 border-l-2 border-neutral-200 pl-3 last:mb-0">
                    <div className="text-xs text-neutral-500">
                      {attempt.kind === "primary" ? "首次生成" : "因重复而重生成"} · 温度 {attempt.temperature ?? "模型默认"} · 结束原因{" "}
                      {attempt.finish_reason || "—"} · {attempt.duration_ms ?? "—"} ms
                      {attempt.fallback_used ? " · 使用接口回退" : ""}
                      {attempt.usage
                        ? ` · 输入 ${attempt.usage.promptTokens ?? "?"}（缓存命中 ${attempt.usage.cacheHitTokens ?? "?"}）/ 输出 ${attempt.usage.completionTokens ?? "?"}（思考 ${attempt.usage.reasoningTokens ?? "?"}）tokens`
                        : ""}
                    </div>
                    {attempt.error && <div className="text-red-600">错误：{attempt.error}</div>}
                    {attempt.extra_system && (
                      <div className="mt-1 text-xs text-amber-700">追加指令：{attempt.extra_system}</div>
                    )}
                    {attempt.text !== null && (
                      <pre className="mt-1 whitespace-pre-wrap break-words font-sans">{attempt.text}</pre>
                    )}
                  </div>
                ))}
              </div>

              <div className="rounded border p-3">
                <h3 className="mb-2 font-semibold">
                  发给 DeepSeek 的 messages（{detail.messages.length} 条，共 {detail.message_stats?.total_chars ?? 0} 字）
                </h3>
                {detail.messages.map((message, index) => {
                  const isPrompt = message.role === "system";
                  return (
                    <details key={index} open={isPrompt && index !== 0} className="mb-2 rounded bg-neutral-50 p-2">
                      <summary className="cursor-pointer text-xs text-neutral-600">
                        #{index} {roleLabel(message.role, index, detail.messages.length)} · {message.content.length} 字
                        {!isPrompt ? ` · ${message.content.slice(0, 40)}` : ""}
                      </summary>
                      <pre className="mt-2 whitespace-pre-wrap break-words font-sans text-[13px] leading-relaxed">
                        {message.content}
                      </pre>
                    </details>
                  );
                })}
              </div>
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
