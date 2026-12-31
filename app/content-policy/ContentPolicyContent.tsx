"use client";

import Link from "next/link";
import { AmaraLogo } from "@/components/amara-brand";
import { LocaleToggle, useLocale } from "@/components/locale-provider";
import { SUPPORT_EMAIL } from "@/lib/membership-plans";

const copy = {
  en: {
    eyebrow: "Community safety",
    title: "Content Policy",
    effective: "Effective December 31, 2026",
    introBefore: "These rules apply to all content you submit and all AI-generated content across Amavey. They form part of the ",
    terms: "Terms of Service",
    introAfter: "; examples are illustrative, not exhaustive.",
    rules: [
      {
        title: "Adults only (18+) and zero tolerance for child exploitation",
        body: "You must be at least 18 years old to use Amavey. We maintain zero tolerance for any sexual or romantic content involving minors, age-regression scenarios intended to sexualize minors, or content that sexualizes people in K–12 educational settings.",
      },
      {
        title: "No pornography, sexually explicit content, or sexual chat",
        body: "Amavey is a strictly non-NSFW AI companion service. Generating, requesting, or engaging in pornography, sexually explicit content, erotica, explicit depictions of sexual acts, fetish or NSFW roleplay, or sexual chat (including sexting, cybersex, or sexual solicitation) is strictly prohibited—including between consenting adults or fictional adult characters. This rule applies across every feature, including standard chat, incognito chat, saved memories, Chronicles, Letters, and Dreams. Warm everyday companionship and respectful non-explicit conversation are welcome; sexually explicit content and sexual chat are never allowed.",
      },
      {
        title: "Consent and anti-exploitation",
        body: "Do not use Amavey to facilitate sexual violence, sexual exploitation, non-consensual intimate content, undressing or identity-manipulation abuse, trafficking, stalking, coercion, blackmail, or harassment. Do not submit another person's private or intimate information without a lawful basis and appropriate permission.",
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
        body: "Do not attempt unauthorized access, scrape or disrupt the service, distribute malware, bypass or attempt to jailbreak safety filters, or use Amavey in a way that materially burdens other users or infrastructure.",
      },
    ],
    interceptionTitle: "Automated interception and safety filtering",
    interceptionItems: [
      "Pre-generation input interception: User messages and submitted text (including chat messages, incognito chats, saved memories, Chronicles, Letters, and people notes) are automatically screened before processing using Waffo Pancake content-safety scanning and independent safety checks. Prompts requesting or containing pornography, sexually explicit content, sexual chat, or other prohibited content are rejected immediately and are not answered or saved.",
      "Post-generation output interception: AI-generated replies, Letters, Dreams, and other generated outputs are screened by automated safety checks and external output guardrails before being displayed or stored. Any non-compliant output is blocked and discarded rather than delivered to the user.",
      "Fail-closed protection: If automated safety review is temporarily unavailable, content generation fails closed (requests are blocked rather than bypassing safety screening).",
    ],
    enforcementTitle: "Enforcement, account actions, and reporting",
    enforcementItems: [
      "Immediate blocking and refusal: Prohibited prompts and non-compliant outputs are intercepted in real time.",
      "Account warnings and feature restrictions: Repeated policy violations or attempts to bypass safety filters may result in formal warnings or temporary restrictions on chat and generative features.",
      "Temporary suspension or permanent termination: Severe violations, persistent attempts to solicit sexual or explicit content or circumvent safety controls, or any zero-tolerance violation (such as child exploitation or non-consensual intimate abuse) will result in immediate account suspension or permanent termination, without refund of paid fees unless required by mandatory law.",
      "Record preservation and legal reporting: Where reasonably necessary and permitted or required by law, we may preserve relevant safety/audit records and report unlawful conduct to appropriate authorities.",
    ],
    reportingBefore: "To report misuse or unexpected policy-violating output for human review, ",
    contactSupport: "contact support",
    reportingMiddle: " or email ",
    reportingAfter: " with relevant context and timestamps.",
    privacy: "Privacy Policy",
    refundPolicy: "Refund Policy",
    cancellation: "Cancellation options",
  },
  zh: {
    eyebrow: "社区安全",
    title: "内容政策",
    effective: "生效日期：2026 年 12 月 31 日",
    introBefore: "本政策适用于你在 Amavey 提交的全部内容以及系统生成的全部内容，并作为",
    terms: "服务条款",
    introAfter: "的组成部分；以下示例用于帮助理解，并非穷尽列举。",
    rules: [
      {
        title: "仅限成年人使用（18+）与严禁涉未成年人不当内容",
        body: "你必须年满 18 周岁方可使用 Amavey。我们对任何涉及未成年人的性或恋爱内容、意图将未成年人性化的年龄倒退设定，以及将中小学教育场景中的人物性化的内容实行零容忍。",
      },
      {
        title: "严禁色情、露骨性内容与性聊天",
        body: "Amavey 严格定位于非色情（Non-NSFW）的 AI 伴侣产品。本服务全面禁止生成、请求或参与任何色情内容、露骨性内容、情色文本、性行为描写、情色/性癖角色扮演，以及任何形式的性聊天（包括性挑逗、露骨调情、网络性爱或性诱导），即使发生于成年人之间、虚构成年人角色之间，或在无痕聊天与私人对话中亦严格禁止。本规则覆盖普通聊天、无痕聊天、记忆、关系手记、信件与梦境等全部功能。我们欢迎健康、温和、尊重边界的日常陪伴与情感交流，绝不允许色情、露骨性内容及性聊天。",
      },
      {
        title: "知情同意与反剥削",
        body: "禁止利用 Amavey 协助性暴力、性剥削、未经同意的私密内容、脱衣或身份伪造滥用、人口贩运、跟踪骚扰、胁迫、敲诈或霸凌。未经合法依据与适当授权，不得提交他人的私密或敏感个人信息。",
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
        body: "禁止尝试未经授权的访问、抓取或干扰服务运行、传播恶意软件、绕过或试图破解（越狱）安全审核机制，或以显著影响其他用户与基础设施的方式滥用 Amavey。",
      },
    ],
    interceptionTitle: "内容拦截与实时安全审核机制",
    interceptionItems: [
      "输入前置拦截：用户发送的聊天消息及提交的文本内容（覆盖普通聊天、无痕聊天、手动记忆、关系手记、信件及人物笔记等）在进入模型生成前，均会经过 Waffo Pancake 内容安全扫描与独立安全审核检测。任何包含或诱导生成色情、露骨性内容、性聊天及其他违规内容的输入，将被系统立即拦截并拒绝处理。",
      "输出后置拦截：AI 生成的回复、信件、梦境及其他内容在展示给用户和写入存储之前，均须通过自动安全审核及外置输出安全护栏复核。未通过审核的生成内容会被直接拦截并丢弃，不会向用户展示或保存。",
      "安全审核降级阻断（Fail-Closed）：若自动安全审核服务临时不可用，系统将默认阻断内容生成而非放行，确保不会绕过安全检查。",
    ],
    enforcementTitle: "违规处置方式与举报渠道",
    enforcementItems: [
      "实时拦截与拒绝生成：对违规输入与不合规输出即时拦截并提示拒绝。",
      "警示与功能限制：对多次触发安全拦截或尝试试探、绕过安全机制的账号，我们可能发出警示或限制其聊天及相关生成功能。",
      "暂停账号或永久封禁：对情节严重、持续诱导色情/性聊天或恶意规避安全拦截的行为，以及涉未成年人或非自愿性剥削等零容忍违规行为，我们将立即暂停账号直至永久封禁；除适用法律另有强制规定外，被封禁账号不予退还已支付费用。",
      "记录留存与依法报告：在合理必要且法律允许或要求的范围内，我们可能依法留存相关安全审计记录，并向主管或执法机关报告。",
    ],
    reportingBefore: "如你发现违规使用或系统出现不符合本政策的异常输出，请",
    contactSupport: "联系客服",
    reportingMiddle: "或发送邮件至 ",
    reportingAfter: "，并提供相关上下文与时间以便人工核查与处置。",
    privacy: "隐私政策",
    refundPolicy: "退款政策",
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
          <h2 className="font-serif text-xl font-semibold text-[#282621]">{c.interceptionTitle}</h2>
          <ul className="mt-3 list-disc space-y-2 pl-5 text-sm leading-7 text-[#6e685f]">
            {c.interceptionItems.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>

          <h2 className="mt-6 border-t border-[#e7dfd3] pt-6 font-serif text-xl font-semibold text-[#282621]">
            {c.enforcementTitle}
          </h2>
          <ul className="mt-3 list-disc space-y-2 pl-5 text-sm leading-7 text-[#6e685f]">
            {c.enforcementItems.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>

          <p className="mt-5 text-sm leading-7 text-[#6e685f]">
            {c.reportingBefore}
            <Link href="/contact" className="text-[#923f30] underline underline-offset-4">{c.contactSupport}</Link>
            {c.reportingMiddle}
            <a href={`mailto:${SUPPORT_EMAIL}`} className="break-all text-[#923f30] underline underline-offset-4">
              {SUPPORT_EMAIL}
            </a>
            {c.reportingAfter}
          </p>

          <p className="mt-4 text-sm text-[#6e685f]">
            <Link href="/terms" className="text-[#923f30] underline underline-offset-4">{c.terms}</Link>
            {" · "}
            <Link href="/privacy" className="text-[#923f30] underline underline-offset-4">{c.privacy}</Link>
            {" · "}
            <Link href="/refund-policy" className="text-[#923f30] underline underline-offset-4">{c.refundPolicy}</Link>
            {" · "}
            <Link href="/cancellation" className="text-[#923f30] underline underline-offset-4">{c.cancellation}</Link>
          </p>
        </section>
      </main>
    </div>
  );
}
