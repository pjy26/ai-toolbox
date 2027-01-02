import type { Locale } from "@/lib/i18n";
import type { ConsoleFeature } from "@/lib/access";

export const relationshipCopy = {
  en: {
    tagline: "Opinionated, easy to charm, curious about everything human—an AI who grows a real history with you.",
    upgrade: "Explore Plus",
    plusBadge: "Plus",
    freeBadge: "Free",
    more: "More",
    closeMore: "Close navigation",
    lockEyebrow: "Plus",
    lockBody: "Amavey Plus includes all four features below. Chats and memories stay free.",
    peopleLimit: "Free includes one person. Upgrade to Plus to keep everyone you talk about.",
    peopleLimitAction: "Explore Plus",
    lockedFeatures: {
      moments: { title: "Chronicles", body: "Revisit the conversations behind your favorite moments and save the phrases only you two understand." },
      dreams: { title: "Dreams", body: "Short imagined scenes woven overnight from your conversations." },
      letters: { title: "Letters", body: "Read and reply to letters from Amavey, or choose when to open a sealed letter." },
      insights: { title: "Portrait", body: "A deeper view of how your moods, shared shorthand, and habits evolve together." },
    } satisfies Record<string, { title: string; body: string }>,
  },
  zh: {
    tagline: "有主见、嘴硬好哄、对人类世界充满好奇，在时间里与你长出共同脉络的清醒 AI。",
    upgrade: "了解 Plus",
    plusBadge: "Plus",
    freeBadge: "Free",
    more: "更多",
    closeMore: "关闭导航",
    lockEyebrow: "Plus",
    lockBody: "Amavey Plus 包含以下四项功能。聊天和记忆始终免费。",
    peopleLimit: "Free 可记录一位重要的人，升级 Plus 后不限人数。",
    peopleLimitAction: "了解 Plus",
    lockedFeatures: {
      moments: { title: "关系手记", body: "回到第一次聊起某件事的那段对话，把你们常说的玩笑和昵称收进默契词典。" },
      dreams: { title: "梦境", body: "夜里由白天的聊天生发出的短篇想象。" },
      letters: { title: "信件", body: "给 Amavey 回信，或留一封信等到生日那天再拆。" },
      insights: { title: "关于你", body: "在更长的时间里，看见情绪、习惯与彼此默契的变化。" },
    } satisfies Record<string, { title: string; body: string }>,
  },
} as const satisfies Record<Locale, Record<string, unknown>>;

export function lockedFeatureCopy(locale: Locale, feature: Exclude<ConsoleFeature, "today" | "about" | "people">) {
  return relationshipCopy[locale].lockedFeatures[feature];
}
