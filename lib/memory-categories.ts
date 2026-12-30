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
      title: "相处与照顾方式",
      shortTitle: "相处与照顾",
      subtitle: "怎么安慰你、聊天雷区、身体与情绪上需要避开的事。这里的每一条都会直接提醒 Amavey 在对话中照顾你。",
      placeholder: "例如：我难过的时候先听我说，不要急着给建议；最近睡不好别提咖啡",
    },
    en: {
      title: "How to care for you",
      shortTitle: "Care & boundaries",
      subtitle: "What helps when you feel low, topics to handle gently, and sensitivities to watch out for. These actively guide Amavey’s replies.",
      placeholder: "e.g., When I’m venting, just listen before offering advice; avoid suggesting coffee late at night",
    },
  },
  {
    id: "lifestyle",
    keyPrefix: "lifestyle",
    zh: {
      title: "口味与生活习惯",
      shortTitle: "口味与习惯",
      subtitle: "偏爱的吃喝、忌口、作息规律，以及让你感到舒服放松的日常节奏。",
      placeholder: "例如：爱喝冰美式但不能吃香菜；习惯深夜独处听雨声放松",
    },
    en: {
      title: "Taste & daily rhythm",
      shortTitle: "Taste & habits",
      subtitle: "Favorite foods and drinks, routines, sleep patterns, and the daily pace that helps you recharge.",
      placeholder: "e.g., Love iced americano, dislike cilantro; recharge best on quiet evenings alone",
    },
  },
  {
    id: "interests",
    keyPrefix: "interests",
    zh: {
      title: "兴趣与热爱",
      shortTitle: "兴趣与热爱",
      subtitle: "喜欢的作品、爱好、收藏的歌单与想去的地方。",
      placeholder: "例如：喜欢独立民谣和胶片摄影，一直想去京都看秋叶",
    },
    en: {
      title: "Interests & passions",
      shortTitle: "Interests",
      subtitle: "Hobbies, music, books, games, films, and places you love or dream of visiting.",
      placeholder: "e.g., Into film photography and indie folk; hoping to visit Kyoto in autumn",
    },
  },
  {
    id: "ongoing",
    keyPrefix: "ongoing",
    zh: {
      title: "最近正在忙的事",
      shortTitle: "近期在忙",
      subtitle: "带有时间性的近况、计划与阶段目标，过去后不会永远挂在你的偏好里。",
      placeholder: "例如：这两周在准备下个月的答辩和面试",
    },
    en: {
      title: "What you’re going through",
      shortTitle: "Ongoing",
      subtitle: "Current projects, plans, and short-term stretches that naturally fade once they pass.",
      placeholder: "e.g., Preparing for next month’s thesis defense and interviews",
    },
  },
  {
    id: "background",
    keyPrefix: "background",
    zh: {
      title: "关于你的底色",
      shortTitle: "基本底色",
      subtitle: "你喜欢的称呼、所在城市、工作或学习等稳定背景。",
      placeholder: "例如：现在住在杭州，平时做产品设计",
    },
    en: {
      title: "Background basics",
      shortTitle: "Basics",
      subtitle: "How you like to be addressed, where you live, and stable parts of your day-to-day life.",
      placeholder: "e.g., Living in Seattle and working in product design",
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
  /过敏|失眠|睡不好|睡不着|熬夜|胃痛|胃疼|胃不舒服|肠胃|生理期|月经|例假|姨妈|生病|感冒|发烧|头疼|头痛|偏头痛|受伤|手术|别提|不要提|不喜欢被|讨厌被|不想聊|雷区|边界|安慰我|哄我|倾听|别说教|不要讲道理|别给建议|先听我说|社恐|耗神|压力大时|难过时|崩溃时|\ballerg|\binsomnia|\bsleep(?:ing)?\s+poorly|\bstomach|\bperiod\b|\bmenstru|\bmigraine|\bboundary|\bboundaries|\bdon't\s+(?:like\s+being|want\s+to\s+talk|mention|give\s+advice|lecture)|\bplease\s+(?:just\s+listen|don't\s+suggest)|\bwhen\s+I(?:'m|\s+am)\s+(?:sad|upset|stressed|overwhelmed|tired)|\bdrains?\s+my\s+energy/i;

const ONGOING_TEXT_PATTERN =
  /最近|这几天|这周|本周|这个月|下周|下个月|今晚|明天|正在|在忙|在赶|准备|打算|计划|备考|考试|答辩|面试|搬家|出差|加班|项目|恢复期|\b(?:recently|these\s+days|this\s+week|this\s+month|next\s+week|next\s+month|tonight|tomorrow|this\s+evening|currently|working\s+on|preparing\s+for|planning\s+to|plans?|studying\s+for|interview|exam|presentation|moving|recovering)\b/i;

const SLEEP_ROUTINE_PATTERN =
  /睡眠|早睡|晚睡|作息|午睡|入睡|就寝|\b(?:sleep\s+plan|bedtime|sleep\s+schedule|sleep\s+routine|wake\s+up)\b/i;

const INTEREST_TEXT_PATTERN =
  /爱好|兴趣|喜欢看|爱看|喜欢听|爱听|喜欢玩|爱玩|喜欢画|摄影|音乐|电影|剧|书|小说|动漫|游戏|旅行|旅游|爬山|跑步|健身|弹琴|吉他|钢琴|画画|养猫|养狗|宠物|\b(?:hobby|hobbies|music|band|song|movie|film|series|show|book|reading|novel|anime|game|gaming|travel|photography|hiking|running|gym|guitar|piano|painting|drawing|cat|dog|pet)\b/i;

const LIFESTYLE_TEXT_PATTERN =
  /食物|菜|吃|喝|咖啡|美式|拿铁|奶茶|茶|酒|甜|辣|酸|香菜|葱|蒜|早起|晚睡|作息|午睡|独处|安静|散步|通勤|早餐|夜宵|口味|忌口|习惯|放松|充电|\b(?:food|eat|drink|coffee|latte|tea|matcha|spicy|sweet|cilantro|breakfast|dinner|sleep|wake\s+up|morning\s+person|night\s+owl|routine|habit|quiet\s+evenings|recharge|unwind|walk|commute)\b/i;

const BACKGROUND_TEXT_PATTERN =
  /^(?:name|nickname|gender|age|birthday|city|location|residence|language|occupation|job|school|major)\s*:|住在|居住|现居|来自|老家|出生|生日|年龄|职业|工作是|在做|是一名|是个|读研|大学生|专业|研究生|本科|名字|叫我|称呼|\b(?:live\s+in|living\s+in|based\s+in|from\s+[A-Z]|work\s+as|working\s+as|my\s+job|student|birthday|call\s+me|my\s+name)\b/i;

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
    return matchesCareText(text) ? "care" : "lifestyle";
  }
  if (section === "preferences") {
    if (matchesCareText(text)) return "care";
    if (SLEEP_ROUTINE_PATTERN.test(text)) return "lifestyle";
    if (INTEREST_TEXT_PATTERN.test(text)) return "interests";
    return "lifestyle";
  }

  // Natural-language fallback for legacy summaries or unprefixed keys
  if (matchesCareText(text)) return "care";
  if (ONGOING_TEXT_PATTERN.test(text)) return "ongoing";
  if (SLEEP_ROUTINE_PATTERN.test(text)) return "lifestyle";
  if (INTEREST_TEXT_PATTERN.test(text)) return "interests";
  if (LIFESTYLE_TEXT_PATTERN.test(text)) return "lifestyle";
  if (BACKGROUND_TEXT_PATTERN.test(text)) return "background";

  return "lifestyle";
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
