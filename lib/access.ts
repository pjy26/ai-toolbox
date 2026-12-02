import type { MembershipTier } from "@/lib/membership-plans";

export type ConsoleFeature = "today" | "about" | "people" | "moments" | "dreams" | "letters" | "insights";

const PLUS_FEATURES = new Set<ConsoleFeature>(["moments", "dreams", "letters"]);
const PREMIUM_FEATURES = new Set<ConsoleFeature>(["insights"]);

export const MAX_PINNED_MEMORIES = 12;

export function requiredTierForFeature(feature: ConsoleFeature): MembershipTier {
  if (PREMIUM_FEATURES.has(feature)) return "premium";
  if (PLUS_FEATURES.has(feature)) return "plus";
  return "free";
}

export function canAccessConsoleFeature(tier: MembershipTier, feature: ConsoleFeature) {
  if (PREMIUM_FEATURES.has(feature)) return tier === "premium";
  if (PLUS_FEATURES.has(feature)) return tier === "plus" || tier === "premium";
  return true;
}

/** Core Memory Pinning (zero-decay Tier 0 prompt lock) is a Premium memory-sovereignty privilege. */
export function canPinMemories(tier: MembershipTier) {
  return tier === "premium";
}

export function importantPeopleLimit(tier: MembershipTier) {
  return tier === "free" ? 1 : null;
}

export function limitImportantPeople<T>(people: T[], tier: MembershipTier) {
  const limit = importantPeopleLimit(tier);
  return limit === null ? people : people.slice(0, limit);
}

export const MEMBERSHIP_REQUIRED_CODE = "PLUS_REQUIRED";
export const PREMIUM_REQUIRED_CODE = "PREMIUM_REQUIRED";
