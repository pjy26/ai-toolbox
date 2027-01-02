import type { Locale } from "@/lib/i18n";
import { isUnsafeRelationshipMemory } from "@/lib/memory-reliability";

export type MemoryCategoryId =
  | "care"
  | "lifestyle"
  | "interests"
  | "ongoing"
  | "background";

export type MemoryCategoryMeta = {
  id: MemoryCategoryId;
  keyPrefix: string;
  zh: {
    title: string;
    shortTitle: string;
    subtitle: string;
    placeholder: string;
  };
  en: {
    title: string;
    shortTitle: string;
    subtitle: string;
    placeholder: string;
  };
};

export const MEMORY_CATEGORIES: readonly MemoryCategoryMeta[] = [
  {
    id: "care",
    keyPrefix: "care",
    zh: {
      title: "相处边界与雷区",
      shortTitle: "相处边界",
      subtitle: "过敏忌口、身体不适、聊天雷区，以及你低落时希望被陪伴的方式。这里的每一条都会在对话中优先照顾你。",
      placeholder: "例如：我难过的时候先听我说，不要急着给建议；对海鲜过敏",
    },
    en: {
      title: "Care & boundaries",
      shortTitle: "Boundaries",
      subtitle: "Allergies, sensitivities, topics to handle gently, and what helps when you feel low. These actively guide Amavey’s replies.",
      placeholder: "e.g., When I’m venting, just listen before offering advice; allergic to shellfish",
    },
  },
  {
    id: "lifestyle",
    keyPrefix: "lifestyle",
    zh: {
      title: "日常节奏与口味",
      shortTitle: "日常与口味",
      subtitle: "偏爱的吃喝、作息规律，以及让你感到舒服放松的日常习惯。",
      placeholder: "例如：爱喝冰美式但讨厌香菜；习惯深夜独处听雨声放松",
    },
    en: {
      title: "Daily rhythm & tastes",
      shortTitle: "Daily & tastes",
      subtitle: "Favorite foods and drinks, sleep patterns, and the everyday habits that help you recharge.",
      placeholder: "e.g., Love iced americano, dislike cilantro; recharge best on quiet evenings alone",
    },
  },
  {
    id: "interests",
    keyPrefix: "interests",
    zh: {
      title: "热爱与审美",
      shortTitle: "热爱与审美",
      subtitle: "喜欢的音乐、影视、书籍、游戏、运动、宠物与想去的地方。",
      placeholder: "例如：喜欢独立民谣和胶片摄影，一直想去京都看秋叶",
    },
    en: {
      title: "Passions & aesthetics",
      shortTitle: "Passions",
      subtitle: "Music, films, books, games, sports, pets, and places you love or hope to visit.",
      placeholder: "e.g., Into film photography and indie folk; hoping to visit Kyoto in autumn",
    },
  },
  {
    id: "ongoing",
    keyPrefix: "ongoing",
    zh: {
      title: "近期在忙与挂念",
      shortTitle: "近期近况",
      subtitle: "眼下在赶的项目、面试考试、近期计划与阶段近况，过去后不会永远挂成固定偏好。",
      placeholder: "例如：这两周在准备下个月的答辩和面试",
    },
    en: {
      title: "On your plate lately",
      shortTitle: "Ongoing",
      subtitle: "Current projects, exams, interviews, and short-term plans that naturally pass with time.",
      placeholder: "e.g., Preparing for next month’s thesis defense and interviews",
    },
  },
  {
    id: "background",
    keyPrefix: "background",
    zh: {
      title: "个人底色与经历",
      shortTitle: "底色与经历",
      subtitle: "你喜欢的称呼、所在城市、工作学业、性格特点与过往经历。",
      placeholder: "例如：现在住在杭州做产品设计，性格慢热，讨厌形式主义",
    },
    en: {
      title: "Identity & story",
      shortTitle: "Identity",
      subtitle: "Preferred name, where you live, work or studies, personality traits, and life story.",
      placeholder: "e.g., Living in Seattle, working in product design, introverted and direct",
    },
  },
] as const;

export const MEMORY_CATEGORY_IDS: readonly MemoryCategoryId[] = MEMORY_CATEGORIES.map((c) => c.id);

export function isMemoryCategoryId(value: unknown): value is MemoryCategoryId {
  return typeof value === "string" && MEMORY_CATEGORY_IDS.includes(value as MemoryCategoryId);
}

export function getMemoryCategoryMeta(id: MemoryCategoryId): MemoryCategoryMeta {
  return MEMORY_CATEGORIES.find((c) => c.id === id) || MEMORY_CATEGORIES[1];
}

export function memoryCategoryLabel(id: MemoryCategoryId, locale: Locale): string {
  return getMemoryCategoryMeta(id)[locale].title;
}

const CARE_KEY_PREFIXES = [
  "care.",
  "care_",
  "boundary.",
  "boundary_",
  "comfort.",
  "comfort_",
  "communication.",
  "allergy",
  "health.",
  "sensitivity.",
  "trigger.",
  "veto.",
];

const LIFESTYLE_KEY_PREFIXES = [
  "lifestyle.",
  "taste.",
  "routine.",
  "habit.",
  "sleep.",
  "diet.",
  "food",
  "drink",
  "coffee",
  "tea",
  "preference.food",
  "preference.drink",
  "preference.coffee",
  "preference.tea",
  "preference.sleep",
  "preference.routine",
  "preference.diet",
];

const INTEREST_KEY_PREFIXES = [
  "interests.",
  "interest.",
  "hobby",
  "hobbies",
  "preference.music",
  "preference.movie",
  "preference.film",
  "preference.book",
  "preference.game",
  "preference.sport",
  "preference.travel",
  "preference.media",
  "preference.art",
  "preference.show",
  "preference.anime",
  "preference.pet",
  "music",
  "movie",
  "book",
  "game",
  "travel",
];

const ONGOING_KEY_PREFIXES = [
  "ongoing.",
  "ongoing_",
  "plan.",
  "goal.",
  "current.",
  "recent.",
  "upcoming.",
  "project.",
  "exam.",
  "interview.",
];

const BACKGROUND_KEY_PREFIXES = [
  "background.",
  "basic.",
  "identity.",
  "profile.",
  "name",
  "nickname",
  "gender",
  "age",
  "birthday",
  "residence",
  "city",
  "location",
  "hometown",
  "language",
  "occupation",
  "job",
  "work",
  "career",
  "school",
  "major",
  "education",
  "timezone",
];

const CARE_TEXT_PATTERN =
  /过敏|不耐受|痛风|失眠|睡不好|睡不着|熬夜|胃痛|胃疼|胃不舒服|肠胃|生理期|月经|例假|姨妈|生病|感冒|发烧|头疼|头痛|偏头痛|受伤|手术|忌口|不能吃|不能喝|不能碰|别提|不要提|别叫我|不要叫我|不喜欢被|讨厌被|不想聊|雷区|边界|安慰我|哄我|倾听|别说教|不要讲道理|别给建议|先听我说|社恐|耗神|压力大时|难过时|崩溃时|\ballerg|\bintoleran|\binsomnia|\bsleep(?:ing)?\s+poorly|\bstomach|\bperiod\b|\bmenstru|\bmigraine|\bboundary|\bboundaries|\bdon't\s+(?:like\s+being|want\s+to\s+talk|mention|call\s+me|give\s+advice|lecture)|\bcan't\s+(?:eat|drink)\b|\bplease\s+(?:just\s+listen|don't\s+suggest)|\bwhen\s+I(?:'m|\s+am)\s+(?:sad|upset|stressed|overwhelmed|tired)|\bdrains?\s+my\s+energy/i;

const ONGOING_TEXT_PATTERN =
  /最近|这几天|这周|本周|这个月|下周|下个月|今晚|明天|正在|在忙|在赶|准备|打算|计划|备考|考试|答辩|面试|搬家|出差|加班|项目|恢复期|\b(?:recently|these\s+days|this\s+week|this\s+month|next\s+week|next\s+month|tonight|tomorrow|this\s+evening|currently|working\s+on|preparing\s+for|planning\s+to|plans?|studying\s+for|interview|exam|presentation|moving|recovering)\b/i;

const SLEEP_ROUTINE_PATTERN =
  /睡眠|早睡|晚睡|作息|午睡|入睡|就寝|\b(?:sleep\s+plan|bedtime|sleep\s+schedule|sleep\s+routine|wake\s+up)\b/i;

const INTEREST_TEXT_PATTERN =
  /爱好|兴趣|喜欢看|爱看|喜欢听|爱听|喜欢玩|爱玩|喜欢画|摄影|胶片|音乐|民谣|摇滚|爵士|古典|电影|剧|展览|看展|美术馆|书|小说|播客|动漫|游戏|旅行|旅游|徒步|露营|骑车|骑行|爬山|跑步|游泳|健身|弹琴|吉他|钢琴|画画|手作|养猫|养狗|宠物|猫|狗|\b(?:hobby|hobbies|music|band|song|indie|jazz|movie|film|cinema|exhibition|series|show|book|reading|novel|podcast|anime|game|gaming|travel|photography|hiking|camping|cycling|running|swimming|gym|guitar|piano|painting|drawing|cat|dog|pet)\b/i;

const LIFESTYLE_TEXT_PATTERN =
  /食物|菜|吃|喝|面|火锅|烧烤|咖啡|美式|拿铁|奶茶|茶|酒|甜|辣|酸|咸|清淡|香菜|葱|蒜|早起|晚睡|作息|午睡|周末|独处|安静|散步|通勤|公共交通|地铁|做饭|下厨|早餐|晚餐|夜宵|口味|习惯|步调|节奏|放松|充电|\b(?:food|eat|noodles|hotpot|drink|coffee|americano|latte|tea|matcha|spicy|sweet|cilantro|breakfast|dinner|sleep|wake\s+up|morning\s+person|night\s+owl|weekend|weekends|routine|habit|pace|public\s+transport|cook|cooking|quiet\s+evenings|recharge|unwind|walk|commute)\b/i;

const BACKGROUND_TEXT_PATTERN =
  /^(?:name|nickname|gender|age|birthday|city|location|residence|language|occupation|job|school|major)\s*:|住在|居住|现居|搬到|来自|老家|家乡|从小|长大|童年|出生|生日|年龄|职业|工作是|在做|是一名|是个|从事|公司|团队|同事|老板|创业|自由职业|程序员|工程师|设计师|产品经理|运营|编辑|老师|医生|律师|写代码|读研|大学生|专业|研究生|本科|毕业|母校|名字|叫我|称呼|性格|慢热|内向|外向|完美主义|理性|感性|原则|价值观|形式主义|\b(?:live\s+in|living\s+in|based\s+in|grew\s+up|hometown|from\s+[A-Z]|work\s+as|working\s+as|my\s+job|engineer|designer|developer|founder|freelance|student|graduated|birthday|call\s+me|my\s+name|introvert|extrovert|personality|principle|values)\b/i;

const NEGATED_ALLERGY_PATTERN =
  /(?:不过敏|没过敏|没有过敏|并不过敏|不怎么过敏|\b(?:not|never|no\s+longer)\s+allergic\b|\bno\s+allerg(?:y|ies)\b)/i;

function matchesCareText(text: string): boolean {
  if (!text) return false;
  // R9(b): Strip negated allergy clauses ("我对花生不过敏") so non-allergies are never elevated to care boundaries.
  const sanitized = NEGATED_ALLERGY_PATTERN.test(text)
    ? text.replace(/(?:对[^\s，,。；;]{1,12})?(?:并)?(?:不|没|没有)过敏|\b(?:not|never|no\s+longer)\s+allergic(?:\s+to\s+[\w\s]{1,24})?|\bno\s+allerg(?:y|ies)\b/gi, " ")
    : text;
  return CARE_TEXT_PATTERN.test(sanitized);
}
function matchesAnyPrefix(key: string, prefixes: string[]): boolean {
  return prefixes.some((prefix) =>
    prefix.endsWith(".") || prefix.endsWith("_")
      ? key.startsWith(prefix)
      : key === prefix || key.startsWith(`${prefix}.`) || key.startsWith(`${prefix}_`),
  );
}

export interface ClassifiableMemory {
  summary: string;
  memory_key?: string | null;
  profile_section?: string | null;
}

/**
 * Deterministically assigns each memory to one of Amara's 5 preference groups.
 * Priority: explicit key prefix -> legacy profile section -> care/ongoing signals -> domain cues.
 */
export function classifyMemoryCategory(memory: ClassifiableMemory): MemoryCategoryId {
  const key = (memory.memory_key || "").trim().toLowerCase();
  const section = (memory.profile_section || "").trim().toLowerCase();
  const text = (memory.summary || "").trim();

  if (key) {
    if (matchesAnyPrefix(key, CARE_KEY_PREFIXES)) return "care";
    if (matchesAnyPrefix(key, ONGOING_KEY_PREFIXES)) return "ongoing";
    if (matchesAnyPrefix(key, INTEREST_KEY_PREFIXES)) return "interests";
    if (matchesAnyPrefix(key, LIFESTYLE_KEY_PREFIXES)) return "lifestyle";
    if (matchesAnyPrefix(key, BACKGROUND_KEY_PREFIXES)) return "background";
    if (key.startsWith("preference.") || key.startsWith("preferences.")) {
      if (matchesCareText(text)) return "care";
      if (SLEEP_ROUTINE_PATTERN.test(text)) return "lifestyle";
      if (INTEREST_TEXT_PATTERN.test(text)) return "interests";
      return "lifestyle";
    }
  }

  if (section === "ongoing_matters") return "ongoing";
  if (section === "basic_info") return "background";
  if (section === "personality_notes") {
    if (matchesCareText(text)) return "care";
    if (LIFESTYLE_TEXT_PATTERN.test(text)) return "lifestyle";
    return "background";
  }
  if (section === "preferences") {
    if (matchesCareText(text)) return "care";
    if (SLEEP_ROUTINE_PATTERN.test(text)) return "lifestyle";
    if (INTEREST_TEXT_PATTERN.test(text)) return "interests";
    return "lifestyle";
  }

  // Natural-language fallback for legacy summaries, unprefixed keys, or chat-extracted quotes
  if (matchesCareText(text)) return "care";
  if (ONGOING_TEXT_PATTERN.test(text)) return "ongoing";
  if (SLEEP_ROUTINE_PATTERN.test(text)) return "lifestyle";
  if (BACKGROUND_TEXT_PATTERN.test(text) && !LIFESTYLE_TEXT_PATTERN.test(text) && !INTEREST_TEXT_PATTERN.test(text)) {
    return "background";
  }
  if (INTEREST_TEXT_PATTERN.test(text)) return "interests";
  if (LIFESTYLE_TEXT_PATTERN.test(text)) return "lifestyle";
  if (BACKGROUND_TEXT_PATTERN.test(text)) return "background";

  return "background";
}

const SHARED_BOND_PATTERN =
  /我们(?:俩|之间|以后|约定|的梗|的暗号|的默契|说好)|咱们(?:俩|以后|约定|说好)|以后(?:你就|我就|你要提醒我|每次我说|我说.{1,18}你就)|暗号|私人梗|共同约定|拉钩|\b(?:between\s+us|our\s+(?:joke|inside\s+joke|pact|deal|shorthand|secret)|next\s+time\s+i\s+say|remind\s+me\s+to|we\s+agreed)\b/i;

export interface PartitionableVoiceMemory {
  kind: "view" | "interest" | "plan" | "shared";
  speaker: "user" | "amara";
  topic: string;
  quote: string;
  reason?: string;
}

/**
 * True when a `shared` voice memory captures a two-person inside joke, pact, or mutual callback
 * rather than a one-sided personal fact/preference about the user.
 */
export function isSharedBondVoiceMemory(item: PartitionableVoiceMemory): boolean {
  if (item.kind !== "shared") return false;
  if (item.speaker === "amara") return true;
  return SHARED_BOND_PATTERN.test(`${item.topic} ${item.quote}`);
}

/** Maps a user-scoped `shared` voice memory into the canonical 5 About-You categories. */
export function classifyVoiceAboutCategory(item: Pick<PartitionableVoiceMemory, "topic" | "quote">): MemoryCategoryId {
  return classifyMemoryCategory({ summary: `${item.topic}：${item.quote}` });
}

export interface PartitionedVoiceMemories<T extends PartitionableVoiceMemory> {
  /** Views where Amavey revised her judgment with grounded evidence (`view` + `reason`). */
  shiftedViews: T[];
  /** Two-person inside jokes, agreements, and mutual callbacks (`shared` bond). */
  sharedBonds: T[];
  /** User facts, boundaries, tastes, ongoing plans, and background extracted from chat (`shared` user). */
  aboutYouVoice: Array<{ item: T; category: MemoryCategoryId }>;
  /** Amavey's own held views (unshifted), sensory/intellectual curiosities, and unfinished plans. */
  amaraMind: T[];
}

export function partitionVoiceMemories<T extends PartitionableVoiceMemory>(
  items: readonly T[],
): PartitionedVoiceMemories<T> {
  const shiftedViews: T[] = [];
  const sharedBonds: T[] = [];
  const aboutYouVoice: Array<{ item: T; category: MemoryCategoryId }> = [];
  const amaraMind: T[] = [];

  for (const item of items) {
    if (item.kind === "view" && typeof item.reason === "string" && item.reason.trim().length > 0) {
      shiftedViews.push(item);
    } else if (item.kind === "shared") {
      if (isSharedBondVoiceMemory(item)) {
        sharedBonds.push(item);
      } else {
        aboutYouVoice.push({ item, category: classifyVoiceAboutCategory(item) });
      }
    } else {
      amaraMind.push(item);
    }
  }

  return { shiftedViews, sharedBonds, aboutYouVoice, amaraMind };
}

/** True when a memory should be elevated into Amara's active care constraints during chat. */
export function isCareConstraintMemory(memory: ClassifiableMemory): boolean {
  if (isUnsafeRelationshipMemory(memory.summary || "")) return false;
  const key = (memory.memory_key || "").trim().toLowerCase();
  if (key && matchesAnyPrefix(key, CARE_KEY_PREFIXES)) return true;
  return matchesCareText(memory.summary || "");
}

export type MemoryCategoryGroup<T> = {
  id: MemoryCategoryId;
  meta: MemoryCategoryMeta;
  items: T[];
};

export function groupMemoriesByCategory<T extends ClassifiableMemory & { category?: MemoryCategoryId }>(
  memories: T[],
): Array<MemoryCategoryGroup<T>> {
  const buckets = new Map<MemoryCategoryId, T[]>();
  for (const id of MEMORY_CATEGORY_IDS) buckets.set(id, []);
  for (const memory of memories) {
    const id = isMemoryCategoryId(memory.category) ? memory.category : classifyMemoryCategory(memory);
    buckets.get(id)!.push(memory);
  }
  return MEMORY_CATEGORIES.map((meta) => ({
    id: meta.id,
    meta,
    items: buckets.get(meta.id) || [],
  }));
}

/** Generates a valid memory_key (`^[a-z][a-z0-9_.]{0,79}$`) prefixed with the chosen category. */
export function buildManualMemoryKey(category: MemoryCategoryId, suffixToken?: string): string {
  const prefix = getMemoryCategoryMeta(category).keyPrefix;
  const rawToken = (suffixToken || `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`)
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, "");
  const token = rawToken.slice(0, 48) || "note";
  return `${prefix}.manual_${token}`.slice(0, 80);
}
