"use client";

import Link from "next/link";
import { AmaraLogo } from "@/components/amara-brand";
import { LocaleToggle, useLocale } from "@/components/locale-provider";

const copy = {
  en: {
    eyebrow: "Community safety",
    title: "Content Policy",
    effective: "Effective November 1, 2026",
    introBefore: "These rules apply to content you submit and how you use generated content. They support the ",
    terms: "Terms of Service",
    introAfter: "; examples are illustrative, not exhaustive.",
    rules: [
      {
        title: "Adults only",
        body: "You must be 18 or older. Do not create sexual or romantic content involving minors, age-regression scenarios intended to sexualize minors, or content that sexualizes people in K–12 educational settings.",
      },
      {
        title: "Consent and exploitation",
        body: "Do not use Amavey to facilitate sexual exploitation, non-consensual intimate content, trafficking, stalking, coercion, blackmail, or harassment. Do not submit another person's private or intimate information without a lawful basis and appropriate permission.",
      },
      {
        title: "Illegal or harmful activity",
        body: "Do not use the service to plan or facilitate violence, terrorism, fraud, cyber abuse, evasion of law enforcement, or other unlawful conduct. General discussion is not the same as seeking operational help to cause harm.",
      },
      {
        title: "Self-harm and emergencies",
        body: "Amavey cannot provide crisis intervention or professional care. Do not rely on it in an emergency or use it for instructions intended to enable serious harm. Contact local emergency services or a qualified human professional when immediate help is needed.",
      },
      {
        title: "Respect and identity",
        body: "Do not use the service to promote hateful dehumanization or targeted abuse. Do not impersonate a real person to deceive others or falsely present AI-generated content as verified evidence.",
      },
      {
        title: "Service integrity",
        body: "Do not attempt unauthorized access, scrape or disrupt the service, distribute malware, bypass security controls, or use Amavey in a way that materially burdens other users or infrastructure.",
      },
    ],
    enforcementTitle: "Reporting and enforcement",
    enforcementBefore: "If you become aware of misuse, ",
    contactSupport: "contact support",
    enforcementAfter: " with enough context for review. Where reasonably necessary and permitted by law, we may reject content, restrict features, suspend an account, preserve relevant records, or report conduct to appropriate authorities. We may consider severity, context, and repeated violations.",
    privacy: "Privacy Policy",
    cancellation: "Cancellation options",
  },
  zh: {
    eyebrow: "社区安全",
    title: "内容政策",
    effective: "生效日期：2026 年 11 月 1 日",
    introBefore: "本规则适用于你提交的内容以及你对生成内容的使用，并作为",
    terms: "服务条款",
    introAfter: "的补充说明；以下示例用于帮助理解，并非穷尽列举。",
    rules: [
      {
        title: "仅限成年人使用",
        body: "你必须年满 18 周岁。禁止生成任何涉及未成年人的性或恋爱内容、意图将未成年人性化的年龄倒退设定，或将中小学教育场景中的人物性化的内容。",
      },
      {
        title: "知情同意与反剥削",
        body: "禁止利用 Amavey 协助性剥削、未经同意的私密内容、人口贩运、跟踪骚扰、胁迫、敲诈或霸凌。未经合法依据与适当授权，不得提交他人的私密或敏感个人信息。",
      },
      {
        title: "违法或有害活动",
        body: "禁止使用本服务策划或协助暴力、恐怖主义、欺诈、网络攻击、规避执法或其他违法行为。一般性的日常讨论不等同于寻求实施伤害的具体操作帮助。",
      },
      {
        title: "自伤与紧急情况",
        body: "Amavey 无法提供危机干预或专业医疗与心理救助。请勿在紧急情况下依赖本服务，也不得利用本服务获取可能导致严重伤害的指引。如需紧急帮助，请联系当地应急服务或合格的真人专业人士。",
      },
      {
        title: "尊重与真实身份",
        body: "禁止利用本服务宣扬仇恨性去人化言论或定向辱骂；不得冒充真实人物欺骗他人，也不得将 AI 生成内容伪造为经核实的证据。",
      },
      {
        title: "服务安全与完整性",
        body: "禁止尝试未经授权的访问、抓取或干扰服务运行、传播恶意软件、绕过安全机制，或以显著影响其他用户与基础设施的方式滥用 Amavey。",
      },
    ],
    enforcementTitle: "举报与处置",
    enforcementBefore: "如果你发现滥用行为，请",
    contactSupport: "联系客服",
    enforcementAfter: "并提供足够上下文以便核查。在合理必要且法律允许的范围内，我们可能拦截内容、限制功能、暂停账号、依法留存相关记录或向主管机关报告，并会综合考量严重程度、上下文与是否屡次违规。",
    privacy: "隐私政策",
    cancellation: "退订说明",
  },
} as const;

export default function ContentPolicyContent() {
  const { locale } = useLocale();
  const c = copy[locale];

  return (
    <div className="min-h-screen bg-[#f8f5ef] text-[#282621]">
      <main className="mx-auto max-w-3xl px-5 py-8 sm:px-8 sm:py-12">
        <div className="mb-12 flex items-center justify-between gap-4">
          <Link href="/" className="inline-flex min-h-11 items-center" aria-label="Amavey home">
            <AmaraLogo height={25} decorative />
          </Link>
          <LocaleToggle className="!min-h-11 !px-2 !text-xs !font-medium !text-[#6e685f] hover:!text-[#a34f3d]" />
        </div>

        <header className="border-b border-[#d8cfc2] pb-8">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[#a34f3d]">{c.eyebrow}</p>
          <h1 className="mt-4 font-serif text-4xl tracking-[-0.03em] sm:text-5xl">{c.title}</h1>
          <p className="mt-3 text-xs text-[#817a70]">{c.effective}</p>
          <p className="mt-5 text-sm leading-7 text-[#6e685f]">
            {c.introBefore}
            <Link href="/terms" className="text-[#923f30] underline underline-offset-4">{c.terms}</Link>
            {c.introAfter}
          </p>
        </header>

        <div className="divide-y divide-[#ded7cc]">
          {c.rules.map((rule) => (
            <section key={rule.title} className="py-7">
              <h2 className="font-serif text-2xl font-semibold text-[#282621]">{rule.title}</h2>
              <p className="mt-3 text-sm leading-7 text-[#6e685f]">{rule.body}</p>
            </section>
          ))}
        </div>

        <section className="mt-6 border border-[#d8cfc2] bg-[#fffdf8] p-6 shadow-[6px_6px_0_#e9e1d6]">
          <h2 className="font-serif text-xl font-semibold text-[#282621]">{c.enforcementTitle}</h2>
          <p className="mt-3 text-sm leading-7 text-[#6e685f]">
            {c.enforcementBefore}
            <Link href="/contact" className="text-[#923f30] underline underline-offset-4">{c.contactSupport}</Link>
            {c.enforcementAfter}
          </p>
          <p className="mt-4 text-sm text-[#6e685f]">
            <Link href="/terms" className="text-[#923f30] underline underline-offset-4">{c.terms}</Link>
            {" · "}
            <Link href="/privacy" className="text-[#923f30] underline underline-offset-4">{c.privacy}</Link>
            {" · "}
            <Link href="/cancellation" className="text-[#923f30] underline underline-offset-4">{c.cancellation}</Link>
          </p>
        </section>
      </main>
    </div>
  );
}
