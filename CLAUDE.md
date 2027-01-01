# ai-toolbox 项目构建规则

## 技术栈
- Next.js 15.5.29（App Router）+ React 18 + TypeScript
- Tailwind CSS
- Supabase（Auth + Postgres + pgvector）
- DeepSeek API（OpenAI 兼容接口：五路并行分析与轻量任务用 `deepseek-flash`，第六路最终表达用 `deepseek-v4-pro`）
- Waffo Pancake 订阅支付（Plus / Premium）
- Vercel 部署

## 先读文档
改对话、提示词、记忆或关系阶段的逻辑之前，先读 `docs/chat-memory-architecture.md`，改完同步更新。

## 构建与测试命令
```bash
npm run build   # Vercel 用的生产构建；语法/类型/导入错误会直接导致部署失败
npm test        # node:test + tsx，纯离线单元测试（含 PGlite 真实迁移回归）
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

### 3. 对话重建基线（`amara-voice-v4`）
- 网页和 QQ 统一调用 `lib/companion-turn.ts`，本机 `/lab` 试聊同步复用 `lib/amara-thinking.ts` + `lib/amara-lab.ts` 的「并行五模块 Flash 思考 → 程序整合无指令参考素材 → 第六路 `deepseek-v4-pro` 自主表达」链路（保留外置安全护栏、当前消息和同一会话的最近 15 轮完整问答；主表达链路不再注入旧版行为/问句/倾听约束指令，也不再用 `finishDialogue` 删改问句或截断句数；`lib/chat-persona.ts` 仅作 fallback）。亲密度由模型根据近期对话判断，不使用旧关系评分或采样覆写。
- 启用记忆时，迁移后的 `voice_memory_entries` 以**原文指针和可选向量**分会话保存版本，`voice_memory_jobs` 负责回复后提取与重试。两类对话记忆包括：Amara 自己的 `view`/`interest`/`plan`（`reply` 原文区间）以及 `shared` 共同记忆/私人梗（`user` 或 `reply` 原文区间），采用关键词 + `lib/embedding.ts` 轻量语义混合召回（900ms 静默降级），并在 `/memories` 页面（`GET /api/memories` + `DELETE /api/memories/voice/[id]`）分栏展示与删除。
- 新聊天在保存前关闭旧自动用户事实提取（`allow_memory: false`），普通与无痕会话独立读取。旧任务仍由后台工作进程处理。原版的架构说明和源码可在本地标签 `amara-before-chat-reset-20261216` 查看。

### 4. Embedding 走独立环境变量，失败必须静默降级；模型在代码里锁死
语义检索用 `lib/embedding.ts`（OpenAI 兼容端点，默认硅基流动 SiliconFlow 的 BAAI/bge-large-zh-v1.5，官方无条件免费、1024 维），环境变量是 `EMBEDDING_API_KEY` / `EMBEDDING_BASE_URL`，**不要复用 `OPENAI_BASE_URL`**（那个指向 DeepSeek，没有 embedding 能力）。**embedding 模型不写进环境变量，在代码里锁死**（`DEFAULT_MODEL`，不读 `EMBEDDING_MODEL`）：不同模型的向量空间不同，混进同一列检索就报废，换模型必须连数据库 vector 维度一起换并全量回填。embedding 失败/超时一律返回 null 走降级路径（importance 排序），不能让记忆检索拖垮聊天。

### 5. Companion harness 的统一时间预算
- 每次生成共享一个 22s deadline（`COMPANION_MODEL_DEADLINE_MS`）、流空闲 10s 看门狗（`COMPANION_STREAM_IDLE_TIMEOUT_MS`）；SDK 设 `maxRetries: 0`、`timeout: 20s`。
- **不要在路由里再叠加重试或恢复 SDK 默认重试**：路由 `maxDuration = 30`，叠加重试只会放大平台超时、重复计费和诊断困难。
- 空正文（或只有 reasoning）只允许一次 `thinking: disabled` 回退，且与主调用共享同一 deadline；`finish_reason` 为 `length` / `content_filter` / 缺失时不能当正常回答展示或落库。
- `reasoning_content` 永远不展示、不落库。

### 6. 会员等级是服务端权限边界
- Free：不限次数对话、基础记忆、Today / About You / 一位重要的人；Plus：不限人数的重要的人、Dreams、Letters、Moments（关系手记）；Premium：多维记忆分析（Insights）与核心记忆置顶。对话次数不是付费边界，功能才是。
- 判断统一走 `activeMembershipTier()`（`lib/admin-membership.ts`），服务端必须校验，不能只靠前端隐藏入口。
- 夜间 Dream 任务对 Free 账号直接跳过（`lib/dream-nightly.ts` 会读 `profiles` 会员字段），改夜间逻辑时别绕过这层。

### 7. 聊天与其他功能分离
- 已有档案、Knapp 关系状态和用户记忆仍可供梦境、信件、关系手记等独立功能使用。网页与 QQ 对话不读取这些状态。查看其他会话记录不会切换当前发送目标。
- 无痕倾诉仍保存原始聊天记录，不写入调试记录，普通对话不会读到无痕内容。

## 需要的环境变量（Vercel 后台已配置，本地放 `.env.local`）
- 应用：`NEXT_PUBLIC_SITE_URL`、`NEXT_PUBLIC_SUPABASE_URL`、`NEXT_PUBLIC_SUPABASE_ANON_KEY`
- 服务端：`SUPABASE_SERVICE_ROLE_KEY`（仅服务端 admin 客户端使用，绝不能进入客户端 bundle）
- 管理后台：`ADMIN_EMAILS`、`ADMIN_USER_IDS`（逗号分隔的 /admin 白名单）
- 模型：`OPENAI_API_KEY`、`OPENAI_BASE_URL`、`OPENAI_MODEL`、`COMPANION_ANALYSIS_MODEL`（默认 `deepseek-flash`）、`COMPANION_PRO_MODEL`（默认 `deepseek-v4-pro`）、`COMPANION_PRO_THINKING_MODE`（默认 `disabled`，可设为 `low`）、`AMARA_THINKING_ENABLED`（默认开启，设 `0` 可回退单次调用）、`COMPANION_FAST_THINKING_MODE`、`COMPANION_SLOW_MODEL`、`COMPANION_SLOW_THINKING_MODE`
- 语义检索：`EMBEDDING_API_KEY`、`EMBEDDING_BASE_URL`（模型锁死在代码里，不读 `EMBEDDING_MODEL`）
- 支付：`WAFFO_MERCHANT_ID`、`WAFFO_STORE_ID`、`WAFFO_ENVIRONMENT`、`WAFFO_PRIVATE_KEY` 或 `WAFFO_PRIVATE_KEY_BASE64`、`WAFFO_PRODUCT_PLUS_TRIAL` / `WAFFO_PRODUCT_PLUS_MONTHLY` / `WAFFO_PRODUCT_PLUS_YEARLY` / `WAFFO_PRODUCT_PREMIUM_MONTHLY` / `WAFFO_PRODUCT_PREMIUM_YEARLY`
- 调试（可选，默认关闭）：`COMPANION_PROMPT_DEBUG`（`1` 只记录指定账号 / `all` 仅开发环境记录所有人）、`COMPANION_PROMPT_DEBUG_USER_IDS`（不填就用 `ADMIN_USER_IDS`）。记录写入 `companion_prompt_debug`，在 `/admin/prompt-debug` 查看，见 `docs/chat-memory-architecture.md` 的「配置与验证」。
- 定时任务：`CRON_SECRET`（GitHub Actions 调用 `/api/jobs/nightly`）、`NIGHTLY_JOB_TOKEN`（备用令牌）、`LETTER_GENERATION_TOKEN`、`LETTER_AUTO_GENERATE`

## 修改代码后验证
1. `npm run typecheck` —— 全仓库（含 `tests/`、`scripts/`）严格类型检查必须通过。
2. `npm test` —— 离线单元测试必须全绿。
3. `npm run build` —— 模拟 Vercel 构建，确认没有类型/导入/预渲染错误。
4. `git status` —— 确认没有把 `.env.local`、`.next` 等本地文件带进提交；推送前先 `git fetch` 看与 `origin/main` 的关系。

## 本机环境（2026-11 配置）
- Git：便携版 `C:\Users\21569\AppData\Local\Programs\MinGit\cmd\git.exe`（已加入用户 PATH）。
- Node：便携版 `C:\Users\21569\AppData\Local\Programs\node`（Node 22 + npm 10，已加入用户 PATH）。
- `.env.local` 目前是占位值，只保证构建/测试能跑；联调前替换成 Vercel 的真实值。
### 8. 旧四层阶段引擎已废除，本节仅留会员边界备忘
（历史条目：旧 `computeStageAdvance` / STAGE_AROUSAL_THRESHOLD / STAGE_DAILY_CAP 已被第 7 节的 Knapp 引擎取代，不要再按 arousal 机械加分改代码；stage_date / stage_day_count 列仍在表里但不再驱动晋升。）
免费账号不限对话次数，使用基础记忆、今天、关于你和一位重要的人；不限人数的重要的人、瞬间（关系手记）、梦境和信件属于 Plus；多维记忆分析与核心记忆置顶属于 Premium。
