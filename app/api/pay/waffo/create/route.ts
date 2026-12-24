import { NextResponse } from "next/server";
import { createServerAdminClient } from "@/lib/supabase";
import { getAuthUser } from "@/lib/auth";
import { MEMBERSHIP_PLANS, isCheckoutPlanId } from "@/lib/membership-plans";
import { generateOrderNo } from "@/lib/utils";
import { getWaffoClient, siteUrl, waffoPriceSnapshot, waffoProductId, waffoStoreId } from "@/lib/waffo";

export const runtime = "nodejs";

export async function POST(req: Request) {
  const user = await getAuthUser();
  if (!user) return NextResponse.json({ error: "Please sign in first." }, { status: 401 });

  let body: { planId?: unknown; locale?: unknown };
  try { body = await req.json(); } catch { return NextResponse.json({ error: "Invalid request." }, { status: 400 }); }
  const plan = MEMBERSHIP_PLANS.find((item) => item.id === body.planId);
  if (!plan) return NextResponse.json({ error: "Unknown membership plan." }, { status: 400 });
  if (!isCheckoutPlanId(plan.id)) {
    return NextResponse.json({ error: "This plan is not available for purchase.", code: "PLAN_UNAVAILABLE" }, { status: 409 });
  }
  const planId = plan.id;
  const locale = body.locale === "zh" ? "zh-Hans" : "en";
  // Orders are server-owned; browser roles have read-only access.
  const supabase = createServerAdminClient();

  const { data: currentSubscriptions, error: subscriptionError } = await supabase
    .from("orders").select("id").eq("user_id", user.id).eq("provider", "waffo")
    // One-time receipts can still be marked active after the access period ends.
    .or("plan_id.is.null,plan_id.neq.plus_trial,current_period_end.gt." + new Date().toISOString())
    .in("subscription_status", ["active", "canceling", "past_due"]).limit(1);
  if (subscriptionError) {
    console.error("Unable to verify current Waffo subscription", subscriptionError.message);
    return NextResponse.json({ error: "Membership status is temporarily unavailable." }, { status: 503 });
  }
  if (currentSubscriptions?.length) {
    try {
      const { portalUrl } = await getWaffoClient().auth.createCustomerPortalLink({ storeId: waffoStoreId(), buyerIdentity: user.id });
      return NextResponse.json({ portalUrl }, { headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
    } catch (error) {
      console.error("Existing-subscription portal creation failed", error instanceof Error ? error.message : "Unknown error");
      return NextResponse.json({ error: "The membership portal is temporarily unavailable." }, { status: 503 });
    }
  }

  const orderNo = generateOrderNo();
  const { error: insertError } = await supabase.from("orders").insert({
    user_id: user.id,
    order_no: orderNo,
    type: "membership",
    amount: plan.price,
    membership_months: planId === "plus_monthly" ? 1 : planId === "plus_yearly" ? 12 : null,
    membership_weeks: null,
    status: "pending",
    provider: "waffo",
    plan_id: planId,
    currency: "USD",
    auto_renew: plan.autoRenew,
    subscription_status: "pending",
  });
  if (insertError) {
    console.error("Unable to create Waffo order", insertError.message);
    return NextResponse.json({ error: "Could not create the order." }, { status: 500 });
  }

  try {
    const result = await getWaffoClient().checkout.authenticated.create({
      productId: waffoProductId(planId),
      currency: "USD",
      buyerIdentity: user.id,
      buyerEmail: user.email || undefined,
      priceSnapshot: waffoPriceSnapshot(planId),
      successUrl: siteUrl("/chat?payment=success"),
      expiresInSeconds: 3600,
      darkMode: false,
      language: locale,
      orderMerchantExternalId: orderNo,
      metadata: { orderNo, userId: user.id, planId },
    }, { idempotencyKey: `checkout-${orderNo}` });

    const { error: sessionError } = await supabase.from("orders").update({ provider_session_id: result.sessionId }).eq("order_no", orderNo).eq("user_id", user.id);
    if (sessionError) console.error("Unable to save Waffo checkout session", sessionError.message);
    return NextResponse.json({ orderNo, checkoutUrl: result.checkoutUrl }, { headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
  } catch (error) {
    await supabase.from("orders").update({ status: "failed", subscription_status: "checkout_failed" }).eq("order_no", orderNo).eq("user_id", user.id);
    console.error("Waffo checkout creation failed", error instanceof Error ? error.message : "Unknown error");
    return NextResponse.json({ error: "Checkout is temporarily unavailable. Please try again." }, { status: 503 });
  }
}
