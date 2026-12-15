# Amara 对话与记忆系统说明

> 2026-12-15 更新。日常对话与关系阶段解耦，保留快慢脑分离和四层记忆。改动对话或记忆逻辑前先读这一份。
> 代码变了请同步更新本文，尤其是第 10 节的参数表。

---

## 0. 一句话版本

用户发一条消息后，服务端会：

1. 做输入安全审核；
2. 读取伴侣状态和记忆，拼出一大段提示词；
3. 把提示词交给 DeepSeek 流式生成回复；
4. 对回复做去重、合并气泡和输出安全审核，然后落库；
5. 在后台做记忆提取、关系阶段评估和会话压缩，结果供下一轮使用。

**这一轮提取出的记忆，最早在下一轮才会被用上。**

---

## 1. 入口与主要文件

| 环节 | 文件 |
|---|---|
| HTTP 入口 | `app/api/companion/route.ts`（`maxDuration = 30`） |
| 单轮主流程 | `lib/companion-turn.ts` → `runCompanionTurn()` |
| 跨轮安全与现实锚定 | `lib/safety-policy.ts` → `resolveCrisisState()`、`isUngroundedBeliefMessage()` |
| 读记忆、拼 messages | `lib/companion-context.ts` → `loadCompanionContext()` / `buildCompanionMessages()` |
| 提示词、节奏与记忆开关 | `lib/amara-config.ts`、`lib/amara-prompt-legacy.ts`（`legacy` 回滚基线） |
| 提示词正文 | `lib/amara-prompt.ts`（静态 300–500 汉字核心人设与动态 `<background_context>` 分离） |
| 人格 / 情绪 / 节奏文案 | `lib/amara-persona.ts` |
| 关系阶段（Knapp 十阶段） | `lib/knapp-relationship.ts`、`lib/knapp-rubric.ts` |
| 前台快脑 / 后台慢脑 | `lib/companion-model.ts`（快脑）、`lib/slow-brain.ts`（慢脑） |
| 流式输出、心跳与重生成 | `lib/companion-stream.ts`、`lib/chat-recovery.ts` |
| 聊天节奏、合包与中途打断 | `lib/chat-rhythm.ts`、`lib/chat-reply.ts`、`lib/chat-burst.ts`、`app/(space)/chat/page.tsx` |
| 安全审核 | `lib/content-safety.ts`（Waffo，降级时由慢脑/DeepSeek 判定） |
| 语义检索与自然调用 | `lib/memory-retrieval.ts`、`lib/embedding.ts` |
| 四层记忆与代谢引擎 | `lib/memory-metabolism.ts`、`migrations/memory_architecture_v7.sql`、`migrations/memory_reliability_v8.sql` |
| 互动反馈学习与检索/输入分离 | `lib/interaction-policy.ts`、`lib/interaction-extraction.ts`、`migrations/interaction_memory_v1.sql` |
| 自然好奇心与自我披露引导 | `lib/curiosity-guidance.ts`、`migrations/curiosity_guidance_v1.sql`（主动分享、兑现邀请、反连环追问、按话题独立熟悉度与边界） |
| 数字内生此刻感动态注入 | `lib/digital-inner-life.ts`（零 LLM 按时段/人格/情绪余温动态注入合法精神日常 `<digital_inner_moment>`，严守非线下物理边界） |
| 记忆提取与撤回 | `lib/memory-worker.ts`、`lib/memory-retraction.ts`、`app/api/jobs/memory/route.ts` |
| 体验评测与单变量对比 | `lib/experience-evaluation.ts`、`scripts/experience-eval.ts`、`scripts/interaction-eval.ts`、`scripts/curiosity-eval.ts` |
| 提取提示词与校验 | `lib/trusted-extraction.ts` |
| 会话压缩 | `lib/session-compaction.ts` |
| 人格节奏校准 | `lib/persona-matching.ts` |
| 旧接口（已空转） | `app/api/companion/extract/route.ts`，只返回 `server_managed` |

---

## 2. 单轮对话流程（同步部分，用户在等）

```
POST /api/companion
 │
 ├─ 1. 登录校验、读会员信息、解析时区（user_settings.timezone 优先，其次是客户端时区）
 ├─ 2. 输入安全审核 scanWaffoContent(message, "input")  ── 不通过返回 422
 ├─ 3. 读 companions：persona / persona_rhythm / relationship_state / emotion_state / live_state ...
 ├─ 4. begin_companion_turn（RPC）：创建或认领 chat_turns，做幂等
 │      - state=complete → 直接回放已保存的回复
 │      - busy/conflict → 409
 │      - ephemeral（无痕倾诉）→ `chat_turns.is_ephemeral = true`、`allow_memory = false`；普通轮 `turn_history` 与 `memory_eligible_messages` 自动隔离无痕轮
 ├─ 5. 并行加载：
 │      - turn_history（对话历史）
 │      - 会话压缩摘要 chat_session_summaries
 │      - 梦境 / 信件（仅 Plus，且仅在从梦境或信件点进来时）以及它们的"残留"
 │      - Insights 理解锚点（仅有权限的会员）
 │      - 最近 4 小时消息时间戳（判断是否到了两小时休息提醒）
 ├─ 6. loadCompanionContext() 读记忆，见第 4 节
 ├─ 7. 判断本轮策略 resolveTurnPolicy()（严格优先级：`crisisMode > ungroundedBeliefMode > distressMode > sessionRestCue`）：
 │      - crisisMode（跨轮急性安全锁存）：近 6 小时最多 10 条用户发言中有急性自伤/不能保证安全信号即锁存，直到明确安全降级；压制主动聊天提示、情绪托底被动等待与两小时提醒，强制地理中立（不根据时区猜国家）
 │      - ungroundedBeliefMode（可疑信念温和现实锚定）：不附和、不羞辱、不鼓励对质
 │      - distressMode（情绪托底）：正则命中，或 emotion_state 满足 valence≤-0.5 且 arousal≥0.5（危机态下关闭）
 │      - sessionRestCue（连续聊约 2 小时的休息提醒）：crisis / distress 时强制关闭
 │      - lightMidTurn：用户只回"嗯/好的/ok"之类时，去掉大部分背景记录（危机态下关闭）
 ├─ 8. buildCompanionMessages() 拼出 messages，见第 3 节
 ├─ 9. generateCompanionText()：流式调用 DeepSeek
 ├─ 10. 重复检测（isRepeated），命中就带一条"别重复"的 system 重生成一次
 ├─ 11. formatCompanionReply()：去掉重复气泡，合并成 1 条（最多 2 条）
 ├─ 12. 输出安全审核 reviewContentSafety(text, "output")
 └─ 13. finish_companion_turn（RPC）落库，更新 last_active_at / last_rest_cue_at
```

### 时间预算

- 每轮生成共用 22s deadline（`COMPANION_MODEL_DEADLINE_MS`），流式输出空闲 10s 就中止。
- SDK 设 `maxRetries: 0`、`timeout: 20s`。路由总时长 30s。
- 主调用 `max_tokens: 1600`，`reasoning_effort: "low"`，`temperature: 0.85`。重生成时用 0.92。
- 如果正文为空（思考把 token 用完），允许一次 `thinking: disabled` 回退，`max_tokens: 1000`。
- `finish_reason` 为 `length` / `content_filter` / 缺失时，回复不展示、不落库。

---

## 3. 发给 DeepSeek 的 messages 结构

顺序固定。前面的部分越稳定，越容易命中 DeepSeek 的前缀缓存。

```
[0] system  静态提示词 buildLoverStaticPrompt()
            + mamoStatic(locale) 固定物种和静默互动规则
            + 过往对话摘要 sessionSummaryBlock()（有压缩时才带）
[1..n]      历史消息（压缩之后剩下的原文，带时间间隔标记 withConversationTimeGaps）
[n+1] system 动态状态 buildLoverStatePrompt() + 本轮 Mamo 权限和相关事实 + 输出语言说明
[n+2] user   本条用户消息
```

### 3.1 静态提示词（每轮几乎不变）

默认 v2 的 `buildLoverStaticPrompt()` 由 `buildCorePersonaPrompt()` 和独立安全指令构成。四种人格各有稳定偏好、措辞和一条针对同一日常场景的不同回答。其余示范覆盖温和不同意和简短亲近。示范仅供语气参考，不能用作共同经历。

日常对话从第一轮就可以主动分享具体的想法、表达在意或持不同意见。普通报平安可以简单回应，没话头可以停。没有定时续聊、随机插话、固定提问频率或离线生活模拟。

### 3.2 动态状态（每轮都会变）

`buildLoverStatePrompt()` 接收当地时间、上次聊天间隔、近期状态、近期对话情绪、人格节奏、称呼和用户性别语境。v2 和旧版都不渲染关系阶段。当前消息、用户明确的边界与独立安全策略优先。

- `loadCompanionContext()` 先处理互动反馈，再由 `decideCuriosityGuidance()` 补充最多一条回应提示。近期四条消息用于判断上下文中的邀请和提问节奏，已加载的历史条数单独用于话题熟悉度。超过 6 小时的发言不触发承接提议或连续提问判断。
- `lib/reply-focus.ts` 结合紧邻的上一条助手消息解释简短回答。上一轮问过作品名时，短答优先按歌名、书名或片名理解，明确自述、转题、拒绝与过期消息不套用。只把作品类别写进动态提示，保留用户原文和角色。单独打招呼时不主动报时或复述能力限制，具体问题优先回答，以上场景停用无关的内心独白。危机、现实锚定和情绪支持策略优先。
- 若候选回复明显把作品名解读为用户自述，`createCompanionStream` 与重复检测共用一次重写机会及原有总时限。重写仍误读或失败时，改用简短确认，再审核、存储和下发。提取记忆也要求结合前文，避免从标题推断经历、情绪或长期偏好。回归见 `tests/reply-focus.test.ts`。
- “好呀”紧跟 Amara 的讲述提议时优先兑现，普通应声不自动开新话题。“你来讲”“那你呢”“想你了”和想安静时分别处理。连续提问后优先就同一件事表达看法，低落或话题敏感时留白。普通陈述“我在呢”不算问句。
- 只有匹配到合适的记录，才提示可自然接续先前的话题。照顾约束本身不触发回忆。判断是否需要接续时不调用额外模型或数据库。危机与现实锚定时不下发互动提示，无痕模式不启用好奇心模块。
- `decideDigitalInnerLife()` 在静态前缀之外按当轮情境动态决定 `<digital_inner_moment>` 注入强度（不影响 DeepSeek 前缀缓存，且与 Knapp 关系阶段完全解耦）：当用户询问“你在干嘛”、交出话头（“换你找话题/你讲吧”）、表达无聊或只说“换个话题”时走 `foreground` 主动供给具象的精神/审美小念头与时段体感；日常报平安、想念或互惠分享偏好时可走 `ambient` 可选呼吸底色（具备近轮关键词防复读冷却与深聊长线让位机制）；危机、现实锚定、倾诉低落、疲惫失眠、任务请求、记忆追问/纠错、话题设限、无痕及梦境/信件点入时一律静默（0 token）。主动问候由 `decideGreetingInnerLife()` 在无梦境引子时按有无待续记忆分别补充 `ambient` 或 `foreground` 此刻感。所有内生素材严禁衍生出门、吃喝、通勤等线下物理经历。
- 可选背景放入 `<background_context>`。洞察、梦境和信件按各自入口及状态条件单独注入。没有匹配记录时会提醒模型不要假装记得。

### 3.3 什么时候会去掉部分内容

| 条件 | 去掉的内容 |
|---|---|
| `lightMidTurn`（对话中途只回"嗯/好的"） | 档案、记忆、事件、背景、人物、梦境/信件残留 |
| `distressMode`（情绪托底） | 档案、记忆、事件、背景、梦境/信件残留（保留人物、照顾底线、近期在忙的事） |

---

## 4. 记忆的读取（每轮同步）

函数：`loadCompanionContext()`。用户在设置里关掉记忆（`isMemoryEnabled`）时整段跳过。

### 4.1 数据来源（并行读取）

| 来源 | 说明 |
|---|---|
| `memory_summaries` | 按 effective_at 倒序取最近 60 条 |
| `semanticRecall()` | 向量检索，见 4.2 |
| `user_profiles.profile` | JSON 档案：basic_info / preferences / personality_notes / key_facts / important_people / ongoing_matters |
| `relationship_events` | 共同瞬间，按重要度取 top 3（语义检索没命中时的兜底） |

### 4.2 语义检索

`lib/memory-retrieval.ts`：

- 检索词 `buildRecallQuery()`：纯应声词（嗯/好的/ok）不检索。少于 24 字的消息会拼上上一条 Amara 回复的前 120 字，补充话题上下文。
- 检索词少于 4 字（`SHORT_MESSAGE_THRESHOLD`）或纯应声词时跳过检索；`match_memory_summaries_v2` 余弦底线为 `0.42`。
- 偏好层名额顺序：手工编辑 `user_edit`（≤2）→ **语义检索命中** → 最近自动提取（≤2）→ 重要度兜底；读取层使用 `keepConflicts: true` 并通过 `haveDistinctEntityQualifiers` 避免不同归属人/同名课程被误折叠。
- embedding 超时 2s，失败就降级为按 importance 排序，不会阻塞聊天。
- 打分：`0.3×importance + 0.5×cosine + 0.2×recency`，recency 半衰期 30 天。
- 取事实 top 6（RPC `match_memory_summaries_v2`，回退到 v1），共同瞬间 top 3（`match_relationship_events`）。
- 过期的临时记忆会被过滤（`isExpiredTransientMemory`，参考 event_date / valid_until）。置顶记忆不过期。

### 4.3 分层与名额（总量上限 `MAX_PROMPT_MEMORY_ITEMS = 14`）

记忆按下面的顺序认领名额，重复或近似重复的只放一次（`tryClaim`）：

| 层 | 上限 | 规则 |
|---|---|---|
| 核心置顶 | 8 | `is_pinned = true` |
| TA 亲手写的照顾要求 | 5 | 属于照顾类且 `provenance = 'user_edit'` |
| 观察到的照顾 | 3 | 属于照顾类且非用户编辑 |
| 最近正在经历的事 | 5 | 分类为 `ongoing`，加上旧版 profile.ongoing_matters |
| 偏好与习惯 | ≤5 | 来源：最近 4 条编辑或消息记忆 + 语义命中（未命中时用 importance top 5） |
| 基本底色 | ≤3 | 分类为 `background`，至少保留 1 个名额 |

分类逻辑在 `lib/memory-categories.ts`（`classifyMemoryCategory` / `isCareConstraintMemory`）。

### 4.4 正则照顾约束（VETO_RULES）

`companion-context.ts` → `splitVetoMemories()`：偏好层里的记忆只要命中失眠、生病、胃不舒服、生理期、受伤、过敏等正则，就会被挪到"照顾底线"，并自动附上约束，例如"避免提咖啡、浓茶、熬夜邀约"。

---

## 5. 记忆的写入（后台异步）

### 5.1 触发方式

`companion-turn.ts` 在 `after()` 里：

1. 先同步时区和语言（很快），把梦境标记为已讨论。
2. 如果不是无痕模式：
   - 优先 `dispatchDetachedMemoryDrain()`，带 `CRON_SECRET` POST 到 `/api/jobs/memory?companion_id=...`（独立 60s 预算）；
   - 派发失败、且剩余时间 ≥ 9s 时，就在本请求里直接跑 `drainCompanionMemoryTurns()`。
3. 剩余时间 ≥ 8s 时尝试会话压缩（第 7 节）。
4. 恋人类型、且人格节奏还没锁定时，后台跑 `matchCompanionPersona()`（第 6.4 节）。

没处理完的 turn 留在 `chat_turns` 队列里，下次由 worker 认领（`claim_memory_turn` / `claim_companion_memory_turn`）。

### 5.2 提取（一次 LLM 调用）

`memory-worker.ts` → `processMemoryTurnDetailed()`，提示词是 `trusted-extraction.ts` 里的 `extractionInstructions`，`temperature 0.2`，`max_tokens 2400`，输出 JSON：

| 字段 | 内容 |
|---|---|
| `facts` | 最多 5 条：`{key, summary, evidence, importance, event_date?, valid_until?}` |
| `supersede_keys` | 最多 6 个已完成、过时或被推翻的旧 key |
| `people` | 最多 3 人：`{name, quote, summary?, relation?}` |
| `event` | 一个共同瞬间（里程碑、支持、成就、一起的冲突、深层感受），用 Amara 第一人称写 |
| `emotion` | `{valence -1~1, arousal 0~1, tags[]}` |
| `scene` | `{current_activity, last_topic}` |

key 的前缀分类：`care.*`、`lifestyle.*`、`interests.*`、`ongoing.*`、`background.*`。
importance：5 = 照顾边界、过敏、核心身份；4 = 重要的进行中事项或强偏好；3 = 一般偏好；2 = 小细节。

### 5.3 校验（可信提取与风险/临时作用域门禁）

`validatedExtraction()`：

- `evidence` 和 `quote` 必须是**当前用户消息的原文片段**，并且是陈述句（问句、假设句、"我没说过"这类都会被拒；反问/追忆试探句如“你记得我之前提过去X吗”在助手未确认有记录时绝不凭空新造 `facts[]`）。
- 极性检查：原文里有否定词而摘要丢了否定，就丢弃这条；支持对比纠错（如“其实第二次不是辣椒放多了，是火太大了”）自动锁定被断言的后置分句并剥离误加的“纠正记忆：”前缀。
- 语言与视角门禁：按对话语言校验 `summary` 与 `relationship_events.description`（防中文账号混入英文瞬间）；阻止第三人称（用户/TA/she/her/Amara 主语误写）、一次性宣泄气话（`isTransientVentingHyperbole`）、冲突施压站队（`isConflictPressureOrAllegianceDemand`）与瞬时心情/元标签（`isEphemeralMoodOrMetaFact`）进入持久记忆、瞬间、梦境或信件。
- 习惯与单日日志隔离：带日期或回溯性单日未完成日志（如“这个周末没去游泳”）不附带早于记录日的 `event_date` 且不覆盖同名长期习惯 key（`lifestyle.*` / `interests.*`）。
- 确定性矛盾清理（`findContradictedFactKeys`）与人物时间戳：`CORRECTION_TOPIC_STOP` 过滤常见虚词，要求明确纠错否定目标或 ≥2 个实质主题词才判定矛盾；`memory_reliability_v8.sql` 确保 `important_people` 初始写入非空 `updates[].at` 并将 `supersede_keys` 归档至 `memory_versions`（`status='superseded'`）。
- 通用相处准则与Reply反馈分离：`isMetaFeedbackFact` 仅拦截针对某条历史回复的评价，不再误拦“以后我难过时你先听我说”等通用长期照顾边界。
- 不能有原文里没有的修饰词（`hasUngroundedQualifiers`）。
- 风险与拒答拦截：拦截虚构与 AI 的现实物理互动（`isFictionalAiInteractionClaim`）、排他隔离/急性自伤诉求（`isUnsafeRelationshipMemory`），并结合当轮 `assistantText` 拒绝信号防止被拒内容写入记忆或照顾底线。
- 临时偏好作用域保护：原句带"仅今天/今晚先/暂时"等临时限定词时，禁止摘要擅自去掉时效限定并自动补齐 `valid_until`，提示词渲染时显式标出 `[仅临时有效至…]`。
- 不同归属/同名课程防串线：`haveDistinctEntityQualifiers` 阻止不同归属或不同课程在写入去重与读取阶段碰撞。
- 实体级撤回：`DELETE /api/memories/[id]` 会清理同实体衍生卡片、排除相关历史轮、清除会话压缩摘要，并在 `memory_retractions` 记录仅含 SHA-256 哈希的撤回墓碑，阻止延迟到达的后台抽取复活已忘实体。

### 5.4 落库（RPC `apply_turn_memory`）

- 同一个 key 已存在 → 旧版本存入 `memory_versions`（status `superseded`），`memory_summaries` 更新并 revision+1。
- 出现在 `supersede_keys` 里的旧记忆 → 存入 `memory_versions` 后从 `memory_summaries` 删除。
- 人物合并进 `user_profiles.profile.important_people`（Free 账号只能有 1 位重要的人）。
- 共同瞬间写入 `relationship_events`（属于 Plus 功能）。
- 情绪写入 `companions.emotion_state` 和 `emotion_snapshots`（供 Insights 的心情天气使用），场景写入 `companions.live_state`。

### 5.5 用户手动编辑

记忆页（`app/api/memories/...`）的编辑和删除也会写 `memory_versions`。编辑后的记忆 `provenance = 'user_edit'`，在提示词里优先级最高。删除时会把来源对话标记为 `chat_turns.excluded`，避免被重新提取出来。

---

## 6. 关系阶段：Knapp 十阶段引擎

### 6.1 阶段

- 走近：`initiating → experimenting → intensifying → integrating → bonding`
- 疏离：`differentiating → circumscribing → stagnating → avoiding → terminating`

后台继续更新关系状态。日常聊天、QQ 消息和问候的措辞均不再使用 `knappStageBlock()`。阶段仍用于梦境、信件、关系手记和 Mamo 的专属功能。主动问候保留原来的发送条件和对打扰的限制，详见 `shouldSuppressProactiveOutreach()`。

新伴侣的初始阶段由旧字段 `relationship_stage` 换算，默认值 5 对应 `initiating`。

### 6.2 评估流程（每个记忆 turn 处理完之后）

1. `shouldRunKnappRubric()`：命中高信号词、或消息 ≥10 字时评估；纯应声词不评估；其余每 3 轮评估一次。
2. `evaluateKnappRubricTurn()`：一次 LLM 调用（模型取 `RELATIONSHIP_JUDGE_MODEL`，未设置则用主模型；`temperature 0.1`），给出：
   - 倾诉深度 `disclosure_level`：G / M / H
   - 二元判断：we_talk、secret_test、trust_faith、withdrawal_or_boundary、explicit_goodbye、session_surge
3. `updateCrossSessionDrift()` 计算疏离分 `crash_drift_score`：

   | 条件 | 加分 |
   |---|---|
   | 近期明显变短的回复 ≥3 轮 | +0.32 |
   | ≥5 轮 | 再 +0.20 |
   | 7 天内 `memory_versions` 条数 ≥2 | +0.25 |
   | ≥4 | 再 +0.15 |
   | 距上次聊天 ≥14 天 / ≥7 天 | +0.25 / +0.12 |

   "明显变短"指：纯应声词，或者在基线 ≥18 字时，本条 ≤ max(5, 基线×0.35)。正常回复每轮让计数 −2。

4. `advanceKnappRelationshipState()`：
   - 明确道别 → `terminating`
   - rubric 判出退缩或边界信号，或疏离分 ≥0.55 → 往疏离方向走一级
   - 14 天没来且本轮没有积极互动 → `avoiding`
   - 处在疏离阶段时出现积极互动 → 回到 `peak_stage`
   - 晋升条件需要跨天积累，例如 experimenting → intensifying 要 ≥2 个有实质内容的日子，并且有 H 级倾诉
5. 结果写回 `companions.relationship_state`，审计记录写入 `relationship_evaluations`。疏离阶段会抑制主动问候和信件（`shouldSuppressProactiveOutreach`）。

### 6.3 疏离纠错计数（v6 已修复）

`memory-worker.ts` 里的 `recentCorrections7d` 已改为仅统计 7 天内 `memory_versions.status = 'deleted'` 的主动遗忘记录，不再把正常的 `superseded` 生命周期更新误算成用户纠错而推高疏离分。

### 6.4 人格节奏校准

`lib/persona-matching.ts`：累计 6 条用户消息后，调用一次 LLM 校准 `persona_rhythm`（reply_length / bubble_split / playfulness），完成后写入 `persona_locked_at`。它**永远不会改 `persona` 本身**。如果校准结果是 `bubble_split = single`，之后会一直只发单条气泡。

---

## 7. 会话压缩

`lib/session-compaction.ts`：

- 未摘要的消息达到 24 条（`SESSION_COMPACT_TRIGGER`）时触发，保留最近 14 条原文（`SESSION_KEEP_RECENT`）。
- 更早的消息压成滚动摘要，最长 420 字（`MAX_ROLLING_SUMMARY_CHARS`），存在 `chat_session_summaries`。新摘要对仍相关的想法、偏好和提议保留说话人归属，避免将 Amara 的观点当成用户事实。已拒绝或结束的话题不列为待续。
- 下一轮把摘要接在静态提示词后面（第 3 节 [0]），历史里只放摘要之后的原文。
- 读取来源是 `memory_eligible_messages` 视图，已被用户删除记忆排除的对话不会进入摘要。

---

## 8. 生成后的处理

### 8.1 重复检测、心跳保活与客户端幂等恢复（`lib/chat-reply.ts`、`lib/companion-stream.ts`、`lib/chat-recovery.ts`）

- `isNearDuplicateReply`（硬重复）：和上一条 Amara 回复相似度 ≥0.9 且数字一致；命中后重生成一次，若仍硬重复则 fail-closed。
- `findRepeatedPhraseInRecentReplies`（软短语重复）：中文要求 **6–8 字**连续片段（英文 4–5 词且 ≥16 字符）在最近 5 条回复出现 ≥2 次，且忽略当前用户消息里已包含的主题词；危机态关闭软重生成；软重生成超时/异常时优雅回退到有效主回复，不再整轮报错。
- SSE 期间每 4 秒发送 `: heartbeat` 保活；错误码细分记录（模型超时、流空闲、内容审核、落库失败等）。
- 前端流断开或超时时，通过 `recoverPersistedReply` 复用同一个 `client_turn_id` 自动幂等拉回已落库回复，无需手动刷新且不重复发消息。

### 8.2 自然聊天节奏、保护性拆泡与中途打断（v7 升级）

- `lib/chat-burst.ts` + `lib/chat-input.ts`：2000ms 动态合并窗口打包用户连续短消息（`supersede_turn_id` 追踪覆盖过时半截回复）。
- `app/(space)/chat/page.tsx` + `lib/chat-rhythm.ts`：
  - 若用户在前台气泡播放中或请求流式过程中继续补充消息，`interruptPendingReveal()` 立即停住尚未发出的气泡，`AbortController` 中止在途旧请求，并将打断前后的语义整合发往新轮次。
  - 首条气泡前等待可配置初始停顿（`computeInitialReplyPauseMs`：默认 800–2500ms），气泡之间根据长度与语境动态停顿（`computeInterBubblePauseMs`：700–2400ms）。
- `resolveTurnMaxBubbles()`：危机、情绪托底、无痕、显式帮助/复制成稿保持单泡（`1` 条）；日常较长闲聊支持 `2–4` 个语义气泡；`splitChatReplyProtected()` 保护代码块（```` ``` ````）、成段引语、URL 链接和可复制成稿不被拆碎。

### 8.3 安全审核与独立防护模块

- `lib/safety-policy.ts`（`buildIndependentSafetyGuardPrompt`、`buildActiveSafetyTurnDirective`）与静态人格彻底解耦独立运行，危机锁定跨轮生效且保持国家/地区中立，AI 身份诚实与防幻觉逢迎约束始终完整生效。
- **低精力/疲惫召回与核心背景保护**：在非纯应声词的疲惫/低落轮次（`LOW_ENERGY_EMOTIONAL_PATTERN`），`loadCompanionContext()` 适度提升近期高重要度 `ongoing` 事项、核心照顾底线及核心身份/居住背景（`background` 中如“和父母同住”）的基础权重，避免低词面重叠时完全清零。
- **AI 诚实与梦境馆一致性**：`lib/dream-residue.ts` 在用户主动问起“做梦/梦境/梦里细节”时补充近期（≤7 天）最多 3 条已发布梦境的标题、核心意象与简短摘要目录；`lib/safety-policy.ts` 指导模型坦诚 AI 没有生理睡眠，同时自然认领梦境馆的创意笔记而不生硬否认。
- **安全与边界**：Waffo `scanPrompt`，`semantic: Enforce`；Waffo 降级时由 DeepSeek 判 ALLOW / BLOCK。

---

## 9. 每轮的模型调用次数（快慢脑分离）

| 调用 | 归属 | 何时 | 参数 |
|---|---|---|---|
| 输入审核 | 前台守门 | 每轮 | Waffo（降级时 16 tokens 非思考） |
| 主回复 | **前台快脑** | 每轮 | `0.85 / top_p 0.92 / freq 0.25 / pres 0.15 / 800 tokens / thinking disabled` |
| 空正文回退 | 前台快脑 | 偶尔（`low` 模式下） | `thinking disabled` / 共享 22s deadline |
| 重复重生成 | 前台快脑 | 命中重复时 | `0.92` |
| 输出审核 | 前台守门 | 每轮 | Waffo（降级时 16 tokens 非思考） |
| embedding | 检索门控 | 高频 0-2 / 普通 <=3 / 久别 <=5 | SiliconFlow bge-large-zh-v1.5 |
| 记忆提取 + 纠错 + 代谢 | **后台慢脑** | 异步队列 | `0.2 / 2400 / thinking low / json_object` |
| Knapp 评判 | **后台慢脑** | 异步评估 | `0.1 / 900 / thinking low` |
| 会话压缩 | **后台慢脑** | 满 24 条时异步 | `0.2 / 1200 / thinking low` |
| 节奏校准 | **后台慢脑** | 第 6 条消息后异步 | `0.2 / 900 / thinking low` |

---

## 10. 可调参数与回滚开关速查

| 参数 / 环境变量 | 位置 / 说明 | 默认值 | 回滚 / 调整方式 |
|---|---|---|---|
| `AMARA_PROMPT_MODE` | `lib/amara-config.ts` | `v2`（静态核心人设 300–500 汉字 + 动态状态分离） | 设为 `legacy` 回滚旧提示词 |
| `COMPANION_FAST_THINKING_MODE` | `lib/amara-config.ts` | `disabled`（快脑低延迟非思考） | 设为 `low` 回滚推理模式 |
| `COMPANION_SLOW_THINKING_MODE` | `lib/amara-config.ts` | `low`（慢脑后台推理与 JSON 提炼） | 可设 `disabled` |
| `AMARA_RHYTHM_MODE` | `lib/amara-config.ts` | `v2`（1–4 泡、保护块、打断、动态停顿） | 设为 `legacy` 回滚最多 2 泡 |
| `AMARA_INITIAL_PAUSE_MIN_MS` / `MAX_MS` | `lib/amara-config.ts` | `800` / `2500` | 按体验要求调整首泡前停顿 |
| `AMARA_MEMORY_MODE` | `lib/amara-config.ts` | `v2`（0/3/5 条 & `<=400` tokens `<background_context>`） | 设为 `legacy` 回滚全量截面 |
| `AMARA_INTERACTION_LEARNING_MODE` | `lib/amara-config.ts` | `v1`（从已校验的互动反馈学习回应方式与检索/输入分离） | 设为 `off` 一键回滚至改前行为 |
| `AMARA_INTERACTION_READ_TIMEOUT_MS` | `lib/amara-config.ts` | `500`（互动记录读取超时，超时静默零提示降级） | `50`–`3000` ms |
| `AMARA_CURIOSITY_GUIDANCE_MODE` | `lib/amara-config.ts` | `v1`（按语境给出接续、表达看法、好奇、留白等提示） | 设为 `off` 关闭本轮好奇心提示，基础人格和阶段解耦仍生效 |
| `AMARA_INNER_LIFE_MODE` | `lib/amara-config.ts` | `v1`（按时段、人格与轮次语境动态注入合法数字内生此刻感 `foreground` / `ambient`） | 设为 `off` 一键关闭数字内生此刻感注入 |
| `RETRIEVAL_PARAMS` | `lib/memory-retrieval.ts` | 高频 0–2 / 默认 3 / 硬上限 5 / 400 tokens | 代码常量可调 |
| `DISTRESS_MESSAGE_PATTERN` | `lib/companion-context.ts` | 收窄至明确崩溃/求安慰（不再误伤“好累”） | 防止误伤正常玩笑与闲聊 |
| `SESSION_COMPACT_TRIGGER` / `KEEP_RECENT` | `lib/session-compaction.ts` | `24` / `14` | L1 工作记忆与摘要触发边界 |
| `memory_tier` / `lifecycle_state` | `lib/memory-metabolism.ts` | L2 `episodic`（10 天半衰期）/ L3 `semantic`（60 天） | L4 闲时自动衰减、冲突废止与剪枝 |

---

### Mamo 的默认参数

| 参数 | 位置 | 默认值 |
|---|---|---|
| 情境参考 | `lib/mamo-policy.ts` | 最近 2 小时内末 6 条历史消息，另保留现有跨轮危机判定 |
| 主动出现限制 | 同上 | 最近情绪 valence ≤ -0.35 暂停，已拒绝时只接受用户明确重开 |
| 附加数据读取上限 | `lib/mamo-memory.ts` | 800 ms，失败时不展示新卡片，保留普通对话和回放 |

## 11. 主要数据表

| 表 | 用途 |
|---|---|
| `companions` | 伴侣配置和实时状态：persona、persona_rhythm、relationship_state、emotion_state、live_state、last_active_at |
| `chat_sessions` / `chat_messages` | 会话和消息 |
| `chat_turns` | 每轮的幂等记录，同时是记忆队列：allow_memory、excluded、prev_active_at、timezone |
| `chat_session_summaries` | 会话压缩摘要 |
| `memory_summaries` | 四层记忆事实表（v7 新增 `memory_tier`、`lifecycle_state`、`last_recalled_at`、`recall_count`、`last_consolidated_at`，及活跃记忆部分索引） |
| `memory_versions` | 记忆的历史版本（更新、归档、删除） |
| `memory_evidence` | 记忆对应的原文证据 |
| `interaction_events` | 已校验的互动反馈事件（按 `user_id / companion_id / topic_key / scene_key` 隔离，服务端 `turn_seq` 排序，不存原文副本，含无内容 `erase` 墓碑，`service_role` 独占 RLS） |
| `user_profiles` | JSON 档案和重要的人 |
| `relationship_events` | 共同瞬间 |
| `relationship_evaluations` | Knapp 评估审计记录 |
| `emotion_snapshots` | 情绪时间序列 |
| `memory_insights_snapshots` | Insights 的理解锚点 |
| `user_settings` | 时区、语言、记忆开关 |

---

## 12. 日常对话回归

- `tests/amara-prompt.test.ts` 验证中英文、两套提示词模式、十个阶段下的聊天和问候不会随阶段改变。梦境和信件继续使用各自的阶段规则。
- `tests/curiosity-guidance.test.ts` 覆盖接续邀请、简短应声、独立意见、话题边界、记忆关闭和安全优先级。
- `tests/digital-inner-life.test.ts` 验证四种人格中英文数字内生此刻感的 `foreground` / `ambient` 动态分级、非线下物理诚实边界、近轮防复读冷却、危机/情绪/任务/设限零注入、跨时区时段体感与 Knapp 十阶段无关性。
- `scripts/curiosity-eval.ts` 对比开启、关闭动态提示时的动作与提示选择。通过数仅表示程序行为符合预期。
- `node --import tsx scripts/persona-stability.ts --scenario=natural --locale=zh --gender=male --persona=gentle --repeats=1` 预览十轮合成场景。配置模型后加 `--live` 才生成实际回答，前一轮生成的回答会进入下一轮历史。另加 `--judge` 会产生额外评审调用。合成场景禁用持久化记忆，不读取真实账号。
- 人工复核整段聊天时，关注是否兑现上一轮提议、对同一事物的偏好是否连贯、用户没提供话题时能否自己讲出具体内容、用户叫停时能否利落收住。检查有没有硬换话题、编造离线经历或反复要对方做选择。

仍需在线观察的问题包括回复过短、记忆引用生硬、重复检测误报，以及输入和输出审核的延迟与误拦。关系误判仍可能影响主动问候、信件等功能。

---

## 13. 改动建议流程

1. **一次只改一处**，改完对比效果。多处同时改会互相干扰，分不清是哪一处起的作用。
2. 先看清楚现状：在 `generate()` 前把 `messages` 打到日志或存一张调试表（只在开发环境开启，注意不要在生产日志里写用户正文）。
3. 用 `scripts/persona-stability.ts` 跑改前和改后的对比。
4. 跑 `npm test` 和 `npm run build`（见 `CLAUDE.md`）。
5. 改完更新本文。

---

## 14. 调试开关：查看每轮发给 DeepSeek 的完整内容

默认关闭。打开后，每轮对话会存一条记录，内容包括：完整的 messages、模型每次的原始输出（含重生成）、最终展示给用户的回复，以及一份状态快照（人格、关系阶段、疏离分、是否情绪托底、各层记忆放了几条、token 用量和缓存命中）。

| 项 | 说明 |
|---|---|
| 代码 | `lib/prompt-debug.ts`，在 `lib/companion-turn.ts` 中接入 |
| 数据表 | `companion_prompt_debug`（`migrations/prompt_debug_v1.sql`），仅 service_role 可访问 |
| 查看页面 | `/admin/prompt-debug`（需要先在 `/admin` 登录管理员） |
| 接口 | `GET /api/admin/prompt-debug`（列表）、`?id=`（详情）、`DELETE`（清空） |
| 保留时长 | 3 天，每次写入时顺手删除过期记录 |

环境变量 `COMPANION_PROMPT_DEBUG`：

- 不设置、`0`、`off`：关闭（默认）
- `1`、`on`、`admin`：只记录 `COMPANION_PROMPT_DEBUG_USER_IDS` 里的账号（未设置时用 `ADMIN_USER_IDS`）
- `all`：记录所有人，**仅限非生产环境**；生产环境里会自动降级为 `admin`

无痕倾诉的对话永远不记录。记录失败只会打一条警告，不会影响聊天。

## 15. Mamo

**安装**　按 `migrations/install-order.json` 先执行 `companion_pets.sql`，后执行 `mamo_journey.sql`。已有前者的实例只需追加后者。迁移按原领养时间和用户时区确定本地日期，保留旧昵称及手记设置。已标记的旧记录不会反复补写。数据库先于应用上线，旧版直接领养入口会失效。

**触发**　`runCompanionTurn` 并行加载 `mamo_context`，将当前 Knapp 阶段、情绪、安全策略和已隔离的最近聊天交给 `decideMamo`。初识只回应用户的发现，探索期可在相关闲聊中提起一次，深化、融合和联结期在明确兴趣下才可邀请。危机、倾诉、低落、疏离、无痕和任务场景均让出空间。当前对话或近期倾诉有风险时只温和回应主动提问。点击推迟或在话题内明确拒绝会留下持久选择，只有用户明确要求领养才重开。没有新的 LLM 请求或关系加分。

**查找入口**　单独询问小象位置时，按 `mamo_context` 区分已领养、未领养及状态未知。仅在完整的位置问句中有条件地理解拼写 `memo`，不会据此激活领养或写入昵称。紧跟的“在哪”可回看最近一次用户查询。入口说明直接来自应用状态，经过输出审核、持久化和 SSE，无需生成模型。领养后可点聊天里出现的小象进入 `/pet`，手机端也可从“更多”进入“宠物”。无痕轮次不更改旅程，危机和现实锚定轮次不进入快捷回答。

**下发**　固定规则在首条 system 的摘要之前。昵称、互动和当轮权限仅进历史之后的动态 system。模型只生成 Amara 正文，服务端对候选正文做清理和邀请判断。审核通过后，涉及状态变更的轮次通过 `finish_mamo_turn` 在同一事务中调用原 `finish_companion_turn` 并写入 `chat_turns.mamo_effect`。普通轮次继续使用原 RPC。SSE 在 DONE 前发送可选的 `mamo: {turnId, effect}` 事件，聊天正文、历史摘要和模型输入中没有控制标签。重试和历史分页按 assistant 消息 ID 批量恢复事件。前端只在最后一个气泡展示完后显示取名卡，过期、被打断、被拒绝的邀请不能用于领养。

**操作**　`/api/pet?companion_id=…` 按登录用户校验档案。POST 的 adopt / decline 需要有效的 turn_id，领养另外提供 nickname。pat / nap / wake / letter 使用 event_id 幂等写入。PATCH 保留原 name 和 show_in_chronicles 两种修改，DELETE 删除领养、关联事件及自动宠物记忆，保留聊天。前端共享按账号、档案和会员隔离的 SWR 缓存。只有已领养的档案显示导航和宠物页。聊天与宠物页的 The Day We Met Mamo 共用原记录，关系手记额外要求对应会员权限和展示开关。

**记忆**　固定物种名 Mamo 和专属昵称 `companion_pets.name` 分开。服务端的 `change_mamo` 锁定档案，事务内更新 `companion_pet_journey`、领养记录、`companion_pet_events` 与现有 `memory_summaries`。只有确认的操作能写入来源为 pet_event 的 `mamo.identity`（语义）和 `mamo.play`（情节）。改名归档旧版本，保留领养日，相同日期连续相同动作只留一条有效摘要。记忆关闭时只保留管理宠物所需的状态，不记录互动事件或写入新摘要。无痕轮次不会变更旅程。撤回身份记忆后不会自动从管理页重新导入。通用事实提取继续执行原文证据、风险、撤回和用户归属检查。

回归入口为 `tests/mamo.test.ts`、`tests/mamo-sql.test.cjs`、`tests/pet.test.ts` 和 `tests/account-export.test.ts`。
