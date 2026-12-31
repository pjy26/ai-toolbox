"use client";

import Link from "next/link";
import { AmaraLogo } from "@/components/amara-brand";
import { LocaleToggle, useLocale } from "@/components/locale-provider";
import { SUPPORT_EMAIL } from "@/lib/membership-plans";

const copy = {
  en: {
    eyebrow: "Amavey legal",
    title: "Terms of Service",
    effective: "Effective December 31, 2026",
    introBefore: "By creating an account or using Amavey, you agree to these terms, the ",
    contentPolicy: "Content Policy",
    refundPolicy: "Refund Policy",
    introMiddle: ", and the ",
    introAfter: ". If you do not agree, do not use the service.",
    footer: "Questions about these terms or a purchase? Email",
    cancellation: "Cancellation options",
    privacy: "Privacy Policy",
    sections: [
      {
        title: "Eligibility and accounts",
        body: "You must be at least 18 years old to use Amavey. You are responsible for providing accurate account information, protecting your credentials, and activity performed through your account. Contact support if you believe your account has been accessed without authorization.",
      },
      {
        title: "An AI companion, not a human or professional",
        body: "Amavey is an AI. It does not have human consciousness, lived experiences, or independent real-world relationships. Responses, memories, relationship events, and Dreams may be incomplete or wrong. Dreams are imaginative content and are not facts about you or predictions. Amavey is not a medical, mental-health, legal, or financial professional and is not an emergency or crisis service. Seek qualified human help when appropriate.",
      },
      {
        title: "Acceptable use",
        body: "You must follow the Content Policy and applicable law. Pornographic content, sexually explicit content, erotica, and sexual chat (including between consenting adults) are strictly prohibited across all features. Do not use the service to harm, exploit, deceive, or harass others; facilitate illegal activity; violate privacy or intellectual-property rights; attempt unauthorized access; or interfere with the service. We use automated pre- and post-generation safety filtering and may block content, restrict features, suspend or permanently terminate accounts, or remove content where reasonably necessary to protect users, the service, or others, subject to applicable law.",
      },
      {
        title: "Memberships, prices, and payment",
        body: "Memberships are displayed and charged in US dollars (USD): Plus renews at $6.99/month or $59.99/year. Premium is shown at $12.99/month or $109.99/year but is not yet available to purchase. Previously purchased one-time passes remain valid until they expire and do not renew. Plus Monthly and Plus Yearly renew automatically until canceled. Checkout is hosted by Waffo Pancake; before paying, review the final price, taxes if shown, renewal cadence, cancellation terms, and our Refund Policy (paid fees are non-refundable except for verified billing errors, duplicate/unauthorized charges, or where required by mandatory law). Never send passwords or full payment-card details by email.",
      },
      {
        title: "Cancellation and refunds",
        body: "You can cancel automatic renewal at any time through the Waffo customer portal linked from the Cancellation page. Cancellation stops future charges; access continues through the current paid billing period. Deleting an account or stopping use does not itself cancel a subscription. All paid membership fees (including initial subscriptions, renewals, and previously purchased one-time passes) are generally non-refundable once charged, with no partial or prorated refunds for unused time. Refunds are granted only for (a) verified duplicate charges or billing errors, (b) verified unauthorized charges, or (c) mandatory refund or statutory withdrawal rights under applicable consumer law. To apply under an eligible exception, email support@amavey.com within 14 calendar days of the charge date (or any longer statutory period required by law) with your account email, order/receipt reference, charge date and amount, and supporting details. We review complete requests and reply within 3 business days; approved refunds are issued back to the original payment method via Waffo Pancake and typically arrive within 5–10 business days, and a verified full refund terminates the corresponding membership access immediately. See the Refund Policy and Cancellation page for full details.",
      },
      {
        title: "Your content and generated content",
        body: "You retain whatever rights you hold in content you submit. You give Amavey permission to process that content as needed to operate, secure, and improve the service. You are responsible for having the right to submit it. AI output may not be unique and its legal ownership can depend on applicable law. Do not rely on generated content as an authoritative record without checking it.",
      },
      {
        title: "Availability and changes",
        body: "Features, AI models, memory behavior, and availability may change. We may need to suspend the service for maintenance, security, provider outages, or other operational reasons. We do not guarantee uninterrupted service, perfectly accurate recall, or permanent retention. We may update these terms and will show a revised effective date when we do.",
      },
      {
        title: "Disclaimers and liability",
        body: "To the extent permitted by applicable law, Amavey is provided on an “as available” basis, without warranties that are not expressly stated. Nothing in these terms excludes rights, guarantees, or liabilities that cannot legally be excluded. You remain responsible for decisions you make based on generated content.",
      },
    ],
  },
  zh: {
    eyebrow: "Amavey 法律条款",
    title: "服务条款",
    effective: "生效日期：2026 年 12 月 31 日",
    introBefore: "创建账号或使用 Amavey，即表示你同意本条款、",
    contentPolicy: "内容政策",
    refundPolicy: "退款政策",
    introMiddle: "及",
    introAfter: "。如你不同意，请勿使用本服务。",
    footer: "对本条款或购买有疑问？请发送邮件至",
    cancellation: "退订说明",
    privacy: "隐私政策",
    sections: [
      {
        title: "使用资格与账号",
        body: "你必须年满 18 周岁方可使用 Amavey。你应提供准确的账号信息、保护登录凭据，并对通过你的账号进行的活动负责。如你认为账号被未经授权访问，请联系客服。",
      },
      {
        title: "AI 伴侣，并非真人或专业人士",
        body: "Amavey 是 AI，不具备人类意识、真实生活经历或独立的现实人际关系。回复、记忆、关系事件及梦境可能不完整或存在错误。梦境属于想象性内容，不是关于你的事实或预测。Amavey 不是医疗、心理健康、法律或金融专业人士，也不是紧急或危机援助服务。如有需要，请寻求合适的真人专业帮助。",
      },
      {
        title: "可接受的使用方式",
        body: "你必须遵守内容政策及适用法律。本服务所有功能均严禁生成、请求或参与色情内容、露骨性内容、情色文本及性聊天（包括成年人之间的合意性互动）。不得利用本服务伤害、剥削、欺骗或骚扰他人，协助违法活动，侵犯隐私或知识产权，尝试未经授权的访问，或干扰服务运行。我们在输入和输出环节均采用自动安全审核与拦截机制，并在适用法律允许的范围内，为保护用户、服务或他人而确有必要时拦截内容、限制功能、暂停或永久封禁账号或移除内容。",
      },
      {
        title: "会员、价格与付款",
        body: "会员以美元（USD）展示和收费：Plus 月付 $6.99/月，年付 $59.99/年。Premium 展示价格为月付 $12.99/月、年付 $109.99/年，目前尚未开放购买。已购买的一次性体验可用至到期日，届时不会续费。Plus 月付和年付会员将自动续费，直至取消。收银台由 Waffo Pancake 托管；付款前请核对最终价格、可能展示的税费、续费周期、取消条款及退款政策（已支付费用原则上一律不予退款，仅经核实的重复扣款、计费错误、未经授权扣款或适用法律另有强制规定除外）。切勿通过邮件发送密码或完整银行卡信息。",
      },
      {
        title: "退订与退款",
        body: "你可以随时通过退订页面所链接的 Waffo 客户门户取消自动续费。取消会停止后续扣款，会员仍可使用至当前已付账期结束。删除账号或停止使用并不等于已取消订阅。所有已支付的会员费用（包括首次订阅、自动续费扣款及此前购买的一次性体验）原则上一律不予退款，且不按剩余未用天数折算退还部分费用。仅在以下例外情形下提供退款：（1）经核实的重复扣款或计费错误；（2）经核实的未经授权扣款；（3）适用法律另有强制规定的法定退款权或不可豁免的法定撤回权。符合上述例外情形的，请在交易扣款之日起 14 个自然日内（如适用法律强制规定更长时限，以法律规定为准）发送邮件至 support@amavey.com 申请退款，并附上账号邮箱、订单编号或支付收据编号、扣款日期与金额及具体原因和凭证。我们在收到完整申请后 3 个工作日内完成审核并邮件回复；审核通过后将通过 Waffo Pancake 原路退回至原支付方式，通常 5–10 个工作日内到账，全额退款完成后对应会员权益立即终止。完整规则请参见退款政策与退订页面。",
      },
      {
        title: "你的内容与生成内容",
        body: "你保留对提交内容所拥有的权利。你授权 Amavey 为运营、保障安全和改进服务所需处理这些内容，并应确保自己有权提交。AI 输出可能并非独一无二，其法律权属可能取决于适用法律。未经核实，请勿将生成内容视为权威记录。",
      },
      {
        title: "服务可用性与变更",
        body: "功能、AI 模型、记忆行为及服务可用性可能发生变化。我们可能因维护、安全、服务商故障或其他运营原因暂停服务。我们不保证服务永不中断、回忆完全准确或数据永久保留。我们可能更新本条款，并在更新时展示新的生效日期。",
      },
      {
        title: "免责声明与责任",
        body: "在适用法律允许的范围内，Amavey 按“实际可用”状态提供，不作未明确声明的保证。本条款不排除依法不得排除的权利、保证或责任。你仍需对基于生成内容作出的决定负责。",
      },
    ],
  },
} as const;

export default function TermsContent() {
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
          <p className="mt-4 text-sm text-[#817a70]">{c.effective}</p>
          <p className="mt-5 text-sm leading-7 text-[#6e685f]">
            {c.introBefore}<Link href="/content-policy" className="text-[#923f30] underline underline-offset-4">{c.contentPolicy}</Link>{c.introMiddle}<Link href="/refund-policy" className="text-[#923f30] underline underline-offset-4">{c.refundPolicy}</Link>{c.introAfter}
          </p>
        </header>
        <div className="divide-y divide-[#ded7cc]">
          {c.sections.map((section, index) => (
            <section key={section.title} className="py-7">
              <h2 className="font-serif text-xl font-semibold">{index + 1}. {section.title}</h2>
              <p className="mt-3 text-sm leading-7 text-[#6e685f]">{section.body}</p>
            </section>
          ))}
        </div>
        <footer className="mt-6 border border-[#d8cfc2] bg-[#fffdf8] p-5 text-sm leading-7 text-[#6e685f] shadow-[6px_6px_0_#e9e1d6]">
          {c.footer} <a href={`mailto:${SUPPORT_EMAIL}`} className="break-all text-[#923f30] underline underline-offset-4">{SUPPORT_EMAIL}</a>.{" "}
          <Link href="/refund-policy" className="text-[#923f30] underline underline-offset-4">{c.refundPolicy}</Link> · <Link href="/cancellation" className="text-[#923f30] underline underline-offset-4">{c.cancellation}</Link> · <Link href="/privacy" className="text-[#923f30] underline underline-offset-4">{c.privacy}</Link>
        </footer>
      </main>
    </div>
  );
}
