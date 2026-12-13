# ai-toolbox 项目构建规则

## 技术栈
- Next.js 15.5.29（App Router）+ React 18 + TypeScript
- Tailwind CSS
- Supabase（Auth + Postgres + pgvector）
- DeepSeek API（OpenAI 兼容接口，`deepseek-flash`）
- Waffo Pancake 订阅支付（Plus / Premium）
- Vercel 部署

## 先读文档
改对话、提示词、记忆或关系阶段的逻辑之前，先读 `docs/chat-memory-architecture.md`，改完同步更新。

## 构建与测试命令
```bash
npm run build   # Vercel 用的生产构建；语法/类型/导入错误会直接导致部署失败
npm test        # node:test + tsx，纯离线单元测试（当前 172 个，含 PGlite 真实迁移回归）
```
- 本地 Node 20.9+（本机在 Node 22 验证）。
- 没有 `.env.local` 时 `npm run build` 会在预渲染阶段报 `supabaseUrl and supabaseKey are required`。至少需要 `NEXT_PUBLIC_SUPABASE_URL` 与 `NEXT_PUBLIC_SUPABASE_ANON_KEY`；占位值只能让构建通过，不代表登录、聊天、支付可用。

## 严禁事项

### 1. 禁止在页面组件顶层使用客户端 Hook
`useSearchParams()`、`usePathname()`、`useRouter()` 等 Next.js 客户端 Hook **必须**放在标记了 `"use client"` 的组件中，且包含 `useSearchParams()` 的组件必须用 `<Suspense>` 包裹。

正确写法：
```tsx
// page.tsx（服务端组件）
import { Suspense } from "react";
import ClientForm from "./ClientForm";

export default function Page() {
  return (
    <Suspense fallback={<div>Loading...</div>}>
      <ClientForm />
    </Suspense>
  );
}

// ClientForm.tsx（客户端组件）
"use client";
import { useSearchParams } from "next/navigation";
export default function ClientForm() { ... }
```

### 2. 支付已经是 Waffo，不要再按支付宝改
- 代码里没有 `lib/alipay.ts`，也没有任何 `ALIPAY_*` 变量。历史文档里的"支付宝沙箱"已过期，支付走 **Waffo Pancake**。
- `lib/waffo.ts` 只在服务端读取密钥，支持 `WAFFO_PRIVATE_KEY`（多行 PEM）或 `WAFFO_PRIVATE_KEY_BASE64`；商品 ID 按 `WAFFO_PRODUCT_<PLAN_ID>` 动态读取，缺失会直接抛错，不要硬编码。
- `app/api/pay/waffo/webhook/route.ts` 必须用**原始请求体**验签，验签失败返回 401；随后校验 `storeId` 与 `environment`，并按 `waffo_webhook_events` 做幂等。
- 只有事件订单等于 `profiles.membership_provider_order_id` 时才允许改写会员权益，避免旧订阅的回调覆盖新订阅。
- `plus_trial` 是 $0.99 一次性体验（不自动续费）；`order.completed` 与 `subscription.payment_succeeded` 两种事件都要按试用支付处理。

### 3. 快慢脑分离架构（v7 默认快脑非思考，保留思考额度安全守卫）
- **前台快脑（`lib/companion-model.ts`）**：默认走低延迟非思考模式（`COMPANION_FAST_THINKING_MODE=disabled`，`max_tokens: 800`，`temperature: 0.85`，`top_p: 0.92`，`frequency_penalty: 0.25`，`presence_penalty: 0.15`；若端点拒绝扩展采样参数自动 400/422 降级剥离参数重试一次）；`COMPANION_FAST_THINKING_MODE=low` 可一键回滚到推理思考模式（注意 v4 推理模式思考 token 与正文共享 `max_tokens`，仅允许一次 `thinking: disabled` 空正文回退）。
- **后台慢脑（`lib/slow-brain.ts`）**：记忆提炼、事实冲突判断、Knapp Rubric 评估、会话压缩、人格校准统一走后台慢脑（默认 `thinking: low` / JSON 模式，不阻塞前台回复）。

### 4. Embedding 走独立环境变量，失败必须静默降级；模型在代码里锁死
语义检索用 `lib/embedding.ts`（OpenAI 兼容端点，默认硅基流动 SiliconFlow 的 BAAI/bge-large-zh-v1.5，官方无条件免费、1024 维），环境变量是 `EMBEDDING_API_KEY` / `EMBEDDING_BASE_URL`，**不要复用 `OPENAI_BASE_URL`**（那个指向 DeepSeek，没有 embedding 能力）。**embedding 模型不写进环境变量，在代码里锁死**（`DEFAULT_MODEL`，不读 `EMBEDDING_MODEL`）：不同模型的向量空间不同，混进同一列检索就报废，换模型必须连数据库 vector 维度一起换并全量回填。embedding 失败/超时一律返回 null 走降级路径（importance 排序），不能让记忆检索拖垮聊天。

### 5. Companion harness 的统一时间预算
- 每次生成共享一个 22s deadline（`COMPANION_MODEL_DEADLINE_MS`）、流空闲 10s 看门狗（`COMPANION_STREAM_IDLE_TIMEOUT_MS`）；SDK 设 `maxRetries: 0`、`timeout: 20s`。
- **不要在路由里再叠加重试或恢复 SDK 默认重试**：路由 `maxDuration = 30`，叠加重试只会放大平台超时、重复计费和诊断困难。
- 空正文（或只有 reasoning）只允许一次 `thinking: disabled` 回退，且与主调用共享同一 deadline；`finish_reason` 为 `length` / `content_filter` / 缺失时不能当正常回答展示或落库。
- `reasoning_content` 永远不展示、不落库。

### 6. 会员等级是服务端权限边界
- Free：不限次数对话、基础记忆、Today / About You / 一位重要的人；Plus：Dreams、Letters、Moments、多维记忆分析。对话次数不是付费边界，功能才是。
- 判断统一走 `activeMembershipTier()`（`lib/admin-membership.ts`），服务端必须校验，不能只靠前端隐藏入口。
- 夜间 Dream 任务对 Free 账号直接跳过（`lib/dream-nightly.ts` 会读 `profiles` 会员字段），改夜间逻辑时别绕过这层。

### 7. 关系演进采用 Knapp 十阶段隐形引擎（已废除旧四层 `stageLabel` 与 `computeStageAdvance`）
- 后台关系状态统一由 `lib/knapp-relationship.ts`（走近 5 阶段：`initiating → experimenting → intensifying → integrating → bonding` + 疏离 5 阶段：`differentiating → circumscribing → stagnating → avoiding → terminating`）与异步二元 Rubric 评判器 `lib/knapp-rubric.ts` 驱动，持久化在服务端专属列 `companions.relationship_state` 及审计表 `relationship_evaluations`（`migrations/knapp_relationship_v1.sql`）。
- 晋升必须同时满足语义结晶与跨日时间发酵，绝不按消息频次或单一 `arousal` 机械加分；疏离态触发静默降频保护并抑制打扰性主动问候/信件，回归时平滑恢复至 `peak_stage` 而非清零。
- `lib/persona-matching.ts` 绝不跨大类切换 `companions.persona`（守护 Rempel 可预测性），仅在 6 句后温和校准 `persona_rhythm`（回复长度、连发习惯、轻逗趣尺度）。
- 聊天页支持「无痕倾诉（`ephemeral: true`）」，通过将 `chat_turns.allow_memory` 置为 `false` 保持当场对话连贯但完全不写入长期记忆、人物、瞬间与关系评估。

## 需要的环境变量（Vercel 后台已配置，本地放 `.env.local`）
- 应用：`NEXT_PUBLIC_SITE_URL`、`NEXT_PUBLIC_SUPABASE_URL`、`NEXT_PUBLIC_SUPABASE_ANON_KEY`
- 服务端：`SUPABASE_SERVICE_ROLE_KEY`（仅服务端 admin 客户端使用，绝不能进入客户端 bundle）
- 管理后台：`ADMIN_EMAILS`、`ADMIN_USER_IDS`（逗号分隔的 /admin 白名单）
- 模型：`OPENAI_API_KEY`、`OPENAI_BASE_URL`、`OPENAI_MODEL`、`COMPANION_FAST_THINKING_MODE`（默认 `disabled`，可设为 `low` 回滚）、`COMPANION_SLOW_MODEL`、`COMPANION_SLOW_THINKING_MODE`
- 体验架构配置与回滚（可选，默认均为 `v2`）：`AMARA_PROMPT_MODE`（`v2`/`legacy`）、`AMARA_RHYTHM_MODE`（`v2`/`legacy`）、`AMARA_MEMORY_MODE`（`v2`/`legacy`）、`AMARA_INITIAL_PAUSE_MIN_MS`（默认 `800`）、`AMARA_INITIAL_PAUSE_MAX_MS`（默认 `2500`）
- 语义检索：`EMBEDDING_API_KEY`、`EMBEDDING_BASE_URL`（模型锁死在代码里，不读 `EMBEDDING_MODEL`）
- 支付：`WAFFO_MERCHANT_ID`、`WAFFO_STORE_ID`、`WAFFO_ENVIRONMENT`、`WAFFO_PRIVATE_KEY` 或 `WAFFO_PRIVATE_KEY_BASE64`、`WAFFO_PRODUCT_PLUS_TRIAL` / `WAFFO_PRODUCT_PLUS_MONTHLY` / `WAFFO_PRODUCT_PLUS_YEARLY` / `WAFFO_PRODUCT_PREMIUM_MONTHLY` / `WAFFO_PRODUCT_PREMIUM_YEARLY`
- 调试（可选，默认关闭）：`COMPANION_PROMPT_DEBUG`（`1` 只记录指定账号 / `all` 仅开发环境记录所有人）、`COMPANION_PROMPT_DEBUG_USER_IDS`（不填就用 `ADMIN_USER_IDS`）。记录写入 `companion_prompt_debug`，在 `/admin/prompt-debug` 查看，见 `docs/chat-memory-architecture.md` 第 14 节。
- 定时任务：`CRON_SECRET`（GitHub Actions 调用 `/api/jobs/nightly`）、`NIGHTLY_JOB_TOKEN`（备用令牌）、`LETTER_GENERATION_TOKEN`、`LETTER_AUTO_GENERATE`

## 修改代码后验证
1. `npm test` —— 离线单元测试必须全绿。
2. `npm run build` —— 模拟 Vercel 构建，确认没有类型/导入/预渲染错误。
3. `git status` —— 确认没有把 `.env.local`、`.next` 等本地文件带进提交；推送前先 `git fetch` 看与 `origin/main` 的关系。

## 本机环境（2026-11 配置）
- Git：便携版 `C:\Users\21569\AppData\Local\Programs\MinGit\cmd\git.exe`（已加入用户 PATH）。
- Node：便携版 `C:\Users\21569\AppData\Local\Programs\node`（Node 22 + npm 10，已加入用户 PATH）。
- `.env.local` 目前是占位值，只保证构建/测试能跑；联调前替换成 Vercel 的真实值。
### 8. 旧四层阶段引擎已废除，本节仅留会员边界备忘
（历史条目：旧 `computeStageAdvance` / STAGE_AROUSAL_THRESHOLD / STAGE_DAILY_CAP 已被第 7 节的 Knapp 引擎取代，不要再按 arousal 机械加分改代码；stage_date / stage_day_count 列仍在表里但不再驱动晋升。）
免费账号不限对话次数，使用基础记忆、今天、关于你和一位重要的人；瞬间、梦境、信件和多维记忆分析属于 Plus。extract 同样写入 arousal，并按会员等级限制重要人物和共同瞬间。
