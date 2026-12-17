# Amara 对话与记忆

2026-12-16 · 本地重建分支 `rebuild/chat-from-zero`

## 一轮对话

网页通过 `app/api/companion/route.ts`、QQ 通过 `lib/qq-amara.ts` 调用 `runCompanionTurn`。网页只接受消息、角色 ID、会话 ID、客户端轮次 ID、无痕标志、界面语言和时区。角色 ID 用于归属校验，时区用于保存设置。

1. 校验登录、限流、输入内容和角色归属，调用 `begin_companion_turn` 认领轮次。相同轮次已完成时回放保存的正文。
2. `lib/companion-context.ts` 的 `loadSessionHistory` 按账号、角色、会话和租约将当前轮次的 `allow_memory` 设为 false。更新失败就停止。只取同一会话、同一无痕模式中时间早于本轮的最近 15 个已完成问答对，跳过已排除、未完成和角色不匹配的记录。
3. `buildCompanionMessages` 组装下表中的消息。它是后续重建对话提示词的入口。
4. `lib/companion-model.ts` 请求生成，`lib/companion-stream.ts` 审核完整正文，调用 `finish_companion_turn` 保存，最后通过 SSE 下发。保留心跳、超时和断线恢复。模型推理过程不下发。
5. 网页按一次发送一条消息处理。请求进行中可以编辑下一条，完成后可以发送。每次回复完整显示，保留原文换行。QQ 仍有平台消息长度限制。

| 顺序 | 内容 |
| --- | --- |
| 一条 system | `lib/safety-policy.ts` 的安全和诚实约束，以及 `lib/chat-persona.ts` 的日常人设。急性风险和现实锚定场景用对应的安全指引替换人设。 |
| 零至十五对 user / assistant | 服务端保存的近期原文，按轮次从早到晚排列。 |
| 一条 user | 本次消息原文。 |

## 日常人设

网页和 QQ 共用一份中英文人设，定义在 `lib/chat-persona.ts`。Amara 成熟、自信、有自己的脾气，偶尔嘴硬或故意逗人。她能说出自己的偏好和理由，与对方有分歧时也愿意听下去。对方谈到难处时先弄清发生了什么。

亲密程度由模型根据最近 15 轮原文和当前消息判断。双方都有意愿时可以主动调情，对方没接、叫停或转入正题时就收住。没有累计好感度、轮次门槛或跨会话保存的关系进度。历史档案里的性格和性别不改变这版聊天人设。

不注入固定台词、时间标记、会话摘要、检索结果、梦境、信件或宠物提示。聊天不传温度、top_p 和重复惩罚，不做相似度重生成、固定场景代答、拆泡、合包或模拟停顿。打开页面不会生成问候和话题推荐。

## 新旧记录的边界

- 网页使用 `lib/chat-session.ts` 为每个账号和档案生成稳定的独立会话 ID。两个标签页同时打开会复用同一个 ID。浏览器不能用请求参数切回其他会话。QQ 使用新的会话标题，按私聊对象或群隔离，`/new` 开新会话。
- `GET /api/companion/thread` 默认只显示当前网页会话。点「查看其他会话记录」可以翻阅以前的记录和其他会话。翻阅不改变发送目标。旧版 `turn_history` 会跨会话查询，聊天不调用它。
- 无痕消息仍保存在聊天记录里。无痕与普通消息不互相进入模型上下文，无痕轮次不写提示词调试记录。
- 新轮次不排队提取长期记忆，不做关系评分、人格校准或会话压缩。历史记忆、档案、手动管理、先前排队的任务和独立的梦境、信件、宠物功能保留。普通聊天原文仍可供原有非聊天功能按设置和权限读取，例如夜间梦境。聊天不读取这些功能的产出。聊天内领养邀请已移除。
- 无新增数据库迁移。项目已有的无痕字段和九参数 `begin_companion_turn` 由 `migrations/safety_memory_v6.sql` 提供。使用旧版数据库时应按已有安装顺序升级。

## 本机试聊

在项目目录执行 `npm run try:amara`，打开 http://127.0.0.1:3217/ 。独立开发服务只监听本机，Ctrl+C 停止。修改 `lib/chat-persona.ts` 后服务自动重启，下一次发送会使用新版人设。重答上一句可比较相同上下文下的不同回复，重新开始可避免旧回复影响新一轮试聊。

- DeepSeek 网页模式可在没配置密钥时使用。输入开场白，复制后粘贴到 DeepSeek 新对话并发送。复制内容包含开场时的安全指引、人设（常规场景）和第一句话。后续上下文和生成参数由网页控制。
- API 直连模式通过本机服务请求官方 DeepSeek 接口。临时输入的密钥只用于本次页面，不写入文件。也可以从本地环境读取对应官方地址的 `OPENAI_API_KEY`。试聊复用中文消息构建、模型配置、15 轮历史截取和流式生成，使用项目的 DeepSeek 审核器检查输入输出，均会消耗 API 额度。
- 记录仅存在当前页面的内存，刷新清空。服务不登录、不访问 Supabase、不写长期记忆，也不会触发信件或梦境。正式的网页和 QQ 路由不提供试聊接口。

## 配置与验证

- 模型取 `COMPANION_FAST_MODEL`、`OPENAI_MODEL` 或默认值 `deepseek-flash`。接口和密钥使用 `OPENAI_BASE_URL`、`OPENAI_API_KEY`。保留 `COMPANION_FAST_THINKING_MODE` 和 `COMPANION_FAST_MAX_TOKENS` 的资源限制。默认非思考模式上限 800 tokens。
- 生成共用 22 秒时限和 10 秒流空闲保护。扩展字段被拒或正文为空时最多回退一次。截断、审核失败或保存失败均不展示候选正文。
- `COMPANION_PROMPT_DEBUG` 默认关闭。设为 `1` 仅对指定账号记录，名单为 `COMPANION_PROMPT_DEBUG_USER_IDS` 或 `ADMIN_USER_IDS`。`all` 只有开发环境才覆盖所有用户。管理员可在 `/admin/prompt-debug` 查看入参和输出。每次记录时清理超过三天的旧调试数据。
- `npm test` 运行离线测试。`tests/amara-prompt.test.ts` 检查模型入参，`tests/companion-context.test.ts` 检查 Supabase 查询范围，`tests/safety-memory-v6.test.cjs` 使用 PGlite 验证保存、回放和队列。运行 `npm run build` 验证类型和生产构建。

## 回退

清空后还未加入新聊天人设的代码版本为 `a26c699`。可单独对比 `lib/companion-context.ts` 和 `lib/chat-persona.ts` 查看第一版人设的接入方式。

本地标签 `amara-before-chat-reset-20261216` 指向 `9aedf28`。查看原架构可执行 `git show amara-before-chat-reset-20261216:docs/chat-memory-architecture.md`。工作区改动保存后，可用 `git switch -c restore/chat-before-reset amara-before-chat-reset-20261216` 从原版继续开发。返回新版本用 `git switch rebuild/chat-from-zero`。

切换代码只恢复程序逻辑。数据库记录与 Git 分开保存。旧版会跨会话读取聊天，若在同一数据库试聊后切回旧代码，试聊内容也可能进入旧版上下文。
