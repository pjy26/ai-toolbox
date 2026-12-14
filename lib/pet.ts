export type Pet = {
  name: string;
  adopted_at: string;
  show_in_chronicles: boolean;
};

export type PetResponse = { pet: Pet | null };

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
