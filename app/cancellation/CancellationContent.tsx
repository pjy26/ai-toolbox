"use client";

import { useState } from "react";
import Link from "next/link";
import { Check, ExternalLink, Mail } from "lucide-react";
import { AmaraLogo } from "@/components/amara-brand";
import { LocaleToggle, useLocale } from "@/components/locale-provider";
import { SUPPORT_EMAIL, supportMailto } from "@/lib/membership-plans";
import { openWaffoPortal } from "@/lib/waffo-browser";

const copy = {
  en: {
    eyebrow: "Amavey membership support",
    title: "Cancel or manage your membership",
    intro: "Plus Monthly and Plus Yearly memberships renew automatically until canceled. You can stop future charges yourself in the secure customer portal—no email required. Previously purchased one-time passes expire automatically.",
    fixedTitle: "What happens when you cancel",
    fixedItems: [
      "Cancellation stops future automatic renewals; it does not end access immediately.",
      "You keep membership access until the end of the current paid billing period shown in the portal.",
      "Deleting your Amavey account or stopping use does not itself cancel a subscription.",
    ],
    renewalTitle: "Self-service cancellation",
    renewalBody: "Sign in to the Amavey account used for purchase, then open the customer portal. Select the subscription and choose Cancel. You can also view receipts, restore a canceled renewal, or use other available subscription controls there.",
    portalAction: "Open customer portal",
    emailAction: "Email support instead",
    emailSubject: "Amavey membership cancellation support",
    emailBody: "I need help managing or canceling my Amavey membership renewal.\n\nAccount email: \nPlan: \nReceipt or order reference (if available): \n\nPlease confirm the cancellation and the date my paid access ends.",
    support: "Support",
    refundsTitle: "Refund policy and access after cancellation",
    refundsLead: "Cancellation and refunds are separate requests. All paid membership fees (including initial subscriptions, renewals, and previously purchased one-time passes) are non-refundable once charged, and we do not issue partial or prorated refunds for unused billing time.",
    refundsItems: [
      "Eligible exceptions: Refunds are issued only for verified duplicate charges or billing errors, verified unauthorized charges, or where mandatory applicable consumer law requires a refund or non-waivable statutory withdrawal right.",
      "Time limit: Submit requests for duplicate charges, billing errors, or unauthorized charges within 14 calendar days of the charge date (or any longer statutory period required by law).",
      "How to apply: Email support@amavey.com with your account email, order or receipt reference, charge date and amount, and supporting details. Never email passwords or full payment-card details.",
      "Processing timeframe: We review complete requests and respond within 3 business days. Approved refunds are returned to the original payment method via Waffo Pancake and typically arrive within 5–10 business days; a verified full refund terminates the corresponding membership access immediately.",
    ],
    refundPolicyLink: "Read the full Refund Policy",
    refundPolicy: "Refund Policy",
    terms: "Terms of Service",
    privacy: "Privacy Policy",
    pricing: "current pricing",
  },
  zh: {
    eyebrow: "Amavey 会员支持",
    title: "取消或管理会员",
    intro: "Plus 月付和年付会员会自动续费，直至取消。你可以在安全客户门户自行停止后续扣款，无需发送邮件。已购买的一次性体验会自动到期，无需取消。",
    fixedTitle: "取消后会发生什么",
    fixedItems: [
      "取消会停止后续自动续费，不会立即终止会员。",
      "你仍可继续使用至客户门户所示的当前已付账期结束。",
      "删除 Amavey 账号或停止使用，并不等于已取消订阅。",
    ],
    renewalTitle: "自助退订",
    renewalBody: "登录购买时使用的 Amavey 账号，再打开客户门户。选择对应订阅并点击取消。你也可以在门户查看收据、恢复已取消的续费，或使用其他可用的订阅管理功能。",
    portalAction: "打开客户门户",
    emailAction: "改为联系客服",
    emailSubject: "Amavey 会员退订协助",
    emailBody: "我需要协助管理或取消 Amavey 会员续费。\n\n账号邮箱：\n套餐：\n收据或订单编号（如有）：\n\n请确认已取消续费，并告知已付费使用的截止日期。",
    support: "客服邮箱",
    refundsTitle: "退款政策与取消后的使用",
    refundsLead: "退订与退款是相互独立的请求。所有已支付的会员费用（包括首次订阅、自动续费扣款及此前购买的一次性体验）原则上一律不予退款，也不按剩余未用天数折算退还部分费用。",
    refundsItems: [
      "适用条件（例外情形）：仅在经核实的重复扣款或计费错误、经核实的未经授权扣款，或适用法律另有强制规定的法定退款权／不可豁免的法定撤回权情形下支持退款。",
      "申请时限：重复扣款、计费错误或未经授权扣款需在交易扣款之日起 14 个自然日内提交申请（如适用法律强制规定更长时限，以法律规定为准）。",
      "申请方式：发送邮件至 support@amavey.com，附上账号邮箱、订单编号或支付收据编号、扣款日期与金额及具体原因和凭证；切勿发送密码或完整银行卡信息。",
      "处理周期：收到完整申请后 3 个工作日内完成审核并邮件回复；审核通过后将通过 Waffo Pancake 原路退回至原支付方式，通常 5–10 个工作日内到账。全额退款完成后，对应订单的会员权益将立即终止。",
    ],
    refundPolicyLink: "查看完整退款政策",
    refundPolicy: "退款政策",
    terms: "服务条款",
    privacy: "隐私政策",
    pricing: "当前价格",
  },
} as const;

export default function CancellationContent() {
  const { locale } = useLocale();
  const c = copy[locale];
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState("");
  const cancellationEmail = supportMailto(c.emailSubject, c.emailBody);

  async function handlePortal() {
    if (opening) return;
    setOpening(true);
    setError("");
    try {
      await openWaffoPortal();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Please try again.");
      setOpening(false);
    }
  }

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
          <p className="mt-5 text-sm leading-7 text-[#6e685f]">{c.intro}</p>
        </header>

        <section className="border-b border-[#ded7cc] py-8" aria-labelledby="fixed-period-title">
          <h2 id="fixed-period-title" className="font-serif text-2xl font-semibold">{c.fixedTitle}</h2>
          <div className="mt-5 space-y-3 text-sm leading-7 text-[#6e685f]">
            {c.fixedItems.map((item) => (
              <p key={item} className="flex items-start gap-3"><Check className="mt-1 h-4 w-4 shrink-0 text-[#a34f3d]" />{item}</p>
            ))}
          </div>
        </section>

        <section className="border-b border-[#ded7cc] py-8" aria-labelledby="renewal-title">
          <h2 id="renewal-title" className="font-serif text-2xl font-semibold">{c.renewalTitle}</h2>
          <p className="mt-4 text-sm leading-7 text-[#6e685f]">{c.renewalBody}</p>
          <div className="mt-6 flex flex-col gap-3 sm:flex-row">
            <button type="button" onClick={() => void handlePortal()} disabled={opening} className="flex min-h-12 items-center justify-center gap-2 bg-[#a34f3d] px-5 text-sm font-semibold text-white transition hover:bg-[#893f31] disabled:cursor-wait disabled:opacity-60">
              <ExternalLink className="h-4 w-4" />{opening ? "…" : c.portalAction}
            </button>
            <a href={cancellationEmail} className="flex min-h-12 items-center justify-center gap-2 border border-[#cfc5b7] px-5 text-sm font-semibold text-[#6e685f] hover:text-[#923f30]">
              <Mail className="h-4 w-4" />{c.emailAction}
            </a>
          </div>
          {error && <p className="mt-3 text-sm text-[#923f30]" role="alert">{error}</p>}
          <p className="mt-4 break-all text-xs leading-6 text-[#817a70]">{c.support}: <a className="text-[#923f30] underline underline-offset-4" href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a></p>
        </section>

        <section className="py-8" aria-labelledby="refunds-title">
          <h2 id="refunds-title" className="font-serif text-2xl font-semibold">{c.refundsTitle}</h2>
          <p className="mt-4 text-sm leading-7 text-[#6e685f]">{c.refundsLead}</p>
          <ul className="mt-4 list-disc space-y-2 pl-5 text-sm leading-7 text-[#6e685f]">
            {c.refundsItems.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
          <p className="mt-4 text-sm">
            <Link href="/refund-policy" className="font-medium text-[#923f30] underline underline-offset-4">{c.refundPolicyLink}</Link>
          </p>
        </section>

        <footer className="border border-[#d8cfc2] bg-[#fffdf8] p-5 text-sm leading-7 text-[#6e685f] shadow-[6px_6px_0_#e9e1d6]">
          <Link href="/refund-policy" className="text-[#923f30] underline underline-offset-4">{c.refundPolicy}</Link> · <Link href="/terms" className="text-[#923f30] underline underline-offset-4">{c.terms}</Link> · <Link href="/privacy" className="text-[#923f30] underline underline-offset-4">{c.privacy}</Link> · <Link href="/pricing" className="text-[#923f30] underline underline-offset-4">{c.pricing}</Link>
        </footer>
      </main>
    </div>
  );
}
