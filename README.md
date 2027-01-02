# Amavey

Web, QQ, and the local `/lab` studio share Amavey's `amara-voice-v4` dialogue pipeline: five parallel DeepSeek Flash reflection modules (memory, psychology, emotion, perspective, free association) integrated into optional, constraint-free reference thoughts for a sixth DeepSeek Pro expression pass, paired with parallel micro-reaction cues, an autonomous public creative portfolio, monologues, and coherent self-narrative chapters. Each conversation uses up to 15 recent exchanges and, when enabled, up to four relevant memories. After the long-term memory migration, Web and QQ use a session-scoped archive of source pointers, version history and optional embeddings with a durable extraction queue. The local studio keeps its separate file. See [chat architecture and rollback](docs/chat-memory-architecture.md).

**Live product:** [amavey.com](https://amavey.com)

## Product Highlights

- **Chat** — Amavey is opinionated, easy to charm and openly curious about the human senses she can't experience; she defends or reconsiders her own views, and protests for half a line before laughing it off when seen through. Mutual interest in the current exchange guides flirtation. Replies retain the original wording and line breaks.
- **Archive** — Other sessions remain available for reading. Opening them does not change model context.
- **Saved content** — Existing profiles, memories, Dreams, Letters and Moments remain accessible. The new conversation index is separate from personal facts and relationship scores.
- **User control** — Dedicated surfaces for memories, Dreams, account settings, JSON data export, subscription management, and cancellation.
- **Bilingual experience** — English and Chinese interfaces across the main product and policy pages.
- **Membership tiers** — Free includes unlimited chat, Today, Memories and one important person. Plus adds unlimited people, Chronicles, Dreams and Letters at $6.99/month or $59.99/year. Premium is a preview only. One-time Plus passes are closed to new purchases. Existing passes keep their original expiry.
- **Payments** — Plus checkout, signed Waffo webhooks, and automatic membership updates. New product IDs are documented in `.env.example`; apply `migrations/relationship_membership_plans.sql` before launch.
- **Trust and safety** — Authentication, content-safety checks, privacy policy, terms of service, and clear cancellation information.

## Technology

| Layer | Technology |
| --- | --- |
| Web application | Next.js 15 App Router, React 18, TypeScript |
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

# Or launch the isolated local persona / lab studio (http://127.0.0.1:3217/lab):
npm run try:amara
```

Generate the ordered, transactional SQL with `node scripts/schema-plan.mjs fresh` for a new Supabase project, or `node scripts/schema-plan.mjs upgrade` for an existing launch baseline. See [chat and memory rollout](docs/trusted-memory-rollout.md) for prerequisites, deployment order, and verification. Never reuse production credentials for local development.

## Validation

```bash
npm run typecheck
npm test
npm audit --omit=dev --audit-level=high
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

For Mamo, apply `migrations/companion_pets.sql` and then `migrations/mamo_journey.sql` after the memory migrations, before deploying the updated app. Both are included in the fresh and upgrade plans. If the pet table is already installed, only the second migration is needed. Existing pets and their Chronicles entries remain available. Chat no longer offers adoption invitations.

Before deploying the current code, apply `migrations/launch_security.sql` after
the existing membership/Waffo migrations. It restricts browser writes to profile
display fields, makes orders server-owned, and installs shared generation guards.
Missing guard functions return 503 rather than allowing unprotected model calls.

See `docs/launch-readiness.md` for rollout order, verification, and remaining
production checks. The default guard permits 12 generation requests per account
per minute, at most 2 concurrent requests per account, and 240 per minute globally.
These are burst limits, not lifetime Free conversation quotas.

## Environment and Secrets

All provider credentials are read from environment variables. `.env.example` documents the required configuration without containing private keys. Waffo webhook payloads are verified from the raw request body before any subscription state is changed.

## Development Status

The chat rebuild is local to this branch. The original code is available from the local Git tag `amara-before-chat-reset-20261216`.
