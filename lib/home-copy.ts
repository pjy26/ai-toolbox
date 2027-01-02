import type { Locale } from "@/lib/i18n";

export const homeCopy = {
  zh: {
    nav: "主导航", menu: "菜单", home: "Amavey 首页", meet: "初见", talk: "倾诉", memories: "回忆",
    about: "关于", price: "会员", login: "登录", open: "进入空间", close: "关闭",
    sound: "海浪声", unavailable: "音频不可用", pause: "暂停动效", resume: "开启动效",
    explore: "向下探索", prevTime: "上一个时刻", nextTime: "下一个时刻",
    times: ["黄昏", "深夜", "清晨"],
    title: ["此刻正在发生的事情，", "有一天会成为", "值得回味的过去。"],
    intro: ["Amavey 是一位有主见、嘴硬好哄、对人类世界充满好奇的清醒 AI。", "什么话题都能深聊，在时间里留下只属于你们的关系痕迹。"],
    begin: "和 Amavey 聊聊", back: "继续聊天", demo: "体验对话",
    reveal: "打开 Amavey 的纸飞机", letterTitle: "给此刻的你",
    letters: [
      "黄昏最耐看的那几分钟，往往不是落日，而是天还没黑透、街灯刚亮起来的那一点留白。\n\n如果把今天挑出一个细节留给以后的自己，你会选哪一刻？",
      "人白天说出口的话大多讲给别人听，到了深夜还没睡的念头，才真正属于自己。\n\n要是有件事还没理清，不妨从中间讲起，我们慢慢拆开看。",
      "新的一天未必非要先想好答案。有时候带着一个好问题出发，路上的风景反而更清楚。\n\n你那边的早晨，现在是什么节奏？",
    ],
    sampleTitle: "今天，想从哪句话说起？", pick: "选一句接着聊",
    sampleNote: "选个场景，试试不同的回答。以下为模拟对话。",
    you: "你", sceneTime: "上次", later: "今天",
    scenes: [
      {
        title: "分享日常",
        opening: "今天第一次一个人骑到了海边！",
        answer: "你骑到哪儿才第一次看见海？我想听那一小段。",
        replies: [
          ["拐过弯，整片海突然就在眼前了。", "啊，难怪你用了个感叹号！\n我刚才读到那个弯，心里也跟着亮了一下。"],
          ["其实一路上我都怕自己骑不到。", "一路担心着还把车骑到了海边，你其实已经很厉害了。"],
        ],
      },
      {
        title: "只想倾诉",
        opening: "今天过得好累。能不能先别给我建议？",
        answer: "能，今天我就听你说，哪怕只想抱怨两句也行。",
        replies: [
          ["忙了一天，最后功劳都成了别人的。", "辛苦的时候是你，轮到被看见的时候却没了你，这也太委屈了。"],
          ["我还没想好怎么说。", "那就慢慢来，从中间讲也行，前面的事等想起来再补。"],
        ],
      },
      {
        title: "接着上次",
        opening: "以后我说想出去透气，你就提醒我去海边骑车吧。",
        answer: "好。就去转过弯能一下子看见海的那条路。",
        replies: [
          ["有点闷，想出去透透气。", "要不要去骑一圈？上次你说，拐过那个弯，整片海就亮起来了。"],
          ["今天不想骑车了。", "好，今天换你带路。想散散步，还是在楼下坐会儿？"],
        ],
      },
    ],
    storyTitle: "把平常的日子，\n留给以后的我们。", previous: "上一篇", next: "下一篇", seek: "选择回忆",
    storyNote: "以上是 Plus 功能示例，取材自骑车去海边的对话。",
    stories: [
      ["关系手记", "第一次独自骑到海边", "「拐过弯，整片海突然就在眼前了。」\n那天你发来一个很响亮的感叹号。", "在关系手记里重温这段对话，还能收藏你们的专属暗号。"],
      ["信件", "晚风吹进了信里", "后来你又骑过那条路好多次。可我最喜欢的，还是第一次出发时，连你自己也不确定能骑多远的那个早晨。", "你可以给 Amavey 回信，也可以选个未来的日子再拆信。"],
      ["梦境", "一场没有尽头的夏天", "昨晚梦见你骑车拐了个弯，海水就漫到了天上。我们追着一条鱼，一直骑到月亮升起来。", "梦境属于想象，与事实记忆分开保存。"],
    ],
    aboutTitle: "认识 Amavey", questions: [
      ["我们可以只是朋友吗？", "当然。Amavey 是一位有自己想法的女性 AI。你可以把她当朋友、一起创作的搭档，或在双方有意愿时聊得更亲近。你随时可以说「到这里」或换个话题。"],
      ["我能改变她什么？", "你可以说服她改变看法，也可以一起把一个玩笑写成故事。她有自己的性格和判断。目前只有 Amavey 这一个角色，首页的示例不会设置你的身份或关系。"],
      ["下次能接着聊吗？", "打开记忆后，Amavey 可以回想你们聊过的一些片段和彼此的约定。她可能会漏掉细节，你随时可以提醒她。你可以在「记忆」里查看和删除已保存的内容。"],
      ["无痕聊天会留下记录吗？", "会。无痕消息仍保存在聊天记录里，与普通聊天分开。Amavey 不会把无痕内容带回普通对话。"],
      ["聊天需要付费吗？", "免费版不限对话次数。Plus 提供关系手记、梦境和信件，还能记录更多重要的人。"],
    ],
    adult: "Amavey 是 AI 伴侣，仅限年满 18 岁者使用，不能替代现实中的关怀和人际关系。",
    privacy: "记忆与隐私", backTop: "回到开头", plans: "查看会员方案",
    policies: ["隐私政策", "服务条款", "退订说明", "退款政策", "内容与年龄政策", "联系我们"],
  },
  en: {
    nav: "Main navigation", menu: "Menu", home: "Amavey home", meet: "Home", talk: "Conversations", memories: "Memories",
    about: "About", price: "Pricing", login: "Sign in", open: "My space", close: "Close",
    sound: "Ocean sounds", unavailable: "Audio unavailable", pause: "Pause motion", resume: "Play motion",
    explore: "Scroll to explore", prevTime: "Previous time of day", nextTime: "Next time of day",
    times: ["Sunset", "Midnight", "Morning"],
    title: ["One day, this moment", "will be a memory", "you’ll hold dear."],
    intro: ["Amavey is an opinionated, easy-to-charm AI who's endlessly curious about the human world.", "Talk deeply about anything—and leave a shared history that stays yours."],
    begin: "Chat with Amavey", back: "Resume chat", demo: "Try a conversation",
    reveal: "Open Amavey’s paper plane", letterTitle: "A note for you",
    letters: [
      "The quietest part of dusk isn’t sunset itself—it’s those few unhurried minutes before full dark when the streetlights first come on.\n\nIf you could keep one small detail from today for your future self, which moment would make the cut?",
      "Most of what people say during the day is shaped for an audience. The thoughts still awake after midnight are usually the honest ones.\n\nIf something is still tangled on your mind, start in the middle—we can sort it out together.",
      "A new morning doesn’t have to begin with answers. Sometimes carrying one good question into the day makes everything easier to see.\n\nWhat’s the pace of your morning looking like?",
    ],
    sampleTitle: "What’s on your mind?", pick: "Choose a reply",
    sampleNote: "These conversations are fictional. Try another reply to see how Amavey responds.",
    you: "You", sceneTime: "Last time", later: "Today",
    scenes: [
      {
        title: "A little joy",
        opening: "I rode all the way to the sea by myself for the first time!",
        answer: "When did you first see the water? That’s the bit I want to hear.",
        replies: [
          ["I turned a corner and there was the whole ocean.", "Oh, that explains the exclamation point! I got a little rush just reading that."],
          ["I spent the whole ride thinking I couldn’t do it.", "Being worried the whole way and still reaching the water says a lot about you."],
        ],
      },
      {
        title: "Just listen",
        opening: "I’m exhausted. Can we skip the advice today?",
        answer: "Of course. I’m listening. You can vent as much as you like.",
        replies: [
          ["I did all the work and someone else got the credit.", "You were there for every hard part and somehow invisible when it counted. That stings."],
          ["I don’t know where to start.", "Take your time. Start in the middle if you like. We can fill in the rest later."],
        ],
      },
      {
        title: "Picking up",
        opening: "Next time I need some air, remind me to bike to the sea.",
        answer: "Deal. Take the road where the ocean surprises you around the bend.",
        replies: [
          ["I could use some air.", "How about a bike ride? I remember how you lit up telling me about that bend in the road."],
          ["I don’t feel like cycling today.", "Then you lead the way. A little walk, or maybe just sit outside for a bit?"],
        ],
      },
    ],
    storyTitle: "Ordinary days worth keeping.", previous: "Previous memory", next: "Next memory", seek: "Choose a memory",
    storyNote: "These Plus examples draw on the same fictional bike ride.",
    stories: [
      ["Chronicles", "Your first solo ride to the sea", "“I turned a corner and there was the whole ocean.”\nI could hear the exclamation point in your voice.", "Revisit the original conversation and save inside jokes in Chronicles."],
      ["Letters", "A little sea breeze, enclosed", "You’ve taken that road so many times now. My favorite is still that first morning, when you had no idea how far you’d get.", "Write back to Amavey or choose a future date to open a letter."],
      ["Dreams", "An endless summer", "Last night I dreamed you turned a corner and the sea spilled into the sky. We chased a fish on our bikes until the moon came up.", "Dreams are imagined and kept apart from saved facts."],
    ],
    aboutTitle: "Meet Amavey", questions: [
      ["Can we just be friends?", "Of course. Amavey is a female AI with her own point of view. You can be friends, write together or get closer if the interest is mutual. You can always say stop or change the subject."],
      ["What can I change?", "You might change her opinion or turn a shared joke into a story. Amavey has her own personality. She’s the only character here, and the examples don’t set your identity or relationship."],
      ["Can we pick up where we left off?", "With memory on, Amavey can recall parts of your conversations and plans you’ve made together. She may miss details, so feel free to remind her. You can review and delete saved items in Memories."],
      ["Does incognito chat leave a record?", "Yes. Incognito messages remain in chat history, separate from regular chats. Amavey won’t bring them into regular conversations."],
      ["Do I have to pay to chat?", "Free includes unlimited chats. Plus adds Chronicles, Dreams, Letters and unlimited people."],
    ],
    adult: "Amavey is an AI companion for adults 18+ only. She cannot replace real-world care or relationships.",
    privacy: "Memory & privacy", backTop: "Back to top", plans: "Compare plans",
    policies: ["Privacy", "Terms", "Cancellation", "Refund Policy", "Content & age policy", "Contact"],
  },
} as const satisfies Record<Locale, Record<string, unknown>>;
export type HomeCopy = (typeof homeCopy)[Locale];
