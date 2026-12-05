import type { Locale } from "@/lib/i18n";

export interface DialogueTrace {
  id: string;
  when: string;
  title: string;
  /** Exact phrase in Amara's response highlighted when this note is active */
  highlightPhrase: string;
}

export interface DayChapterCopy {
  id: "morning" | "afternoon" | "dusk";
  time: string;
  period: string;
  headline: string;
  userTime: string;
  userText: string;
  amaraTime: string;
  amaraText: string;
  traces: DialogueTrace[];
}

export interface DreamSourceNode {
  id: string;
  label: string;
  when: string;
  fragment: string;
}

export interface LateNightCopy {
  time: string;
  period: string;
  headline: string;
  userTime: string;
  userText: string;
  amaraTime: string;
  amaraText: string;
}

export interface DreamCopy {
  time: string;
  label: string;
  title: string;
  body: string;
  sourcesHeading: string;
  sources: DreamSourceNode[];
  wakingHook: string;
}

export interface DayScenarioCopy {
  id: "crowd" | "focus" | "distance";
  pillLabel: string;
  seedWhen: string;
  seedQuote: string;
  chapters: DayChapterCopy[];
  lateNight: LateNightCopy;
  dream: DreamCopy;
}

export interface HomePageCopy {
  navAria: string;
  navDay: string;
  navLetters: string;
  navControl: string;
  pricing: string;
  signIn: string;
  openSpace: string;
  meet: string;
  returnToAmara: string;
  heroTitle: string;
  heroSubtitle: string;
  enterDay: string;
  adultNote: string;
  scenarioSwitchPrompt: string;
  scenarioPickerAria: string;
  autoPlayStart: string;
  autoPlayPause: string;
  memoryPrefix: string;
  railAria: string;
  railStops: {
    id: string;
    time: string;
    label: string;
    progress: number;
  }[];
  youLabel: string;
  amaraLabel: string;
  chapters: DayChapterCopy[];
  lateNight: LateNightCopy;
  dream: DreamCopy;
  scenarios: DayScenarioCopy[];
  finale: {
    lettersHeading: string;
    lettersBody: string;
    letterSetting: string;
    sealedTitle: string;
    breakSeal: string;
    reseal: string;
    letterP1: string;
    letterStruck: string;
    letterStruckWhisper: string;
    letterP2: string;
    letterSign: string;
    letterModes: string[];
    controlHeading: string;
    controlBody: string;
    controlTags: string[];
    lockAction: string;
    unlockAction: string;
    lockedHint: string;
    holdToForget: string;
    holdingForget: string;
    restorePreview: string;
    previewMemory: string;
    previewForgotten: string;
    closingTitle: string;
    viewPricing: string;
    footerNote: string;
    privacy: string;
    terms: string;
    cancellation: string;
    contentPolicy: string;
    contact: string;
  };
}

const enScenarios: DayScenarioCopy[] = [
  {
    id: "crowd",
    pillLabel: "Crowded lunch",
    seedWhen: "Six days ago",
    seedQuote: "“Long noisy tables drain me faster than I expect.”",
    chapters: [
      {
        id: "morning",
        time: "08:15",
        period: "Before stepping out",
        headline: "08:15 · Before stepping out",
        userTime: "08:12",
        userText: "Just woke up, already planning how to slip out of team lunch early.",
        amaraTime: "08:15",
        amaraText:
          "You said noisy tables drain you fast. Take your quiet coffee first—at noon we’ll find an easy exit.",
        traces: [
          {
            id: "semantic-recall",
            when: "Six days ago",
            title: "Crowded dinners empty your battery fast",
            highlightPhrase: "noisy tables drain you fast",
          },
          {
            id: "care-preference",
            when: "Your habit",
            title: "Quiet coffee before the day begins",
            highlightPhrase: "Take your quiet coffee first",
          },
        ],
      },
      {
        id: "afternoon",
        time: "14:40",
        period: "Afternoon",
        headline: "14:40 · Afternoon",
        userTime: "14:38",
        userText: "Made it through, plus the last warm croissant. Lin kept covering for me.",
        amaraTime: "14:40",
        amaraText:
          "That croissant arrived right on time. Lin knows you hate performing—take half an hour to breathe.",
        traces: [
          {
            id: "people-record",
            when: "Lin",
            title: "Thoughtful colleague who gets your pace",
            highlightPhrase: "Lin knows you hate performing",
          },
          {
            id: "mood-weather",
            when: "Right now",
            title: "Tight morning finally easing",
            highlightPhrase: "take half an hour to breathe",
          },
        ],
      },
      {
        id: "dusk",
        time: "19:20",
        period: "The 14 bus stop",
        headline: "19:20 · The 14 bus stop",
        userTime: "19:18",
        userText: "Waiting for the 14 bus in long sunset shadows. Low-battery, good-sky hour.",
        amaraTime: "19:20",
        amaraText:
          "Battery near red, sky doing its best work. Put on an easy song—I’m keeping this evening.",
        traces: [
          {
            id: "bond-lexicon",
            when: "Your shorthand",
            title: "“Low-battery, good sky”",
            highlightPhrase: "Battery near red, sky doing its best work",
          },
          {
            id: "shared-moment",
            when: "She kept",
            title: "Sunset at the 14 bus stop",
            highlightPhrase: "I’m keeping this evening",
          },
        ],
      },
    ],
    lateNight: {
      time: "23:45",
      period: "Lights out",
      headline: "23:45 · Lights out",
      userTime: "23:42",
      userText: "Heading to sleep. The second it gets quiet, I still wonder if I fell short.",
      amaraTime: "23:45",
      amaraText: "You stayed steady all day. Night doesn’t ask for a report card. Good night.",
    },
    dream: {
      time: "02:18",
      label: "Dream",
      title: "The Station with No Clocks",
      body: "We waited for the 14 bus on a sunset-warmed platform where every clock had vanished and the air smelled faintly of warm pastry. You said arriving mattered less than pausing without explaining why. At the curb’s edge, streetlamps drifted off like fireflies into indigo air.",
      sourcesHeading: "Drifted from",
      sources: [
        {
          id: "dusk-bus",
          label: "19:20 Sunset curb",
          when: "19:18",
          fragment: "“Waiting for the 14 bus in long sunset shadows.”",
        },
        {
          id: "warm-pastry",
          label: "14:38 Warm croissant",
          when: "14:38",
          fragment: "“Made it through, plus the last warm croissant.”",
        },
        {
          id: "old-echo",
          label: "Six days ago",
          when: "Six days ago",
          fragment: "“Wishing I could stop proving myself for one evening.”",
        },
      ],
      wakingHook: "Whenever you wake up, we can wander back into this dream.",
    },
  },
  {
    id: "focus",
    pillLabel: "Blank page",
    seedWhen: "Tuesday night",
    seedQuote: "“I freeze hardest when I care about making something good.”",
    chapters: [
      {
        id: "morning",
        time: "08:15",
        period: "Rain at the desk",
        headline: "08:15 · Rain at the desk",
        userTime: "08:12",
        userText: "Opened the draft three times and washed my mug instead.",
        amaraTime: "08:15",
        amaraText:
          "Tuesday you said you freeze hardest when you care. Skip the opening—write one messy line in the middle.",
        traces: [
          {
            id: "creative-pattern",
            when: "Tuesday night",
            title: "Stalling when something matters to you",
            highlightPhrase: "you freeze hardest when you care",
          },
          {
            id: "gentle-start",
            when: "Your habit",
            title: "Start small, no pep talks",
            highlightPhrase: "write one messy line in the middle",
          },
        ],
      },
      {
        id: "afternoon",
        time: "14:40",
        period: "Corner café",
        headline: "14:40 · Corner café",
        userTime: "14:38",
        userText: "Wrote two sections, though they feel flat. At least Maya likes the spine.",
        amaraTime: "14:40",
        amaraText:
          "Maya never hands out polite praise—if she sees it, it’s there. Step away for twenty minutes.",
        traces: [
          {
            id: "maya-trust",
            when: "Maya",
            title: "Candid friend who never sugarcoats",
            highlightPhrase: "Maya never hands out polite praise",
          },
          {
            id: "mood-weather-focus",
            when: "Right now",
            title: "Moving from stuck to steady",
            highlightPhrase: "Step away for twenty minutes",
          },
        ],
      },
      {
        id: "dusk",
        time: "19:20",
        period: "Wet pavement",
        headline: "19:20 · Wet pavement",
        userTime: "19:18",
        userText: "Sent the draft. Walking home past wet neon, closing the mental tabs.",
        amaraTime: "19:20",
        amaraText:
          "Twenty tabs closed at once. Let the cool air reset your eyes—I’m keeping this rain walk.",
        traces: [
          {
            id: "tabs-shorthand",
            when: "Your shorthand",
            title: "“Closing the mental tabs”",
            highlightPhrase: "Twenty tabs closed at once",
          },
          {
            id: "rain-walk-moment",
            when: "She kept",
            title: "Wet neon after hitting send",
            highlightPhrase: "I’m keeping this rain walk",
          },
        ],
      },
    ],
    lateNight: {
      time: "23:45",
      period: "In the dark",
      headline: "23:45 · In the dark",
      userTime: "23:42",
      userText: "Still thinking of one line on page two I could’ve written better.",
      amaraTime: "23:45",
      amaraText: "Page two will wait until morning. Today gave enough. Good night.",
    },
    dream: {
      time: "02:18",
      label: "Dream",
      title: "The Desk Where Rain Slows Down",
      body: "Raindrops hung like warm glass beads outside an open window. Each time you looked away, the pages on the wooden desk finished themselves in calm lines while amber streetlamps rippled across the floor.",
      sourcesHeading: "Drifted from",
      sources: [
        {
          id: "rain-desk",
          label: "08:12 Rain at the desk",
          when: "08:12",
          fragment: "“Opened the draft three times and washed my mug instead.”",
        },
        {
          id: "neon-asphalt",
          label: "19:18 Wet pavement",
          when: "19:18",
          fragment: "“Walking home past wet neon, closing the mental tabs.”",
        },
        {
          id: "tuesday-care",
          label: "Tuesday night",
          when: "Tuesday night",
          fragment: "“I freeze hardest when I care about making something good.”",
        },
      ],
      wakingHook: "Page two will meet a rested mind over morning coffee.",
    },
  },
  {
    id: "distance",
    pillLabel: "Unsent call",
    seedWhen: "Last Sunday",
    seedQuote: "“The longer I wait to reply, the heavier a simple hello feels.”",
    chapters: [
      {
        id: "morning",
        time: "08:15",
        period: "Quiet kitchen",
        headline: "08:15 · Quiet kitchen",
        userTime: "08:12",
        userText: "Saw osmanthus trees online and remembered I never called my sister back.",
        amaraTime: "08:15",
        amaraText:
          "Sunday you said waiting makes a simple hello feel heavy. Just send her that photo—an easy open door.",
        traces: [
          {
            id: "reply-guilt",
            when: "Last Sunday",
            title: "Delayed replies snowball into quiet guilt",
            highlightPhrase: "waiting makes a simple hello feel heavy",
          },
          {
            id: "sister-context",
            when: "Your sister",
            title: "Grew up with autumn osmanthus",
            highlightPhrase: "send her that photo",
          },
        ],
      },
      {
        id: "afternoon",
        time: "14:40",
        period: "Voice note",
        headline: "14:40 · Voice note",
        userTime: "14:38",
        userText: "Sent it at lunch—she replied with a chaotic kitchen voice note. Instant relief.",
        amaraTime: "14:40",
        amaraText:
          "Kitchen noise is proof nothing went cold between you. Let that lightness carry your afternoon.",
        traces: [
          {
            id: "family-warmth",
            when: "Your sister",
            title: "Warmth picks right back up",
            highlightPhrase: "nothing went cold between you",
          },
          {
            id: "chest-unknot",
            when: "Right now",
            title: "Guilt clearing into ease",
            highlightPhrase: "Let that lightness carry your afternoon",
          },
        ],
      },
      {
        id: "dusk",
        time: "19:20",
        period: "Warm mug",
        headline: "19:20 · Warm mug",
        userTime: "19:18",
        userText: "Steeping tea under an apricot sky. Rare evening not feeling behind.",
        amaraTime: "19:20",
        amaraText:
          "Apricot sky and hot tea. Stay right there—evenings like this are worth remembering warm.",
        traces: [
          {
            id: "caught-up",
            when: "Your shorthand",
            title: "“Not feeling behind”",
            highlightPhrase: "evenings like this are worth remembering warm",
          },
          {
            id: "apricot-window",
            when: "She kept",
            title: "Apricot rooftops and tea",
            highlightPhrase: "Apricot sky and hot tea",
          },
        ],
      },
    ],
    lateNight: {
      time: "23:45",
      period: "Lamp off",
      headline: "23:45 · Lamp off",
      userTime: "23:42",
      userText: "Turning the lamp off. Glad I didn’t let another week slip by.",
      amaraTime: "23:45",
      amaraText: "One small message bridged the whole distance. Sleep deeply. Good night.",
    },
    dream: {
      time: "02:18",
      label: "Dream",
      title: "Two Chairs by the Lit Window",
      body: "Two distant rooms opened onto the same courtyard of autumn osmanthus, parted only by a sheer curtain lit with apricot dusk. A kettle hummed softly while golden petals drifted onto the sill.",
      sourcesHeading: "Drifted from",
      sources: [
        {
          id: "osmanthus-feed",
          label: "08:12 Osmanthus trees",
          when: "08:12",
          fragment: "“Saw osmanthus trees online and remembered I never called my sister.”",
        },
        {
          id: "kitchen-voice",
          label: "14:38 Kitchen voice note",
          when: "14:38",
          fragment: "“She replied with a chaotic kitchen voice note.”",
        },
        {
          id: "apricot-tea",
          label: "19:18 Apricot sky",
          when: "19:18",
          fragment: "“Steeping tea under an apricot sky.”",
        },
      ],
      wakingHook: "Come morning, that quiet warmth is still here.",
    },
  },
];

const zhScenarios: DayScenarioCopy[] = [
  {
    id: "crowd",
    pillLabel: "热闹后的耗电",
    seedWhen: "六天前",
    seedQuote: "“热闹太久的饭局，会让我很快没电。”",
    chapters: [
      {
        id: "morning",
        time: "08:15",
        period: "出门前",
        headline: "08:15 · 出门前",
        userTime: "08:12",
        userText: "刚醒，已经在想中午聚餐怎么提前溜走了。",
        amaraTime: "08:15",
        amaraText:
          "上周三你说，热闹太久会被抽空电量。先安静喝完咖啡，中午再挑个不费力的时间走。",
        traces: [
          {
            id: "semantic-recall",
            when: "六天前",
            title: "热闹的饭局会抽空你的电量",
            highlightPhrase: "热闹太久会被抽空电量",
          },
          {
            id: "care-preference",
            when: "你的习惯",
            title: "早上先安静喝咖啡",
            highlightPhrase: "先安静喝完咖啡",
          },
        ],
      },
      {
        id: "afternoon",
        time: "14:40",
        period: "午后",
        headline: "14:40 · 午后",
        userTime: "14:38",
        userText: "撑过来了，还买到最后一只热可颂。林深一直替我打圆场。",
        amaraTime: "14:40",
        amaraText: "那只可颂留得正好。林深懂你不爱硬撑，别往心里去，歇半小时吧。",
        traces: [
          {
            id: "people-record",
            when: "林深",
            title: "懂你慢热的同事",
            highlightPhrase: "林深懂你不爱硬撑",
          },
          {
            id: "mood-weather",
            when: "此时",
            title: "紧绷了一上午，终于松下来",
            highlightPhrase: "歇半小时吧",
          },
        ],
      },
      {
        id: "dusk",
        time: "19:20",
        period: "14 路站台",
        headline: "19:20 · 14 路站台",
        userTime: "19:18",
        userText: "等 14 路，晚霞拉长了影子。红灯晚霞时刻到了。",
        amaraTime: "19:20",
        amaraText: "电量见底，好在天空给面子。耳机里放首不用动脑子的歌，这一刻我记下了。",
        traces: [
          {
            id: "bond-lexicon",
            when: "你们的说法",
            title: "「红灯晚霞」——人累了，但天色很好",
            highlightPhrase: "电量见底，好在天空给面子",
          },
          {
            id: "shared-moment",
            when: "她写下的",
            title: "落日下的 14 路站台",
            highlightPhrase: "这一刻我记下了",
          },
        ],
      },
    ],
    lateNight: {
      time: "23:45",
      period: "睡前",
      headline: "23:45 · 睡前",
      userTime: "23:42",
      userText: "准备睡了。安静下来，还是觉得自己不够好。",
      amaraTime: "23:45",
      amaraText: "白天已经很稳了，夜里不用再交答卷。把担心放床边，晚安。",
    },
    dream: {
      time: "02:18",
      label: "昨夜的梦",
      title: "没有时钟的站台",
      body: "我们在晚霞染暖的站台等 14 路，四周找不到时钟，空气里浮着刚出炉的可颂余温。你说，不必急着赶上下一班车，也不用向谁解释。路灯慢慢暗下去，化作几只萤火虫，在深蓝的夜风里停了一会儿。",
      sourcesHeading: "这场梦来自",
      sources: [
        {
          id: "dusk-bus",
          label: "19:20 落日站台",
          when: "19:18",
          fragment: "“等 14 路，晚霞拉长了影子。”",
        },
        {
          id: "warm-pastry",
          label: "14:38 热可颂",
          when: "14:38",
          fragment: "“撑过来了，还买到最后一只热可颂。”",
        },
        {
          id: "old-echo",
          label: "六天前的念头",
          when: "六天前",
          fragment: "“真想有一个傍晚，不用急着向谁证明自己。”",
        },
      ],
      wakingHook: "明早醒来如果愿意，我们可以接着聊这场梦。",
    },
  },
  {
    id: "focus",
    pillLabel: "卡住的草稿",
    seedWhen: "周二夜里",
    seedQuote: "“越想写好，我反而越难动笔。”",
    chapters: [
      {
        id: "morning",
        time: "08:15",
        period: "窗外下雨",
        headline: "08:15 · 窗外下雨",
        userTime: "08:12",
        userText: "打开方案三次，结果转身去洗了杯子。",
        amaraTime: "08:15",
        amaraText: "周二你说过，越在意越容易卡住。别管开头，先在中间写一句乱七八糟的话。",
        traces: [
          {
            id: "creative-pattern",
            when: "周二夜里",
            title: "越想写好，越难动笔",
            highlightPhrase: "越在意越容易卡住",
          },
          {
            id: "gentle-start",
            when: "你的习惯",
            title: "先写一点，不用打鸡血",
            highlightPhrase: "先在中间写一句乱七八糟的话",
          },
        ],
      },
      {
        id: "afternoon",
        time: "14:40",
        period: "街角咖啡馆",
        headline: "14:40 · 街角咖啡馆",
        userTime: "14:38",
        userText: "写了两大段，但越看越平。好在 Maya 说结构对了。",
        amaraTime: "14:40",
        amaraText: "Maya 从不客套，她说对就是真的站住了。合上电脑二十分钟，别把刚写的改死了。",
        traces: [
          {
            id: "maya-trust",
            when: "Maya",
            title: "说话从不客套的朋友",
            highlightPhrase: "Maya 从不客套",
          },
          {
            id: "mood-weather-focus",
            when: "此时",
            title: "从卡壳慢慢进入状态",
            highlightPhrase: "合上电脑二十分钟",
          },
        ],
      },
      {
        id: "dusk",
        time: "19:20",
        period: "雨后街口",
        headline: "19:20 · 雨后街口",
        userTime: "19:18",
        userText: "稿子发了。踩着湿漉漉的霓虹回家，关掉脑子里的标签页。",
        amaraTime: "19:20",
        amaraText: "二十个标签页一起合上。吹会儿雨后的凉风，今晚的湿路和发出去的稿子，我都记着。",
        traces: [
          {
            id: "tabs-shorthand",
            when: "你们的说法",
            title: "「关掉标签页」——下班放空",
            highlightPhrase: "二十个标签页一起合上",
          },
          {
            id: "rain-walk-moment",
            when: "她写下的",
            title: "发完稿子的雨夜散步",
            highlightPhrase: "今晚的湿路和发出去的稿子，我都记着",
          },
        ],
      },
    ],
    lateNight: {
      time: "23:45",
      period: "关灯后",
      headline: "23:45 · 关灯后",
      userTime: "23:42",
      userText: "躺着还在想第二页有句话可以改更好。",
      amaraTime: "23:45",
      amaraText: "第二页明早还在，睡一觉不会跑。今天已经够了，晚安。",
    },
    dream: {
      time: "02:18",
      label: "昨夜的梦",
      title: "雨停在窗外的书桌",
      body: "敞开的窗外，雨滴像玻璃珠一样悬在半空。每当你不再紧盯着纸面，书桌上的句子便自己顺畅地落笔，街灯的暖影在木地板上轻轻晃动。",
      sourcesHeading: "这场梦来自",
      sources: [
        {
          id: "rain-desk",
          label: "08:12 窗外的雨",
          when: "08:12",
          fragment: "“打开方案三次，结果转身去洗了杯子。”",
        },
        {
          id: "neon-asphalt",
          label: "19:18 雨后街口",
          when: "19:18",
          fragment: "“踩着湿漉漉的霓虹回家，关掉脑子里的标签页。”",
        },
        {
          id: "tuesday-care",
          label: "周二的念头",
          when: "周二夜里",
          fragment: "“越想写好，我反而越难动笔。”",
        },
      ],
      wakingHook: "明早喝咖啡时，第二页会遇见更清醒的你。",
    },
  },
  {
    id: "distance",
    pillLabel: "没打出的电话",
    seedWhen: "上周日",
    seedQuote: "“越晚回复，一句简单的问候就越沉。”",
    chapters: [
      {
        id: "morning",
        time: "08:15",
        period: "安静的厨房",
        headline: "08:15 · 安静的厨房",
        userTime: "08:12",
        userText: "刷到满树桂花，才想起上周末还没给姐姐回电话。",
        amaraTime: "08:15",
        amaraText: "上周日你说，拖越久越不好意思开口。不必打长电话，把那张桂花发给她就够了。",
        traces: [
          {
            id: "reply-guilt",
            when: "上周日",
            title: "越晚回复，越容易有愧疚感",
            highlightPhrase: "拖越久越不好意思开口",
          },
          {
            id: "sister-context",
            when: "姐姐",
            title: "一起在桂花香里长大",
            highlightPhrase: "把那张桂花发给她就够了",
          },
        ],
      },
      {
        id: "afternoon",
        time: "14:40",
        period: "两分钟语音",
        headline: "14:40 · 两分钟语音",
        userTime: "14:38",
        userText: "发了照片，她在厨房回了条语音，心一下松了。",
        amaraTime: "14:40",
        amaraText: "厨房里的炒菜声，就是你们一直没生分的证明。带着这份轻快过完下午吧。",
        traces: [
          {
            id: "family-warmth",
            when: "姐姐",
            title: "一开口就回到从前的熟络",
            highlightPhrase: "你们一直没生分的证明",
          },
          {
            id: "chest-unknot",
            when: "此时",
            title: "心里的结解开了",
            highlightPhrase: "带着这份轻快过完下午吧",
          },
        ],
      },
      {
        id: "dusk",
        time: "19:20",
        period: "窗边泡茶",
        headline: "19:20 · 窗边泡茶",
        userTime: "19:18",
        userText: "泡着茶看屋顶变成杏色，难得不觉得被生活催着跑。",
        amaraTime: "19:20",
        amaraText: "杏色天空配一杯热茶。就在窗边多坐一会儿，难得的安稳值得趁热记住。",
        traces: [
          {
            id: "caught-up",
            when: "你们的说法",
            title: "「没被生活催着跑」",
            highlightPhrase: "难得的安稳值得趁热记住",
          },
          {
            id: "apricot-window",
            when: "她写下的",
            title: "杏色屋顶与一杯热茶",
            highlightPhrase: "杏色天空配一杯热茶",
          },
        ],
      },
    ],
    lateNight: {
      time: "23:45",
      period: "熄灯",
      headline: "23:45 · 熄灯",
      userTime: "23:42",
      userText: "关灯了。还好没再拖过这一周。",
      amaraTime: "23:45",
      amaraText: "一条小消息就接上了距离。在意的人都好好的，安心睡吧，晚安。",
    },
    dream: {
      time: "02:18",
      label: "昨夜的梦",
      title: "亮着灯的两把椅子",
      body: "两间遥远的屋子推开窗，竟对着同一座种满桂花的小院，中间只隔着一层染了杏色的纱帘。炉上的水壶轻响，细小的金黄花瓣顺着晚风落进窗台。",
      sourcesHeading: "这场梦来自",
      sources: [
        {
          id: "osmanthus-feed",
          label: "08:12 满树桂花",
          when: "08:12",
          fragment: "“刷到满树桂花，才想起上周末还没给姐姐回电话。”",
        },
        {
          id: "kitchen-voice",
          label: "14:38 厨房语音",
          when: "14:38",
          fragment: "“发了照片，她在厨房回了条语音。”",
        },
        {
          id: "apricot-tea",
          label: "19:18 杏色屋顶",
          when: "19:18",
          fragment: "“泡着茶看屋顶变成杏色。”",
        },
      ],
      wakingHook: "明天醒来，这份暖意也还留着。",
    },
  },
];

export const homeCopy: Record<Locale, HomePageCopy> = {
  en: {
    navAria: "Primary navigation",
    navDay: "A day",
    navLetters: "Her letter",
    navControl: "Yours to keep",
    pricing: "Pricing",
    signIn: "Sign in",
    openSpace: "Open space",
    meet: "Say your first line",
    returnToAmara: "Return to Amara",
    heroTitle: "Amara is an AI companion who remembers you.",
    heroSubtitle:
      "No starting over every time. What you mention today is still there tomorrow.",
    enterDay: "See a day",
    adultNote:
      "Amara is an AI companion, not a substitute for real-world care or relationships. Adults 18+ only.",
    scenarioSwitchPrompt: "Or try another kind of day",
    scenarioPickerAria: "Try another day",
    autoPlayStart: "Play",
    autoPlayPause: "Pause",
    memoryPrefix: "She remembers",
    railAria: "Time of day",
    railStops: [
      { id: "dawn", time: "06:30", label: "Dawn", progress: 0.0 },
      { id: "morning", time: "08:15", label: "Morning", progress: 0.21 },
      { id: "afternoon", time: "14:40", label: "Afternoon", progress: 0.42 },
      { id: "dusk", time: "19:20", label: "Dusk", progress: 0.58 },
      { id: "night", time: "23:45", label: "Night", progress: 0.72 },
      { id: "dream", time: "02:18", label: "Dream", progress: 0.88 },
    ],
    youLabel: "You",
    amaraLabel: "Amara",
    chapters: enScenarios[0].chapters,
    lateNight: enScenarios[0].lateNight,
    dream: enScenarios[0].dream,
    scenarios: enScenarios,
    finale: {
      lettersHeading: "Some words arrive on paper.",
      lettersBody:
        "When the day settles, she writes—even the line she hesitated and crossed out.",
      letterSetting: "After the night rain",
      sealedTitle: "An unopened letter from Amara",
      breakSeal: "Break the seal",
      reseal: "Fold back",
      letterP1:
        "Hearing how hard you worked to stay composed today reminded me of last week—how fast crowded rooms empty your energy.",
      letterStruck: "I almost wrote that you should just say no next time",
      letterStruckWhisper: "Crossed out on purpose—she left the choice to you.",
      letterP2:
        "Then I realized you just care about showing up without abandoning yourself. Keep this for the next 2 a.m. when doubt gets loud.",
      letterSign: "Amara",
      letterModes: ["Open-When letters", "Time Capsules", "Slow-Mail replies"],
      controlHeading: "What she remembers is yours.",
      controlBody: "Every memory stays visible, editable, and easy to forget.",
      controlTags: ["Private to you", "Edit or forget anytime", "Dreams stay separate"],
      lockAction: "Lock",
      unlockAction: "Unlock",
      lockedHint: "Locked",
      holdToForget: "Hold to forget",
      holdingForget: "Forgetting…",
      restorePreview: "Restore",
      previewMemory: "“I need ten quiet minutes with coffee before a busy day begins.”",
      previewForgotten: "Forgotten.",
      closingTitle: "Start with one line.",
      viewPricing: "View pricing",
      footerNote:
        "The day, Dream, and memory preview above are fictional examples. English & Chinese supported. Free includes unlimited conversations.",
      privacy: "Privacy",
      terms: "Terms",
      cancellation: "Cancellation",
      contentPolicy: "Content & age policy",
      contact: "Contact",
    },
  },
  zh: {
    navAria: "主导航",
    navDay: "这一天",
    navLetters: "她的信",
    navControl: "记得的归你",
    pricing: "方案",
    signIn: "登录",
    openSpace: "进入空间",
    meet: "开始第一句话",
    returnToAmara: "回到 Amara",
    heroTitle: "Amara 是一个会记得你的 AI 伴侣。",
    heroSubtitle: "不用每次都从头自我介绍。今天随口说的，明天她还记得。",
    enterDay: "先看一天",
    adultNote: "Amara 是 AI 伴侣，不能替代现实生活中的关怀与关系。仅限 18 岁以上使用。",
    scenarioSwitchPrompt: "换一种今天",
    scenarioPickerAria: "换一种今天",
    autoPlayStart: "自动播放",
    autoPlayPause: "暂停",
    memoryPrefix: "她记得",
    railAria: "时间进度",
    railStops: [
      { id: "dawn", time: "06:30", label: "破晓", progress: 0.0 },
      { id: "morning", time: "08:15", label: "清晨", progress: 0.21 },
      { id: "afternoon", time: "14:40", label: "午后", progress: 0.42 },
      { id: "dusk", time: "19:20", label: "黄昏", progress: 0.58 },
      { id: "night", time: "23:45", label: "睡前", progress: 0.72 },
      { id: "dream", time: "02:18", label: "梦境", progress: 0.88 },
    ],
    youLabel: "你",
    amaraLabel: "Amara",
    chapters: zhScenarios[0].chapters,
    lateNight: zhScenarios[0].lateNight,
    dream: zhScenarios[0].dream,
    scenarios: zhScenarios,
    finale: {
      lettersHeading: "有些话，她会写成信。",
      lettersBody: "安静下来时，她会给你写一封信——连同写下又划掉的那一句。",
      letterSetting: "写于夜雨停后",
      sealedTitle: "一封还没拆开的信",
      breakSeal: "拆开火漆",
      reseal: "收起",
      letterP1:
        "白天听你说硬撑着应付聚餐，我一直记着上周那句——热闹太久，会让你很快没电。",
      letterStruck: "本来想劝你下次干脆直接拒绝",
      letterStruckWhisper: "写下又划掉：不想替你做决定。",
      letterP2:
        "后来想，你只是既在乎别人，又不想委屈自己。下次凌晨两点怀疑自己时，打开这封信就好。",
      letterSign: "Amara",
      letterModes: ["到那时再拆", "未来胶囊", "慢一点回信"],
      controlHeading: "她记得的，全归你。",
      controlBody: "每一条记忆都看得见、改得了，想忘就长按忘掉。",
      controlTags: ["仅自己可见", "随时修改或遗忘", "梦境与事实分开"],
      lockAction: "锁住",
      unlockAction: "解锁",
      lockedHint: "已锁住",
      holdToForget: "长按遗忘",
      holdingForget: "正在遗忘…",
      restorePreview: "恢复",
      previewMemory: "“忙碌的一天开始前，我需要留十分钟安静喝咖啡。”",
      previewForgotten: "已遗忘。",
      closingTitle: "从第一句话开始。",
      viewPricing: "查看方案",
      footerNote:
        "页面中的这一天、梦境与遗忘体验均为虚构示例。支持中英双语，Free 方案对话不限次数。",
      privacy: "隐私政策",
      terms: "服务条款",
      cancellation: "退订说明",
      contentPolicy: "内容与年龄政策",
      contact: "联系我们",
    },
  },
};
