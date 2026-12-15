export type Pet = {
  /** Dedicated nickname. The IP name Mamo is fixed even when this changes. */
  name: string;
  adoption_turn_id: string | null;
  adopted_on: string | null;
  adopted_at: string;
  show_in_chronicles: boolean;
};

export type PetResponse = { pet: Pet | null; invite_turn_id: string | null; declined: boolean };
export type MamoContext = PetResponse & {
  met: boolean;
  invited: boolean;
  memories: Partial<Record<"mamo.identity" | "mamo.play", string>> | null;
};

export const mamoEffects = ["invite", "pat", "nap", "letter", "idle"] as const;
export type MamoEffect = typeof mamoEffects[number];
export type MamoPresentation = { turnId: string; effect: MamoEffect };
export function readMamoPresentation(value: unknown): MamoPresentation | undefined {
  const v = value as Partial<MamoPresentation> | null;
  if (v && typeof v.turnId === "string" && v.effect && mamoEffects.includes(v.effect)) {
    return { turnId: v.turnId, effect: v.effect };
  }
}

export function adoptionDate(pet: Pet, locale: "zh" | "en") {
  return new Intl.DateTimeFormat(locale === "zh" ? "zh-CN" : "en-US", {
    year: "numeric", month: "long", day: "numeric", ...(pet.adopted_on ? { timeZone: "UTC" } : {}),
  }).format(new Date(pet.adopted_on || pet.adopted_at));
}

export function normalizePetName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const name = value.normalize("NFC").trim();
  // Use the same Unicode code point count as Postgres char_length.
  if (Array.from(name).length > 20 || !/^[\p{L}\p{N}][\p{L}\p{N}\p{M} '’·-]*$/u.test(name)) return null;
  return name;
}

export function parsePetUpdate(body: unknown) {
  if (!body || typeof body !== "object" || Object.keys(body).length !== 1) return null;
  if ("name" in body) {
    const name = normalizePetName(body.name);
    return name ? { name } : null;
  }
  if ("show_in_chronicles" in body && typeof body.show_in_chronicles === "boolean") {
    return { show_in_chronicles: body.show_in_chronicles };
  }
  return null;
}
