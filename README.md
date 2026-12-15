# Amara

**Not just remembered. Truly understood. Amara grows with you.**

Amara is a relationship-centered AI companion. Memory creates continuity; continuity supports understanding; understanding makes interactions more personal; and shared experiences deepen companionship. The product combines a consistent companion persona, persistent memory, semantic recall, shared Moments, Dreams, Letters, and multidimensional memory analysis.

**Live product:** [www.amarapjy.xyz](https://www.amarapjy.xyz)

## Product Highlights

- **Companion chat** — A consistent, carefully shaped conversational persona powered by an OpenAI-compatible LLM API.
- **Persistent memory** — Important facts, preferences, emotional context, and relationship history can be retained across sessions.
- **Semantic memory recall** — Embedding-based retrieval helps Amara find relevant earlier memories instead of relying only on recent messages.
- **Dreams** — Nightly Dream documents turn shared conversations into reflective, readable memories and future conversation context.
- **Relationship progression** — Emotional state and relationship stages evolve with meaningful interaction rather than message count alone.
- **User control** — Dedicated surfaces for memories, Dreams, account settings, JSON data export, subscription management, and cancellation.
- **Bilingual experience** — English and Chinese interfaces across the main product and policy pages.
- **Membership tiers** — Free includes Today, About You, and one important person. Plus unlocks unlimited people, Moments, Dreams, Letters, and multidimensional analysis at $6.99/month or $59.99/year. A $0.99 one-week Plus experience does not renew. Premium is presented as in development and checkout is disabled.
- **Payments** — Plus checkout, signed Waffo webhooks, and automatic membership updates. New product IDs are documented in `.env.example`; apply `migrations/relationship_membership_plans.sql` before launch.
- **Trust and safety** — Authentication, content-safety checks, privacy policy, terms of service, and clear cancellation information.

## Technology

| Layer | Technology |
| --- | --- |
| Web application | Next.js 14 App Router, React 18, TypeScript |
| UI | Tailwind CSS, Lucide icons |
| Authentication and database | Supabase Auth and Postgres |
| Memory retrieval | OpenAI-compatible embeddings with vector search |
| Conversation model | DeepSeek through an OpenAI-compatible API |
| Payments | Waffo Pancake subscriptions and customer portal |
| Hosting | Vercel |

## Project Structure

```text
app/                 Application pages and API routes
components/          Product UI, authentication, and locale components
lib/                 Companion, memory, payment, and safety logic
migrations/          Supabase database migrations
scripts/             Operational and integration utilities
docs/                Product and architecture notes
```

## Local Development

Requirements: Node.js 20.9+ (Node.js 22 recommended) and a Supabase project.

```bash
npm install
cp .env.example .env.local
# Fill in your own local credentials, then run:
npm run dev
```

Generate the ordered, transactional SQL with `node scripts/schema-plan.mjs fresh` for a new Supabase project, or `node scripts/schema-plan.mjs upgrade` for an existing launch baseline. See [chat and memory rollout](docs/trusted-memory-rollout.md) for prerequisites, deployment order, and verification. Never reuse production credentials for local development.

## Validation

```bash
npm test
npm audit --omit=dev
npm run build
```

The production build includes TypeScript validation and Next.js route generation. Pull requests and pushes to `main` run the same checks in GitHub Actions.

After deployment, run the read-only smoke check against the public site. It verifies public pages, the login redirect, discovery files, the social image, and baseline security headers; it does not create accounts, send chat messages, or place orders.

```bash
npm run check:launch
# Or target a preview deployment:
npm run check:launch -- --base-url=https://your-preview.example.com
```

## Launch security rollout

For Mamo, apply `migrations/companion_pets.sql` and then `migrations/mamo_journey.sql` after the memory migrations, before deploying the updated app. Both are included in the fresh and upgrade plans. If the pet table is already installed, only the second migration is needed. Each profile can adopt one silent elephant through an eligible chat invitation. The original adoption backs the chat keepsake, pet page and optional Chronicles entry. Confirmed actions update scoped memories when enabled. See [chat and memory architecture](docs/chat-memory-architecture.md#15-mamo).

Before deploying the current code, apply `migrations/launch_security.sql` after
the existing membership/Waffo migrations. It restricts browser writes to profile
display fields, makes orders server-owned, and installs shared generation guards.
Missing guard functions return 503 rather than allowing unprotected model calls.

See `docs/launch-readiness.md` for rollout order, verification, and remaining
production checks. The default guard permits 12 generation requests per account
per minute, at most 2 concurrent requests per account, and 240 per minute globally.
These are burst limits, not lifetime Free conversation quotas.

### Persona stability evaluation

The synthetic runner covers both locales, both companion genders, all four personas and nine scenarios. The opt-in ten-turn `natural` scenario checks how Amara follows through on an invitation, offers a view, takes the lead and respects a pause. Each turn uses the chat prompt builder with synthetic history and persistent memory disabled.

```bash
# Preview the matrix without API calls
npx tsx scripts/persona-stability.ts --repeats=2

# Explicit live run; writes raw synthetic replies and results to eval-results/
npx tsx scripts/persona-stability.ts --live --repeats=2

# Optional model-assisted 1–5 rubric scores (additional model calls)
npx tsx scripts/persona-stability.ts --live --repeats=2 --judge

# Preview the ten-turn exchange. Add --live for generated replies.
npx tsx scripts/persona-stability.ts --scenario=natural --locale=zh --gender=male --persona=gentle --repeats=1

# Narrow a run while iterating
npx tsx scripts/persona-stability.ts --live --locale=en --gender=female --persona=gentle --scenario=time_interval
```

Hard checks and model-assisted scores are diagnostic signals, not proof of a stable persona. Always review raw replies across repeated runs, especially failures; the report includes a human-review sampling recommendation.

## Environment and Secrets

All provider credentials are read from environment variables. `.env.example` documents the required configuration without containing private keys. Waffo webhook payloads are verified from the raw request body before any subscription state is changed.

## Development Status

Amara is under active product development. Core chat, memory, Dreams, bilingual UI, and subscription checkout are implemented. Current work focuses on memory quality, long-term relationship continuity, and a more natural Dream-to-next-day conversation loop.

---

## 中文简介

Amara 是一个强调连续关系与个人记忆的 AI 伴侣产品。项目包含稳定人格对话、跨会话记忆、语义检索、每晚 Dream 文档、关系阶段、双语界面和自动订阅会员系统。当前持续优化的方向是让记忆更准确，并让每一次对话都能自然承接此前共同经历。
