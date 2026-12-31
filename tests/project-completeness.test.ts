import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import sitemap from "../app/sitemap";

const root = process.cwd();
const read = (rel: string) => readFileSync(join(root, rel), "utf8");

test("App Router provides branded 404 and error recovery boundaries", () => {
  for (const file of [
    "app/not-found.tsx",
    "app/error.tsx",
    "app/global-error.tsx",
    "app/(space)/error.tsx",
  ]) {
    assert.equal(existsSync(join(root, file)), true, `Missing ${file}`);
  }
});

test("Content Policy matches light parchment theme and provides bilingual copy", () => {
  const page = read("app/content-policy/page.tsx");
  const content = read("app/content-policy/ContentPolicyContent.tsx");
  assert.match(page, /export const metadata/);
  assert.doesNotMatch(content, /border-white\/|bg-white\/5|text-white\b/);
  assert.match(content, /LocaleToggle/);
  assert.match(content, /内容政策/);
  assert.match(content, /Content Policy/);
  assert.match(content, /pornography, sexually explicit content/i);
  assert.match(content, /sexual chat/i);
  assert.match(content, /色情、露骨性内容/);
  assert.match(content, /性聊天/);
  assert.match(content, /Pre-generation input interception/i);
  assert.match(content, /Post-generation output interception/i);
  assert.match(content, /永久封禁/);
});

test("Refund Policy, Terms, and Cancellation explicitly document refund rules and pre-checkout disclosure", () => {
  const refundPage = read("app/refund-policy/page.tsx");
  const refundContent = read("app/refund-policy/RefundPolicyContent.tsx");
  const termsContent = read("app/terms/TermsContent.tsx");
  const cancelContent = read("app/cancellation/CancellationContent.tsx");
  const pricingView = read("app/pricing/pricing-view.tsx");

  assert.match(refundPage, /export const metadata/);
  assert.match(refundContent, /LocaleToggle/);
  assert.match(refundContent, /non-refundable/i);
  assert.match(refundContent, /14 calendar days/i);
  assert.match(refundContent, /3 business days/i);
  assert.match(refundContent, /5 to 10 business days/i);
  assert.match(refundContent, /一律不予退款/);
  assert.match(refundContent, /14 个自然日/);
  assert.match(refundContent, /3 个工作日/);
  assert.match(refundContent, /5–10 个工作日/);

  for (const doc of [termsContent, cancelContent]) {
    assert.doesNotMatch(doc, /depends on the purchase terms and applicable law/i);
    assert.match(doc, /\/refund-policy/);
    assert.match(doc, /non-refundable/i);
    assert.match(doc, /14 calendar days/i);
    assert.match(doc, /3 business days/i);
    assert.match(doc, /一律不予退款/);
  }
  assert.match(pricingView, /\/refund-policy/);
});

test("Public pages export metadata and private/admin layouts declare noindex", () => {
  for (const page of [
    "app/login/page.tsx",
    "app/contact/page.tsx",
    "app/privacy/page.tsx",
    "app/terms/page.tsx",
    "app/refund-policy/page.tsx",
    "app/cancellation/page.tsx",
    "app/content-policy/page.tsx",
    "app/pricing/page.tsx",
  ]) {
    assert.match(read(page), /export const metadata/, `${page} should export metadata`);
  }
  for (const layout of [
    "app/(space)/layout.tsx",
    "app/admin/layout.tsx",
    "app/reset-password/layout.tsx",
  ]) {
    assert.match(read(layout), /index:\s*false/, `${layout} should declare noindex`);
  }
});

test("Launch check version stays aligned with /api/companion/status", () => {
  const statusRoute = read("app/api/companion/status/route.ts");
  const launchCheck = read("scripts/launch-check.mjs");
  const statusMatch = statusRoute.match(/version:\s*"(amara-voice-v\d+)"/);
  assert.ok(statusMatch, "Expected version constant in status route");
  assert.ok(
    launchCheck.includes(`body.version === "${statusMatch[1]}"`),
    `launch-check.mjs must check ${statusMatch[1]}`,
  );
});

test("Projects job decouples AMARA_NARRATIVE_ENABLED from AMARA_MONOLOGUE_ENABLED and letter generator sets maxDuration", () => {
  const projectsRoute = read("app/api/jobs/projects/route.ts");
  assert.doesNotMatch(
    projectsRoute,
    /AMARA_MONOLOGUE_ENABLED\s*!==\s*"0"\s*&&\s*process\.env\.AMARA_NARRATIVE_ENABLED/,
  );
  const letterGenRoute = read("app/api/letters/generate/route.ts");
  assert.match(letterGenRoute, /export const maxDuration\s*=\s*60/);
});

test("All SQL migrations are registered in install-order.json", () => {
  const onDisk = readdirSync(join(root, "migrations"))
    .filter((name) => name.endsWith(".sql"))
    .map((name) => `migrations/${name}`)
    .sort();
  const ordered = (JSON.parse(read("migrations/install-order.json")) as string[])
    .filter((entry) => entry.startsWith("migrations/"))
    .sort();
  assert.deepEqual(onDisk, ordered);
});

test("Service worker offline navigation allowlist covers every public sitemap route", () => {
  const sw = read("public/sw.js");
  for (const entry of sitemap()) {
    const pathname = new URL(entry.url).pathname;
    assert.ok(
      sw.includes(`"${pathname}"`),
      `public/sw.js PUBLIC_OFFLINE_NAVIGATIONS should include ${pathname}`,
    );
  }
});

test("User-facing companion and profile routes never return raw database error.message", () => {
  for (const route of [
    "app/api/companion/list/route.ts",
    "app/api/companion/manage/route.ts",
    "app/api/companion/messages/route.ts",
    "app/api/companion/sessions/route.ts",
    "app/api/profile/route.ts",
  ]) {
    const content = read(route);
    assert.doesNotMatch(content, /NextResponse\.json\(\s*\{\s*error:\s*\w*\.message\b/, `${route} leaks DB error`);
  }
});
