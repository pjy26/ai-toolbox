import { NextResponse } from "next/server";
import { MEMBERSHIP_CURRENCY, membershipPlans } from "@/lib/membership-plans";

export function GET() {
  return NextResponse.json(
    { currency: MEMBERSHIP_CURRENCY, plans: membershipPlans() },
    { headers: { "Cache-Control": "no-store" } },
  );
}
