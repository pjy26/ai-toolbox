import { createHash, timingSafeEqual } from "node:crypto";

export type BetaSignupGateResult =
  | {
      allowed: true;
      inviteVerified: boolean;
      skipEmailConfirm: boolean;
    }
  | {
      allowed: false;
      status: 403 | 503;
      code: "INVALID_INVITE_CODE" | "BETA_CAPACITY_REACHED" | "BETA_GATE_UNAVAILABLE";
    };

export function parseInviteCodes(raw: string | null | undefined): string[] {
  if (!raw) return [];
  return Array.from(
    new Set(
      raw
        .split(/[,\n]+/)
        .map((code) => code.trim().toUpperCase())
        .filter(Boolean),
    ),
  );
}

export function parseBetaMaxUsers(raw: string | null | undefined): number | null {
  if (!raw || !raw.trim()) return null;
  const parsed = Number(raw.trim());
  if (!Number.isInteger(parsed) || parsed < 1) return null;
  return parsed;
}

function digestCode(code: string): Buffer {
  return createHash("sha256").update(code, "utf8").digest();
}

export function matchesInviteCode(
  supplied: string | null | undefined,
  allowedCodes: readonly string[],
): boolean {
  const normalized = typeof supplied === "string" ? supplied.trim().toUpperCase() : "";
  if (!normalized || allowedCodes.length === 0) return false;
  const suppliedHash = digestCode(normalized);
  let matched = false;
  for (const allowed of allowedCodes) {
    if (timingSafeEqual(suppliedHash, digestCode(allowed))) {
      matched = true;
    }
  }
  return matched;
}

export function evaluateBetaSignupGate({
  suppliedCode,
  currentUserCount,
  env = process.env,
}: {
  suppliedCode?: string | null;
  currentUserCount?: number | null;
  env?: Record<string, string | undefined>;
}): BetaSignupGateResult {
  const allowedCodes = parseInviteCodes(env.BETA_INVITE_CODES);
  const maxUsers = parseBetaMaxUsers(env.BETA_MAX_USERS);

  if (maxUsers !== null) {
    if (typeof currentUserCount !== "number" || !Number.isFinite(currentUserCount) || currentUserCount < 0) {
      return { allowed: false, status: 503, code: "BETA_GATE_UNAVAILABLE" };
    }
    if (currentUserCount >= maxUsers) {
      return { allowed: false, status: 403, code: "BETA_CAPACITY_REACHED" };
    }
  }

  if (allowedCodes.length > 0) {
    if (!matchesInviteCode(suppliedCode, allowedCodes)) {
      return { allowed: false, status: 403, code: "INVALID_INVITE_CODE" };
    }
  }

  const inviteVerified = allowedCodes.length > 0;
  return {
    allowed: true,
    inviteVerified,
    // Only allow skipping confirmation emails when an invite code gate is active and verified.
    skipEmailConfirm: inviteVerified && env.BETA_SKIP_EMAIL_CONFIRM === "true",
  };
}
