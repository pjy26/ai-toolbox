"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useSessionContext } from "@supabase/auth-helpers-react";
import { ArrowRight, ArrowUpRight, Copy, LockKeyhole, MoonStar, Sun, X } from "lucide-react";
import { AmaraSymbol } from "@/components/amara-brand";
import { SiteHeader } from "@/components/site-header";
import { useLocale } from "@/components/locale-provider";
import { useMembership } from "@/components/membership-provider";
import {
  MembershipBenefits, freeBenefits, plusBenefits, premiumBenefits, type Benefit,
} from "@/components/membership-benefits";
import { homeCopy } from "@/lib/home-copy";
import { formatUsd, SUPPORT_EMAIL, type CheckoutPlanId, type MembershipPlan } from "@/lib/membership-plans";
import { trackProductEvent } from "@/lib/product-events";
import { openWaffoCheckout } from "@/lib/waffo-browser";
import home from "../home.module.css";
import s from "./pricing.module.css";

const copy = {
  zh: {
    title: "选择会员方案", period: "付费周期", monthly: "按月", yearly: "按年",
    perMonth: "/ 月", perYear: "/ 年", free: "永久免费", save: "省",
    freeNote: "日常聊天与记忆", plusNote: "在 Free 基础上新增四项功能", premiumNote: "以下功能正在筹备中",
    freeCta: "免费开始聊天", plusCta: "选择 Plus", upcoming: "暂未开放", manage: "管理会员",
    renewal: "以美元计价。Plus 按所选周期自动续费，可随时取消；取消后仍可使用至当前付费周期结束。已支付费用原则上不予退款（经核实的重复扣款、计费错误、未经授权扣款或适用法律另有强制规定除外）。",
    monthlyRenewal: "以美元按月自动续费，可随时取消，已支付费用原则上不予退款。", yearlyRenewal: "以美元按年自动续费，可随时取消，已支付费用原则上不予退款。",
    preview: "看看 Plus 里的手记、信件和梦境", plans: "会员方案对比",
    checkoutError: "暂时无法打开收银台，请稍后重试或联系客服。",
  },
  en: {
    title: "Choose your plan", period: "Billing period", monthly: "Monthly", yearly: "Yearly",
    perMonth: "/ month", perYear: "/ year", free: "Forever free", save: "Save ",
    freeNote: "Everyday chats and memories", plusNote: "Includes Free and four more features", premiumNote: "Planned features",
    freeCta: "Start chatting for free", plusCta: "Choose Plus", upcoming: "Coming soon", manage: "Manage membership",
    renewal: "Prices in USD. Plus renews automatically each month or year. Cancel anytime and keep access through your paid period. Paid fees are non-refundable except for verified duplicate/unauthorized charges, billing errors, or mandatory law.",
    monthlyRenewal: "Renews monthly in USD. Cancel anytime; fees are non-refundable.", yearlyRenewal: "Renews yearly in USD. Cancel anytime; fees are non-refundable.",
    preview: "Preview Chronicles, Letters and Dreams", plans: "Compare plans",
    checkoutError: "Checkout is unavailable. Try again later or contact support.",
  },
} as const;

type Billing = "monthly" | "yearly";

export function PricingView({ plans, initialPlan }: {
  plans: MembershipPlan[];
  initialPlan: CheckoutPlanId | null;
}) {
  const { session, isLoading } = useSessionContext();
  const membership = useMembership();
  const router = useRouter();
  const { t, locale } = useLocale();
  const c = copy[locale];
  const [billing, setBilling] = useState<Billing>(initialPlan === "plus_yearly" ? "yearly" : "monthly");
  const [confirming, setConfirming] = useState(!!initialPlan);
  const monthly = plans.find(plan => plan.id === "plus_monthly")!;
  const yearly = plans.find(plan => plan.id === "plus_yearly")!;
  const plus = billing === "monthly" ? monthly : yearly;
  const premium = plans.find(plan => plan.id === `premium_${billing}`)!;
  const period = billing === "monthly" ? c.perMonth : c.perYear;
  const saved = Math.round(100 * (1 - yearly.price / (12 * monthly.price)));
  const waiting = isLoading || (!!session && membership.loading);

  function choosePlus() {
    if (!session) {
      router.push(`/login?redirectTo=${encodeURIComponent("/pricing?plan=" + plus.id)}`);
      return;
    }
    setConfirming(true);
  }

  function dismiss() {
    setConfirming(false);
    if (initialPlan) router.replace("/pricing", { scroll: false });
  }

  return (
    <div className={`${home.page} ${s.page}`} lang={locale === "zh" ? "zh-CN" : "en"}>
      <SiteHeader t={homeCopy[locale]} signedIn={!!session} />
      <main className={s.main}>
        <div className={s.intro}>
          <h1>{c.title}</h1>
          <div className={s.period} role="group" aria-label={c.period}>
            {(["monthly", "yearly"] as const).map(value => (
              <button key={value} type="button" aria-pressed={billing === value}
                onClick={() => setBilling(value)}>
                {c[value]}
                {value === "yearly" && <span>{c.save}{saved}%</span>}
              </button>
            ))}
          </div>
        </div>
        <section className={s.tiers} aria-label={c.plans}>
          <Tier name="Free" price="$0" period={c.free} note={c.freeNote} features={freeBenefits[locale]}>
            <Link className={s.action} href={session ? "/chat" : "/login?redirect=/chat"}>
              {session ? homeCopy[locale].back : c.freeCta}
            </Link>
          </Tier>
          <Tier name="Plus" price={formatUsd(plus.price)} period={period} note={c.plusNote} features={plusBenefits[locale]}>
            {membership.isMember ? (
              <Link className={s.action} href="/cancellation">{c.manage}<ArrowRight size={17} /></Link>
            ) : (
              <button className={s.action} type="button" onClick={choosePlus} disabled={waiting || !plus.available}>
                {c.plusCta}<ArrowRight size={17} aria-hidden="true" />
              </button>
            )}
            {!membership.isMember && (
              <span className={s.mobileRenewal}>{billing === "monthly" ? c.monthlyRenewal : c.yearlyRenewal}</span>
            )}
          </Tier>
          <Tier name="Premium" price={formatUsd(premium.price)} period={period} note={c.premiumNote} features={premiumBenefits[locale]}>
            <button className={s.action} type="button" disabled>
              <LockKeyhole size={15} aria-hidden="true" />{c.upcoming}
            </button>
          </Tier>
        </section>
        <div className={s.note}>
          <p>{c.renewal}</p>
          <Link href="/refund-policy">{t.pricing.refundPolicy}</Link>
          <Link href="/cancellation">{t.pricing.cancelMembership}</Link>
        </div>
        <Link className={s.preview} href="/#dreams">
          <AmaraSymbol size={23} decorative />{c.preview}<ArrowUpRight size={17} aria-hidden="true" />
        </Link>
      </main>
      <footer className={s.footer}>
        <Link href="/contact">{t.pricing.contact}</Link>
        <Link href="/terms">{t.login.terms}</Link>
        <Link href="/privacy">{t.pricing.privacy}</Link>
        <Link href="/refund-policy">{t.pricing.refundPolicy}</Link>
        <Link href="/cancellation">{homeCopy[locale].policies[2]}</Link>
        <Link href="/content-policy">{t.login.contentPolicy}</Link>
      </footer>
      {confirming && session && !waiting && !membership.isMember && plus.available && (
        <Checkout plan={plus} period={period} onDismiss={dismiss} />
      )}
    </div>
  );
}

const artwork = { Free: "morning", Plus: "sunset", Premium: "midnight" };

function Tier({ name, price, period, note, features, children }: {
  name: keyof typeof artwork;
  price: string;
  period: string;
  note: string;
  features: readonly Benefit[];
  children: ReactNode;
}) {
  return (
    <article className={s.tier} data-plan={name} aria-labelledby={name}>
      <div className={s.scene}>
        <img alt="" src={`/brand/tide-${artwork[name]}.webp`} />
        <h2 id={name}>
          {name === "Plus" ? <AmaraSymbol size={30} decorative /> : name === "Free"
            ? <Sun size={25} strokeWidth={1.5} aria-hidden="true" />
            : <MoonStar size={24} strokeWidth={1.5} aria-hidden="true" />}
          {name}
        </h2>
        <div className={s.price} aria-live="polite" aria-atomic="true">
          <strong key={price}>{price}</strong> {period}
        </div>
      </div>
      <div className={s.contents}>
        <p>{note}</p>
        <MembershipBenefits items={features} className={s.list} />
        {children}
      </div>
    </article>
  );
}

function Checkout({ plan, period, onDismiss }: {
  plan: MembershipPlan;
  period: string;
  onDismiss: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { t, locale } = useLocale();
  const [copied, setCopied] = useState(false);
  const [isPaying, setIsPaying] = useState(false);
  const [error, setError] = useState("");
  const price = formatUsd(plan.price);

  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);

  async function checkout() {
    if (isPaying) return;
    setIsPaying(true);
    setError("");
    void trackProductEvent("checkout_started", { locale, details: { planId: plan.id } });
    try {
      await openWaffoCheckout(plan.id, locale);
    } catch {
      void trackProductEvent("checkout_failed", { locale, details: { planId: plan.id, reason: "checkout_request_failed" } });
      setError(copy[locale].checkoutError);
      setIsPaying(false);
    }
  }

  return (
    <dialog className={s.checkout} ref={dialog} aria-labelledby="order-title"
      onCancel={e => { e.preventDefault(); if (!isPaying) onDismiss(); }}
      onClick={e => { if (e.target === e.currentTarget && !isPaying) onDismiss(); }}>
      <div>
        <button className={s.close} type="button" aria-label={t.pricing.close} onClick={onDismiss} disabled={isPaying}>
          <X size={20} />
        </button>
        <h2 id="order-title"><AmaraSymbol size={28} decorative />Plus</h2>
        <div className={s.price}><strong>{price}</strong> USD {period}</div>
        <p>{t.pricing.paymentInstructions}</p>
        <button type="button" className={s.action} disabled={isPaying} onClick={checkout}>
          {isPaying ? "…" : t.pricing.paymentTitle}<ArrowRight size={17} aria-hidden="true" />
        </button>
        {error && <p role="alert">{error}</p>}
        <p>{t.pricing.activationNote}</p>
        <p>
          <Link href="/refund-policy">{t.pricing.refundPolicy}</Link>
          {" · "}
          <Link href="/cancellation">{t.pricing.cancelMembership}</Link>
          {" · "}
          <Link href="/terms">{t.login.terms}</Link>
        </p>
        <div className={s.support}>
          <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>
          <button type="button" onClick={async () => {
            try { await navigator.clipboard.writeText(SUPPORT_EMAIL); setCopied(true); }
            catch { setCopied(false); }
          }}><Copy size={14} />{copied ? t.pricing.copied : t.pricing.copy}</button>
          <p>{t.pricing.supportNote}</p>
        </div>
      </div>
    </dialog>
  );
}
