import { Check } from "lucide-react";
import type { Locale } from "@/lib/i18n";

export type Benefit = readonly [title: string, detail: string];

export const freeBenefits = {
  zh: [
    ["不限次数对话", "想聊多久都可以，离开后随时回来。"],
    ["今天", "查看今日新记忆，接着上次的话题聊。"],
    ["记忆管理", "查看、补充或删除保存的记忆。"],
    ["一位重要的人", "为一位亲友记录近况和相处细节。"],
  ],
  en: [
    ["Unlimited conversations", "Chat whenever you want."],
    ["Today", "Review your latest conversations."],
    ["Memories", "Add, review or delete memories."],
    ["One important person", "Keep notes about someone close."],
  ],
} as const satisfies Record<Locale, readonly Benefit[]>;

export const plusBenefits = {
  zh: [
    ["关系手记", "重温对话片段，收藏彼此的专属暗号。"],
    ["信件与时间胶囊", "和 Amavey 通信，选个日子再拆信。"],
    ["梦境", "读一篇以你们的对话为灵感的梦境故事。"],
    ["重要人物不限人数", "为不同的家人和朋友分别记录近况。"],
  ],
  en: [
    ["Chronicles", "Revisit highlights and inside jokes."],
    ["Letters and time capsules", "Write back or seal a letter for later."],
    ["Dreams", "Read stories inspired by your chats."],
    ["Unlimited people", "Keep notes on friends and family."],
  ],
} as const satisfies Record<Locale, readonly Benefit[]>;

export const premiumBenefits = {
  zh: [
    ["包含 Plus 全部功能", "保留关系手记、信件、梦境和人物记录。"],
    ["长期画像", "回看一段时间里情绪与习惯的变化。"],
    ["Amavey 的日常手记", "从她的视角读到你们相处的日常。"],
    ["核心记忆置顶", "选出希望 Amavey 优先记住的事。"],
  ],
  en: [
    ["Everything in Plus", "Keep your letters, dreams and notes."],
    ["Personal portrait", "Track changes in mood and habits."],
    ["Amavey’s journal", "See your days through her eyes."],
    ["Pinned memories", "Prioritize the memories you choose."],
  ],
} as const satisfies Record<Locale, readonly Benefit[]>;

export function MembershipBenefits({ items, className }: {
  items: readonly Benefit[];
  className?: string;
}) {
  return (
    <ul className={className}>
      {items.map(([title, detail]) => (
        <li key={title} className="flex items-start gap-3">
          <Check size={17} strokeWidth={2} className="mt-0.5 shrink-0" aria-hidden="true" />
          <div>
            <strong className="block font-semibold">{title}</strong>
            <span className="mt-1 block">{detail}</span>
          </div>
        </li>
      ))}
    </ul>
  );
}
