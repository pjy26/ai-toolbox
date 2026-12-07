import type { Locale } from "@/lib/i18n";
import type { ConsoleFeature } from "@/lib/access";

export const relationshipCopy = {
  en: {
    tagline: "An AI companion who remembers you.",
    upgrade: "Explore Plus",
    plusBadge: "Plus",
    freeBadge: "Free",
    more: "More",
    closeMore: "Close navigation",
    lockEyebrow: "Plus",
    lockBody: "Included in Amara Plus. Your chats and saved memories always remain yours.",
    lockPoints: ["Unlimited people", "Chronicles, Dreams, and Letters", "7-day trial for $0.99, no auto-renewal"],
    peopleLimit: "Free includes one person. Upgrade to Plus to keep everyone you talk about.",
    peopleLimitAction: "Explore Plus",
    lockedFeatures: {
      moments: { title: "Chronicles", body: "Our intersecting closeness halo, companion rhythm, source-linked highlights, and private lexicon." },
      dreams: { title: "Dreams", body: "Short imagined scenes woven overnight from your conversations." },
      letters: { title: "Letters", body: "Personal letters written when Amara has something to say—plus Open-When letters and Time Capsules." },
      insights: { title: "Portrait", body: "A deeper view of how your moods, shared shorthand, and habits evolve together." },
    } satisfies Record<string, { title: string; body: string }>,
  },
  zh: {
    tagline: "一个会记得你的 AI 伴侣。",
    upgrade: "了解 Plus",
    plusBadge: "Plus",
    freeBadge: "Free",
    more: "更多",
    closeMore: "关闭导航",
    lockEyebrow: "Plus",
    lockBody: "此功能属于 Amara Plus。你的日常对话与记忆始终免费且归你管理。",
    lockPoints: ["不限人数的重要人物", "关系手记、梦境与信件", "支持 $0.99 体验 7 天，到期不续费"],
    peopleLimit: "Free 可记录一位重要的人，升级 Plus 后不限人数。",
    peopleLimitAction: "了解 Plus",
    lockedFeatures: {
      moments: { title: "关系手记", body: "相交光环、陪伴潮汐与柔韧节律带、可溯源高光片段，以及只属于你们的默契词典。" },
      dreams: { title: "梦境", body: "夜里由白天的聊天生发出的短篇想象。" },
      letters: { title: "信件", body: "安静下来时写给你的信，也可以封存到那时再拆的信与未来胶囊。" },
      insights: { title: "关于你", body: "在更长的时间里，看见情绪、习惯与彼此默契的变化。" },
    } satisfies Record<string, { title: string; body: string }>,
  },
} as const satisfies Record<Locale, Record<string, unknown>>;

export function lockedFeatureCopy(locale: Locale, feature: Exclude<ConsoleFeature, "today" | "about" | "people">) {
  return relationshipCopy[locale].lockedFeatures[feature];
}
