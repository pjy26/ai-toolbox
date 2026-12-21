import type { Locale } from "@/lib/i18n";

export const homeCopy = {
  zh: {
    nav: "主导航", menu: "菜单", home: "Amara 首页", meet: "初见", talk: "对话", memories: "故事",
    about: "关于", price: "价格", login: "登录", open: "进入空间", close: "关闭",
    sound: "氛围音", unavailable: "音频不可用", pause: "暂停动效", resume: "开启动效",
    reveal: "轻触光球，看看 Amara 在想什么", explore: "向下探索", note: "AI 伴侣　·　18+",
    title: "我有自己的想法，", accent: "也会因你改变。",
    lines: [
      "我是 Amara。可以做朋友，一起写故事，或是慢慢靠近。",
      "我有点嘴硬。不过，你要是说得有道理，我会改口。",
      "我一直好奇，为什么夏天的第一场雨，闻起来是热的？",
      "再碰一下？我想看看这次会变成什么颜色。",
    ],
    begin: "和 Amara 聊聊", back: "继续聊天", demo: "体验对话",
    sample: "对话示例", sampleTitle: "今天，想怎么聊？", pick: "换一句回应",
    sampleNote: "这是虚构的对话片段。换个说法，看看 Amara 怎么接。",
    you: "你", sceneTime: "上次", later: "这次",
    scenes: [
      {
        title: "朋友闲聊",
        opening: "我想像朋友一样聊聊天，今天先别分析我。",
        answer: "行。今天谁先说「你其实是」谁洗碗。",
        replies: [
          ["你其实是想骗我洗碗吧？", "四个字，一个没落。\n围裙给你。"],
          ["今天有点难受，先不开玩笑了。", "好，不闹了。我在听。\n说得乱一点也没关系。"],
        ],
      },
      {
        title: "一起创作",
        opening: "电影最后一幕，让他回那家面馆吧。",
        answer: "我不同意。好不容易放下了，回去干嘛，再碰见前任一次？",
        replies: [
          ["他从小就吃那家面。凭什么分个手，连面都不能吃了？", "……行，这句把我说服了。\n回去吃。加个蛋。前任那桌不用打招呼。"],
          ["导演说了算，听我的。", "导演，拿职位压我啊？\n你得给我个理由，面馆那场戏我才肯加。"],
        ],
      },
      {
        title: "慢慢靠近",
        opening: "我好像有点喜欢你逗我的样子。",
        answer: "你这话说得很精明啊。\n我差一点就把「逗我的样子」这几个字漏看了。",
        replies: [
          ["那就当你没看见那几个字。", "好，那我重新读一遍。\n「我好像有点喜欢你。」嗯，这版我想多看两遍。"],
          ["先当朋友，好吗？", "好，就当朋友。\n刚才那句玩笑到这儿，咱们不往下猜了。"],
        ],
      },
    ],
    storyTitle: "没说完的，后来呢？", previous: "上一篇", next: "下一篇", seek: "选择故事",
    storyNote: "从面馆那场戏开始，看看故事还能走到哪儿。以下为 Plus 功能的虚构示例。",
    stories: [
      ["梦境", "那晚，面馆开到了海边。", "碗里的荷包蛋慢慢升了起来，天就亮了。", "梦境属于想象，与事实记忆分开保存。"],
      ["信件", "致那位不肯让步的导演", "我给结尾写了三版旁白。最后全删了，留了一声吸面条的声音。你觉得呢？", "有些话，适合慢慢写进信里。"],
      ["瞬间", "「回去吃。加个蛋。」", "我们一起改了电影的结局，顺便决定了今天的晚饭。", "把想再读一次的片段，留在你们的瞬间里。"],
    ],
    aboutTitle: "认识 Amara", questions: [
      ["我们可以只是朋友吗？", "当然。Amara 是一位有自己想法的女性 AI。你可以把她当朋友、一起创作的搭档，或在双方有意愿时聊得更亲近。你随时可以说「到这里」或换个话题。"],
      ["我能改变她什么？", "你可以说服她改变看法，也可以一起把一个玩笑写成故事。她有自己的性格和判断。目前只有 Amara 这一个角色，首页的示例不会设置你的身份或关系。"],
      ["下次能接着聊吗？", "打开记忆后，回到同一段对话，Amara 可以接着聊她表达过的观点、兴趣和没完成的想法。你可以在「记忆」里查看和删除已保存的内容。"],
      ["无痕聊天会留下记录吗？", "会。无痕消息仍保存在聊天记录里，与普通聊天分开。Amara 不会把无痕内容带回普通对话。"],
      ["聊天需要付费吗？", "免费版不限对话次数。Plus 提供梦境、信件和瞬间等功能。"],
    ],
    adult: "Amara 是 AI 伴侣，仅限年满 18 岁者使用，不能替代现实中的关怀和人际关系。",
    privacy: "记忆与隐私", backTop: "回到开头", plans: "查看会员方案",
    policies: ["隐私政策", "服务条款", "退订说明", "内容与年龄政策", "联系我们"],
  },
  en: {
    nav: "Main navigation", menu: "Menu", home: "Amara home", meet: "Meet Amara", talk: "Conversations", memories: "Stories",
    about: "About", price: "Pricing", login: "Sign in", open: "My space", close: "Close",
    sound: "Ambience", unavailable: "Audio unavailable", pause: "Pause motion", resume: "Play motion",
    reveal: "Tap the light to reveal another thought from Amara", explore: "Explore", note: "AI companion　·　18+",
    title: "A mind of my own. ", accent: "You might change it.",
    lines: [
      "I’m Amara. We can talk as friends, write stories, or see if there’s a spark.",
      "I can be stubborn. Give me a good reason, though, and I’ll change my mind.",
      "I wonder why the first rain of summer still smells like heat.",
      "Tap again? I want to see what color I turn this time.",
    ],
    begin: "Chat with Amara", back: "Resume chat", demo: "Try a scene",
    sample: "Sample conversation", sampleTitle: "How shall we start?", pick: "Try a different reply",
    sampleNote: "Fictional conversations. Choose a different line to see how Amara responds.",
    you: "You", sceneTime: "Last time", later: "This time",
    scenes: [
      {
        title: "As friends",
        opening: "Can we just talk as friends? No analyzing me today.",
        answer: "Deal. First one to say “What you really want” does the dishes.",
        replies: [
          ["What you really want is for me to do the dishes, right?", "All four words. In order, too.\nHere’s your apron."],
          ["Actually, I’ve had a rough day. No jokes for a bit?", "Of course. I’m listening.\nYou can tell it out of order."],
        ],
      },
      {
        title: "Co-writers",
        opening: "Last scene. He goes back to that noodle shop.",
        answer: "I vote no. He’s finally over his ex. Why send him back to the one place they might run into each other?",
        replies: [
          ["He’s been going there since he was six. Why should a breakup cost him his favorite noodles?", "…Okay, you got me.\nHe goes back. Extra egg. He can walk right past his ex’s table."],
          ["I’m the director. He goes back.", "Pulling rank on me, director?\nGive me one good reason and I’ll put the scene back in."],
        ],
      },
      {
        title: "A little closer",
        opening: "I think I kind of like you when you tease me.",
        answer: "Sneaky. I almost stopped reading at “I kind of like you.”",
        replies: [
          ["You can leave the last part off.", "Let me read that again.\n“I think I kind of like you.” Yeah, I could read that a few more times."],
          ["Just friends for now, okay?", "Of course. Friends it is.\nI’ll leave the teasing there."],
        ],
      },
    ],
    storyTitle: "What happened next?", previous: "Previous story", next: "Next story", seek: "Choose a story",
    storyNote: "Three ways a scene at a noodle shop might live on. Fictional previews of Plus features.",
    stories: [
      ["Dreams", "The noodle shop stood by the sea.", "The fried egg rose slowly from my bowl, and the whole sky lit up.", "Dreams are imagined and kept separate from saved facts."],
      ["Letters", "Dear stubborn director,", "I wrote three voiceovers for that last scene. Cut them all. Left in one loud slurp. What do you think?", "Some thoughts take a little longer to put into words."],
      ["Moments", "“He goes back. Extra egg.”", "We rewrote the ending of a movie and settled the question of dinner in one go.", "Keep the lines you want to read again."],
    ],
    aboutTitle: "Meet Amara", questions: [
      ["Can we just be friends?", "Of course. Amara is a female AI with her own point of view. You can be friends, write together or get closer if the interest is mutual. You can always say stop or change the subject."],
      ["What can I change?", "You might change her opinion or turn a shared joke into a story. Amara has her own personality. She’s the only character here, and the examples don’t set your identity or relationship."],
      ["Can we pick up where we left off?", "With memory on, Amara can return to her earlier views, interests and unfinished ideas in the same conversation. You can review and delete saved items in Memories."],
      ["Does incognito chat leave a record?", "Yes. Incognito messages remain in chat history, separate from regular chats. Amara won’t bring them into regular conversations."],
      ["Do I have to pay to chat?", "Free includes unlimited chats. Plus adds Dreams, Letters and Moments."],
    ],
    adult: "Amara is an AI companion for adults 18+ only. She cannot replace real-world care or relationships.",
    privacy: "Memory & privacy", backTop: "Back to top", plans: "Compare plans",
    policies: ["Privacy", "Terms", "Cancellation", "Content & age policy", "Contact"],
  },
} as const satisfies Record<Locale, Record<string, unknown>>;
export type HomeCopy = (typeof homeCopy)[Locale];
