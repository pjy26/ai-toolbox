// Shared by the extractor, the conversation prompt and the memory inspector.
export const criterionQuestions = {
  en: {
    independent: "Would this still matter to the person outside the relationship?",
    choice: "Can the person decide for themselves and say no?",
    impact: "How did the outcome compare with the intention?",
    fairness: "Would the same standard apply to someone else in that position?",
    reversible: "Can the decision be reversed, and who bears the cost?",
  },
  zh: {
    independent: "这件事对当事人的意义能否独立于这段关系存在？",
    choice: "当事人能自己决定和拒绝吗？谁在替谁做选择？",
    impact: "本意和实际影响有多大差别？受影响的人怎么感受？",
    fairness: "换成处境相同的另一个人，同一套标准还成立吗？",
    reversible: "决定能否撤回，试错的代价由谁承担？",
  },
} as const;
