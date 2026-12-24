export const SUPPORT_EMAIL = "admin@amarapjy.xyz";
export const MEMBERSHIP_CURRENCY = "USD" as const;

export type MembershipTier = "free" | "plus" | "premium";
export type CheckoutPlanId = "plus_monthly" | "plus_yearly";
export type CatalogPlanId = CheckoutPlanId | "plus_trial" | "premium_monthly" | "premium_yearly";
export type LegacyMembershipPlanId = "weekly" | "monthly" | "yearly";
export type MembershipPlanId = CatalogPlanId | LegacyMembershipPlanId;

export type MembershipPlan = {
  id: CatalogPlanId;
  tier: Exclude<MembershipTier, "free">;
  name: string;
  price: number;
  regularPrice?: number;
  period: string;
  popular: boolean;
  hint: string;
  available: boolean;
  autoRenew: boolean;
};

export const MEMBERSHIP_PLANS: MembershipPlan[] = [
  {
    // Retained for existing receipts, webhooks and manual grants only.
    id: "plus_trial",
    tier: "plus",
    name: "Plus · one-week experience",
    price: 0.99,
    period: "/ one week",
    popular: false,
    hint: "One week of Plus, with no automatic renewal",
    available: false,
    autoRenew: false,
  },
  {
    id: "plus_monthly",
    tier: "plus",
    name: "Plus Monthly",
    price: 6.99,
    period: "/ month",
    popular: true,
    hint: "A relationship that keeps unfolding",
    available: true,
    autoRenew: true,
  },
  {
    id: "plus_yearly",
    tier: "plus",
    name: "Plus Yearly",
    price: 59.99,
    period: "/ year",
    popular: true,
    hint: "A year of growing together",
    available: true,
    autoRenew: true,
  },
  {
    id: "premium_monthly",
    tier: "premium",
    name: "Premium Monthly",
    price: 12.99,
    period: "/ month",
    popular: false,
    hint: "Deeper understanding, currently in development",
    available: false,
    autoRenew: true,
  },
  {
    id: "premium_yearly",
    tier: "premium",
    name: "Premium Yearly",
    price: 109.99,
    period: "/ year",
    popular: false,
    hint: "Deeper understanding, currently in development",
    available: false,
    autoRenew: true,
  },
];

// Premium is visible for comparison. Retired offers are never published.
export function membershipPlans(): MembershipPlan[] {
  return MEMBERSHIP_PLANS.filter((plan) => plan.id !== "plus_trial");
}

export function membershipTier(membershipType: string | null | undefined): MembershipTier {
  if (membershipType === "premium_monthly" || membershipType === "premium_yearly") return "premium";
  if (membershipType && membershipType !== "free") return "plus";
  return "free";
}

export function isMembershipPlanId(value: unknown): value is MembershipPlanId {
  return value === "weekly" || value === "monthly" || value === "yearly" || MEMBERSHIP_PLANS.some((plan) => plan.id === value);
}

export function isCheckoutPlanId(value: unknown): value is CheckoutPlanId {
  return (value === "plus_monthly" || value === "plus_yearly") &&
    MEMBERSHIP_PLANS.some((plan) => plan.id === value && plan.available);
}

export function formatUsd(price: number) {
  return `$${price.toFixed(2)}`;
}

export function supportMailto(subject: string, body: string) {
  return `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}
