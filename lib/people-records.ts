import type { Locale } from "@/lib/i18n";
import { findMemoryTextMatch } from "@/lib/memory-reliability";

export interface PersonUpdate {
  text: string;
  at?: string | null;
  source_message_id?: string | null;
  voice_turn_id?: string | null;
}

export interface ImportantPerson {
  id: string;
  name: string;
  relation: string;
  updates: PersonUpdate[];
  updated_at: string | null;
  extraDetails: Array<[string, string]>;
  keepPerson?: boolean;
  voiceRelationTurnId?: string;
}

export interface RawStoredPerson {
  id?: string;
  name: string;
  relation?: string;
  notes?: string;
  updates?: PersonUpdate[];
  source_message_id?: string | null;
  updated_at?: string;
  [key: string]: unknown;
}

function asText(value: unknown): string {
  if (typeof value === "string") {
    return value
      .replace(/约用户/g, "约你")
      .replace(/和用户/g, "和你")
      .replace(/跟用户/g, "跟你")
      .replace(/给用户/g, "给你")
      .replace(/对用户/g, "对你")
      .replace(/向用户/g, "向你")
      .replace(/让用户/g, "让你")
      .replace(/(?:这位|该)?用户/g, "你")
      .replace(/\b(?:the|this)\s+user\b/gi, "you")
      .trim();
  }
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) return value.map(asText).filter(Boolean).join("、");
  return "";
}

export function normalizePersonKey(name: string): string {
  return name.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ");
}

function stablePersonId(rawId: unknown, name: string, index: number): string {
  if (typeof rawId === "string" && rawId.trim()) return rawId.trim();
  const encoded = Buffer.from(normalizePersonKey(name), "utf8").toString("base64url").slice(0, 32);
  return `person_${encoded || index}`;
}

const RESERVED_KEYS = new Set([
  "id",
  "name",
  "姓名",
  "名字",
  "nickname",
  "relation",
  "relationship",
  "关系",
  "notes",
  "备注",
  "description",
  "描述",
  "updates",
  "source_message_id",
  "keep_person",
  "voice_relation_turn_id",
  "updated_at",
  "created_at",
]);

function dedupeUpdates(updates: PersonUpdate[]): PersonUpdate[] {
  const kept: PersonUpdate[] = [];
  for (const item of updates) {
    const clean = item.text.trim();
    if (!clean) continue;
    if (findMemoryTextMatch(clean, kept.map((entry) => entry.text))?.relation === "exact") {
      continue;
    }
    if (kept.some((entry) => entry.text.trim() === clean)) continue;
    kept.push({
      text: clean,
      at: item.at || null,
      source_message_id: item.source_message_id || null,
      ...(item.voice_turn_id ? { voice_turn_id: item.voice_turn_id } : {}),
    });
  }
  return kept;
}

/** Normalizes legacy string/object records and structured timeline records into one consistent list. */
export function normalizePeopleList(value: unknown): ImportantPerson[] {
  if (!Array.isArray(value)) return [];
  const merged = new Map<string, ImportantPerson>();

  value.forEach((raw, index) => {
    if (typeof raw === "string") {
      const name = raw.trim();
      if (!name) return;
      const key = normalizePersonKey(name);
      if (!merged.has(key)) {
        merged.set(key, {
          id: stablePersonId(null, name, index),
          name,
          relation: "",
          updates: [],
          updated_at: null,
          extraDetails: [],
        });
      }
      return;
    }
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return;
    const record = raw as Record<string, unknown>;
    const name = asText(record.name ?? record.姓名 ?? record.名字 ?? record.nickname);
    if (!name) return;

    const relation = asText(record.relation ?? record.relationship ?? record.关系);
    const updatedAt = asText(record.updated_at ?? record.created_at) || null;
    const sourceMessageId = typeof record.source_message_id === "string" ? record.source_message_id : null;

    const rawUpdates: PersonUpdate[] = [];
    if (Array.isArray(record.updates)) {
      for (const entry of record.updates) {
        if (typeof entry === "string" && entry.trim()) {
          rawUpdates.push({ text: entry.trim(), at: updatedAt });
        } else if (entry && typeof entry === "object") {
          const item = entry as Record<string, unknown>;
          const text = asText(item.text ?? item.note ?? item.quote);
          if (text) {
            rawUpdates.push({
              text,
              at: asText(item.at ?? item.created_at) || updatedAt,
              source_message_id: typeof item.source_message_id === "string" ? item.source_message_id : null,
              ...(typeof item.voice_turn_id === "string" && item.voice_turn_id
                ? { voice_turn_id: item.voice_turn_id }
                : {}),
            });
          }
        }
      }
    }

    for (const field of ["notes", "备注", "description", "描述"] as const) {
      const content = asText(record[field]);
      if (content) {
        rawUpdates.push({ text: content, at: updatedAt, source_message_id: sourceMessageId });
      }
    }

    const extraDetails: Array<[string, string]> = Object.entries(record)
      .filter(([key]) => !RESERVED_KEYS.has(key))
      .map(([key, item]) => [key, asText(item)] as [string, string])
      .filter(([, item]) => Boolean(item));

    const key = normalizePersonKey(name);
    const existing = merged.get(key);
    if (existing) {
      if (!existing.relation && relation) existing.relation = relation;
      existing.updates = dedupeUpdates([...existing.updates, ...rawUpdates]);
      if (updatedAt && (!existing.updated_at || Date.parse(updatedAt) > Date.parse(existing.updated_at))) {
        existing.updated_at = updatedAt;
      }
      for (const detail of extraDetails) {
        if (!existing.extraDetails.some(([k, v]) => k === detail[0] && v === detail[1])) {
          existing.extraDetails.push(detail);
        }
      }
    } else {
      merged.set(key, {
        id: stablePersonId(record.id, name, index),
        name,
        relation,
        ...(record.keep_person === true && { keepPerson: true }),
        ...(typeof record.voice_relation_turn_id === "string" && { voiceRelationTurnId: record.voice_relation_turn_id }),
        updates: dedupeUpdates(rawUpdates),
        updated_at: updatedAt,
        extraDetails,
      });
    }
  });

  return Array.from(merged.values());
}

/** Converts normalized people back into compact JSONB format compatible with legacy readers and DB triggers. */
export function serializePeopleList(people: ImportantPerson[]): RawStoredPerson[] {
  return people.map((person) => {
    const latest = person.updates[0];
    const obj: RawStoredPerson = {
      id: person.id,
      name: person.name,
      ...(person.keepPerson && { keep_person: true }),
      ...(person.voiceRelationTurnId && { voice_relation_turn_id: person.voiceRelationTurnId }),
      ...(person.relation ? { relation: person.relation } : {}),
      ...(latest ? { notes: latest.text } : {}),
      ...(person.updates.length > 0 ? { updates: person.updates.slice(0, 20) } : {}),
      ...(latest?.source_message_id ? { source_message_id: latest.source_message_id } : {}),
      ...(person.updated_at ? { updated_at: person.updated_at } : {}),
    };
    for (const [k, v] of person.extraDetails) {
      if (!(k in obj)) obj[k] = v;
    }
    return obj;
  });
}

export interface ExtractedPersonInput {
  name: string;
  quote: string;
  relation?: string;
}

/**
 * Merges newly extracted people mentions into the existing array:
 * - Existing person: prepends new verbatim update & fills missing relation (never ignored!)
 * - New person: appended only when within plan limit (`maxPeople === null` or current < maxPeople)
 */
export function mergeExtractedPeople(
  rawExisting: unknown,
  extracted: ExtractedPersonInput[],
  options: {
    sourceMessageId: string | null;
    voiceTurnId?: string | null;
    nowIso: string;
    maxPeople: number | null;
  },
): { people: ImportantPerson[]; changed: boolean } {
  const list = normalizePeopleList(rawExisting);
  let changed = false;

  for (const mention of extracted) {
    const name = mention.name.trim();
    const quote = mention.quote.trim();
    const relation = (mention.relation || "").trim();
    if (!name || !quote) continue;

    const key = normalizePersonKey(name);
    const existing = list.find((person) => normalizePersonKey(person.name) === key);
    if (existing) {
      if (options.voiceTurnId && !existing.updates.length) existing.keepPerson = true;
      if (relation && !existing.relation) {
        if (options.voiceTurnId) existing.voiceRelationTurnId = options.voiceTurnId;
        existing.relation = relation;
        changed = true;
      }
      const alreadyHasQuote = existing.updates.some((item) => item.text.trim() === quote);
      if (!alreadyHasQuote) {
        existing.updates = dedupeUpdates([
          {
            text: quote,
            at: options.nowIso,
            source_message_id: options.sourceMessageId,
            ...(options.voiceTurnId ? { voice_turn_id: options.voiceTurnId } : {}),
          },
          ...existing.updates,
        ]).slice(0, 20);
        existing.updated_at = options.nowIso;
        changed = true;
      }
    } else if (options.maxPeople === null || list.length < options.maxPeople) {
      list.push({
        id: stablePersonId(null, name, list.length),
        name,
        relation,
        ...(relation && options.voiceTurnId && { voiceRelationTurnId: options.voiceTurnId }),
        updates: [
          {
            text: quote,
            at: options.nowIso,
            source_message_id: options.sourceMessageId,
            ...(options.voiceTurnId ? { voice_turn_id: options.voiceTurnId } : {}),
          },
        ],
        updated_at: options.nowIso,
        extraDetails: [],
      });
      changed = true;
    }
  }

  return { people: list, changed };
}

export interface FormatPeopleOptions {
  contextText?: string;
  maxMentioned?: number;
  maxUnmentioned?: number;
}

function personHeader(person: ImportantPerson, locale: Locale): string {
  return person.relation
    ? (locale === "en" ? `${person.name} (${person.relation})` : `${person.name}（${person.relation}）`)
    : person.name;
}

function isPersonMentionedInContext(person: ImportantPerson, lowerContext: string): boolean {
  if (!lowerContext) return false;
  const nameKey = person.name.trim().toLowerCase();
  if (nameKey && lowerContext.includes(nameKey)) return true;
  const relKey = person.relation.trim().toLowerCase();
  return relKey.length >= 2 && lowerContext.includes(relKey);
}

/**
 * Formats important people naturally for the conversation system prompt:
 * - People mentioned in the active turn/context get full recent details (up to maxMentioned).
 * - Unmentioned people are capped to maxUnmentioned brief entries so large social graphs
 *   never flood prompt attention on unrelated turns.
 */
export function formatPeopleForPrompt(
  raw: unknown,
  locale: Locale,
  options: FormatPeopleOptions = {},
): string {
  const people = normalizePeopleList(raw);
  if (people.length === 0) return "";
  const separator = locale === "en" ? "; " : "；";
  const maxMentioned = options.maxMentioned ?? 3;
  const maxUnmentioned = options.maxUnmentioned ?? 3;
  const lowerContext = (options.contextText || "").trim().toLowerCase();

  const sortByRecency = (a: ImportantPerson, b: ImportantPerson) =>
    (Date.parse(b.updated_at || "") || 0) - (Date.parse(a.updated_at || "") || 0);

  if (!lowerContext && people.length <= maxUnmentioned) {
    return people
      .map((person) => {
        const header = personHeader(person, locale);
        const latestNotes = person.updates.slice(0, 2).map((u) => u.text);
        const extras = person.extraDetails.slice(0, 2).map(([k, v]) => `${k}: ${v}`);
        const details = [...latestNotes, ...extras].join(" / ");
        return details ? `${header}: ${details}` : header;
      })
      .join(separator);
  }

  const mentioned = people.filter((p) => isPersonMentionedInContext(p, lowerContext)).slice(0, maxMentioned);
  const mentionedIds = new Set(mentioned.map((p) => p.id));
  const unmentioned = people
    .filter((p) => !mentionedIds.has(p.id))
    .sort(sortByRecency)
    .slice(0, maxUnmentioned);

  const formattedMentioned = mentioned.map((person) => {
    const header = personHeader(person, locale);
    const latestNotes = person.updates.slice(0, 2).map((u) => u.text);
    const extras = person.extraDetails.slice(0, 2).map(([k, v]) => `${k}: ${v}`);
    const details = [...latestNotes, ...extras].join(" / ");
    return details ? `${header}: ${details}` : header;
  });

  const formattedUnmentioned = unmentioned.map((person) => {
    const header = personHeader(person, locale);
    // Keep 1 short latest note when total social list is small (<= 2), otherwise header-only index.
    if (people.length <= 2 && person.updates[0]?.text) {
      return `${header}: ${person.updates[0].text}`;
    }
    return header;
  });

  return [...formattedMentioned, ...formattedUnmentioned].join(separator);
}
