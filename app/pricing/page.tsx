import { isCheckoutPlanId, membershipPlans } from "@/lib/membership-plans";
import { PricingView } from "./pricing-view";

export const metadata = { title: "Amavey · Membership plans" };

export default async function PricingPage({ searchParams }: {
  searchParams: Promise<{ plan?: string | string[] }>;
}) {
  const { plan } = await searchParams;
  return <PricingView plans={membershipPlans()} initialPlan={isCheckoutPlanId(plan) ? plan : null} />;
}
