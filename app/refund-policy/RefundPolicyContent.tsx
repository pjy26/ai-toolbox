"use client";

import Link from "next/link";
import { Mail } from "lucide-react";
import { AmaraLogo } from "@/components/amara-brand";
import { LocaleToggle, useLocale } from "@/components/locale-provider";
import { SUPPORT_EMAIL, supportMailto } from "@/lib/membership-plans";

const copy = {
  en: {
    eyebrow: "Amavey billing & legal",
    title: "Refund Policy",
    effective: "Effective December 31, 2026",
    introBefore: "Please review this Refund Policy before purchasing any paid Amavey membership. It forms part of the ",
    terms: "Terms of Service",
    introAfter: " and applies to all orders processed through Waffo Pancake.",
    summaryTitle: "Summary",
    summaryBody:
      "All paid membership fees (including Plus Monthly, Plus Yearly, automatic renewals, and previously purchased one-time passes) are non-refundable once charged, except in the limited exceptions listed below or where mandatory applicable law requires a refund or statutory right of withdrawal.",
    sections: [
      {
        title: "General non-refundable rule",
        body: "Digital membership access begins immediately after payment confirmation. Accordingly, all subscription payments and renewal charges are generally non-refundable. We do not provide partial or prorated refunds for unused days, change of mind, account inactivity, or failure to cancel before an automatic renewal date. Canceling auto-renewal stops future charges and lets you keep access through the end of the current paid billing period, but does not trigger a refund of prior charges.",
      },
      {
        title: "Eligible exceptions",
        items: [
          "Verified duplicate charges or billing errors (for example, being charged twice for the same billing period or charged an incorrect amount due to a technical or payment-processing error).",
          "Verified unauthorized or fraudulent transactions confirmed during billing review.",
          "Mandatory consumer rights under applicable law (where local law grants a non-waivable statutory refund or right of withdrawal).",
        ],
      },
      {
        title: "Application time limit",
        body: "Refund requests for duplicate charges, billing errors, or unauthorized charges must be submitted within 14 calendar days of the charge date. Where mandatory applicable law provides a longer statutory period, that statutory period applies.",
      },
      {
        title: "How to apply for a refund",
        body: "Canceling your subscription in the Waffo customer portal only stops future renewals and does not submit a refund request. To request a refund under an eligible exception or statutory right, email support@amavey.com (from your account email when possible) with the following information:",
        items: [
          "Your Amavey account email address.",
          "Your order reference or Waffo payment receipt number.",
          "The charge date and amount charged.",
          "The specific reason for your request and any supporting evidence (such as a screenshot of a duplicate charge).",
        ],
        note: "Never send your account password or full payment-card details by email.",
      },
      {
        title: "Processing timeframe and refund method",
        items: [
          "Review timeframe: We review complete refund requests and respond by email within 3 business days.",
          "Disbursement timeframe: Approved refunds are issued back to the original payment method through Waffo Pancake and typically arrive within 5 to 10 business days, depending on your bank, card network, or payment provider.",
          "Effect on membership access: Once a verified full refund is completed, paid membership access associated with that order ends immediately. Accounts permanently terminated for serious violations of our Terms of Service or Content Policy are not eligible for refunds unless required by mandatory law.",
        ],
      },
    ],
    emailAction: "Request a refund by email",
    emailSubject: "Amavey Refund Request",
    emailBody:
      "I would like to request a refund review under the Amavey Refund Policy.\n\nAccount email: \nOrder or receipt reference: \nCharge date and amount: \nReason (e.g., duplicate charge, billing error, unauthorized charge, or statutory right): \n",
    footer: "Questions about billing or refunds? Email",
    cancellation: "Cancellation options",
    privacy: "Privacy Policy",
    pricing: "Pricing",
  },
  zh: {
    eyebrow: "Amavey 账单与法律条款",
    title: "退款政策",
    effective: "生效日期：2026 年 12 月 31 日",
    introBefore: "请在购买任何 Amavey 付费会员前仔细阅读本退款政策。本政策构成",
    terms: "服务条款",
    introAfter: "的组成部分，适用于通过 Waffo Pancake 处理的全部订单。",
    summaryTitle: "核心说明",
    summaryBody:
      "所有已支付的会员费用（包括 Plus 月付、Plus 年付、自动续费扣款及此前购买的一次性体验）原则上一律不予退款；仅在下述例外情形或适用法律另有强制规定时支持退款。",
    sections: [
      {
        title: "原则上不予退款",
        body: "数字会员权益在付款确认后立即开通。因此，所有已支付的订阅费用与续费扣款原则上一律不予退款。我们不支持因改变主意、未使用服务、未在续费前取消订阅而申请退款，也不提供按剩余未用天数折算的部分退款。取消自动续费仅用于停止后续扣款，你仍可使用至当前已付账期结束，取消操作本身不会退还已支付费用。",
      },
      {
        title: "可申请退款的例外情形（适用条件）",
        items: [
          "经核实的重复扣款或计费错误（例如因系统或支付处理异常导致同一账期重复扣款、扣款金额与订单不符）。",
          "经核实的未经授权扣款或欺诈交易。",
          "适用法律另有强制规定的法定退款权或不可豁免的法定撤回权。",
        ],
      },
      {
        title: "申请时限",
        body: "针对重复扣款、计费错误或未经授权扣款的退款申请，请于交易扣款之日起 14 个自然日内提交。如适用法律强制规定更长的法定申请时限，则以适用法律为准。",
      },
      {
        title: "申请方式",
        body: "在 Waffo 客户门户取消订阅仅停止后续自动续费，不会发起退款申请。如符合上述例外情形或法定退款条件，请尽量使用注册账号邮箱发送邮件至 support@amavey.com，并提供以下信息：",
        items: [
          "你的 Amavey 账号注册邮箱；",
          "订单编号或 Waffo 支付收据编号；",
          "扣款日期与扣款金额；",
          "具体退款原因及相关凭证（例如重复扣款截图）。",
        ],
        note: "切勿在邮件中发送账号密码或完整银行卡信息。",
      },
      {
        title: "处理周期与退款方式",
        items: [
          "审核时效：我们在收到信息完整的退款申请后，将在 3 个工作日内完成核查并通过邮件回复处理结果。",
          "到账周期：审核通过后，退款将通过 Waffo Pancake 原路退回至原支付方式，通常在 5–10 个工作日内到账，具体到账时间取决于发卡行、卡组织或支付机构的处理进度。",
          "权益变更：全额退款完成后，该笔订单对应的付费会员权益将立即终止。因严重违反《服务条款》或《内容政策》而被永久封禁的账号，除适用法律另有强制规定外，不予退还已支付费用。",
        ],
      },
    ],
    emailAction: "发送邮件申请退款审核",
    emailSubject: "Amavey 退款申请",
    emailBody:
      "我希望依据 Amavey 退款政策申请退款核查。\n\n账号邮箱：\n订单编号或支付收据编号：\n扣款日期与金额：\n具体原因（重复扣款 / 计费错误 / 未经授权扣款 / 法定权利）：\n",
    footer: "对账单或退款有疑问？请发送邮件至",
    cancellation: "退订说明",
    privacy: "隐私政策",
    pricing: "当前价格",
  },
} as const;

export default function RefundPolicyContent() {
  const { locale } = useLocale();
  const c = copy[locale];
  const refundEmail = supportMailto(c.emailSubject, c.emailBody);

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
            {c.introBefore}
            <Link href="/terms" className="text-[#923f30] underline underline-offset-4">{c.terms}</Link>
            {c.introAfter}
          </p>
          <div className="mt-6 border-l-2 border-[#a34f3d] bg-[#fffdf8] px-4 py-4 text-sm leading-7 text-[#49453e]">
            <p className="font-semibold text-[#282621]">{c.summaryTitle}</p>
            <p className="mt-1 text-[#6e685f]">{c.summaryBody}</p>
          </div>
        </header>

        <div className="divide-y divide-[#ded7cc]">
          {c.sections.map((section, index) => (
            <section key={section.title} className="py-7">
              <h2 className="font-serif text-xl font-semibold">{index + 1}. {section.title}</h2>
              {"body" in section && section.body && (
                <p className="mt-3 text-sm leading-7 text-[#6e685f]">{section.body}</p>
              )}
              {"items" in section && section.items && (
                <ul className="mt-3 list-disc space-y-2 pl-5 text-sm leading-7 text-[#6e685f]">
                  {section.items.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              )}
              {"note" in section && section.note && (
                <p className="mt-3 text-xs leading-6 text-[#817a70]">{section.note}</p>
              )}
            </section>
          ))}
        </div>

        <div className="mt-2 pb-6">
          <a
            href={refundEmail}
            className="inline-flex min-h-12 items-center justify-center gap-2 bg-[#a34f3d] px-5 text-sm font-semibold text-white transition hover:bg-[#893f31]"
          >
            <Mail className="h-4 w-4" />
            {c.emailAction}
          </a>
        </div>

        <footer className="mt-4 border border-[#d8cfc2] bg-[#fffdf8] p-5 text-sm leading-7 text-[#6e685f] shadow-[6px_6px_0_#e9e1d6]">
          {c.footer}{" "}
          <a href={`mailto:${SUPPORT_EMAIL}`} className="break-all text-[#923f30] underline underline-offset-4">
            {SUPPORT_EMAIL}
          </a>
          .{" "}
          <Link href="/terms" className="text-[#923f30] underline underline-offset-4">{c.terms}</Link>
          {" · "}
          <Link href="/cancellation" className="text-[#923f30] underline underline-offset-4">{c.cancellation}</Link>
          {" · "}
          <Link href="/privacy" className="text-[#923f30] underline underline-offset-4">{c.privacy}</Link>
          {" · "}
          <Link href="/pricing" className="text-[#923f30] underline underline-offset-4">{c.pricing}</Link>
        </footer>
      </main>
    </div>
  );
}
