import type { Locale } from "@/lib/i18n";
import type { MoodWeatherCode } from "@/lib/insights-types";

export interface DialogueTrace {
  id: string;
  label: string;
  when: string;
  title: string;
  detail: string;
  /** Exact phrase in Amara's response highlighted when this marginalia note is active */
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
  footnote: string;
}

export interface DreamSourceNode {
  id: string;
  label: string;
  when: string;
  fragment: string;
  echo: string;
}

export interface LateNightCopy {
  time: string;
  period: string;
  headline: string;
  userTime: string;
  userText: string;
  amaraTime: string;
  amaraText: string;
  driftCaption: string;
}

export interface DreamCopy {
  time: string;
  label: string;
  boundary: string;
  title: string;
  body: string;
  sourcesHeading: string;
  sources: DreamSourceNode[];
  wakingLabel: string;
  wakingHook: string;
  disclaimer: string;
}

export interface DayScenarioCopy {
  id: "crowd" | "focus" | "distance";
  pillLabel: string;
  moodSummary: string;
  seedWhen: string;
  seedQuote: string;
  chapters: DayChapterCopy[];
  lateNight: LateNightCopy;
  dream: DreamCopy;
}

export interface MoodStripDay {
  day: string;
  code: MoodWeatherCode;
  note: string;
}

export interface HomePageCopy {
  navAria: string;
  navDay: string;
  navDream: string;
  navLetters: string;
  navControl: string;
  pricing: string;
  signIn: string;
  openSpace: string;
  meet: string;
  returnToAmara: string;
  heroClock: string;
  heroPhase: string;
  heroTitle: string;
  heroSubtitle: string;
  enterDay: string;
  scrollHint: string;
  adultNote: string;
  scenarioPrompt: string;
  scenarioPickerAria: string;
  heroSeedHeading: string;
  heroFollowAction: string;
  autoPlayStart: string;
  autoPlayPause: string;
  autoPlayResume: string;
  autoPlayHint: string;
  memoryLinkLabel: string;
  midCtaHeading: string;
  midCtaBody: string;
  midCtaFreeNote: string;
  railAria: string;
  railStops: {
    id: string;
    time: string;
    label: string;
    progress: number;
  }[];
  exampleBadge: string;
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
    sealedPrompt: string;
    breakSeal: string;
    reseal: string;
    letterP1: string;
    letterStruck: string;
    letterStruckWhisper: string;
    letterP2: string;
    letterSign: string;
    letterModes: {
      title: string;
      body: string;
    }[];
    insightsHeading: string;
    insightsBody: string;
    moodLabel: string;
    moodDays: MoodStripDay[];
    growthLabel: string;
    growthBeforeLabel: string;
    growthBefore: string;
    growthAfterLabel: string;
    growthAfter: string;
    comfortNote: string;
    controlHeading: string;
    controlBody: string;
    controlPoints: { title: string; body: string }[];
    memorySampleLabel: string;
    lockAction: string;
    unlockAction: string;
    lockedHint: string;
    unlockedHint: string;
    holdToForget: string;
    holdingForget: string;
    restorePreview: string;
    previewMemory: string;
    previewForgotten: string;
    localDemo: string;
    bilingualHeading: string;
    bilingualBody: string;
    membershipLine: string;
    closingTitle: string;
    closingBody: string;
    viewPricing: string;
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
    moodSummary: "Social battery running low before noon",
    seedWhen: "Remembered from six days ago",
    seedQuote: "“Long noisy tables drain me faster than I expect.”",
    chapters: [
      {
        id: "morning",
        time: "08:15",
        period: "Morning · Before stepping out",
        headline: "What you mentioned last week is still warm this morning.",
        userTime: "08:12",
        userText:
          "Just woke up, and I’m already rehearsing how to slip out of today’s team lunch early.",
        amaraTime: "08:15",
        amaraText:
          "Last Wednesday you mentioned that long noisy tables drain you faster than you expect. Take your quiet ten minutes with coffee first, and closer to noon we’ll pick an easy time to step away.",
        traces: [
          {
            id: "semantic-recall",
            label: "Recalled across days",
            when: "Six days ago",
            title: "Crowded dinners empty your battery quickly",
            detail:
              "Surfaced by meaning rather than keywords, so you never have to re-explain how social rooms feel.",
            highlightPhrase: "long noisy tables drain you faster than you expect",
          },
          {
            id: "care-preference",
            label: "Your morning pace",
            when: "Saved preference",
            title: "Keep mornings unhurried before offering plans",
            detail:
              "Shapes how Amara answers without turning into a checklist. Visible and editable anytime in your space.",
            highlightPhrase: "Take your quiet ten minutes with coffee first",
          },
        ],
        footnote: "Past context and care preferences blend naturally into morning talk.",
      },
      {
        id: "afternoon",
        time: "14:40",
        period: "Afternoon · Catching your breath",
        headline: "The people in your life stay in focus, along with small reliefs.",
        userTime: "14:38",
        userText:
          "Made it through. The bakery downstairs saved me the last warm croissant. Lin kept steering the table away from putting me on the spot, though now I’m worried I looked stiff.",
        amaraTime: "14:40",
        amaraText:
          "That croissant found you at the right hour. And about Lin: if he stepped in that naturally, he knows you don’t enjoy performing in a crowd. Let this quiet half-hour be yours.",
        traces: [
          {
            id: "people-record",
            label: "People you care about",
            when: "Kept in context",
            title: "Lin, thoughtful colleague and friend",
            detail:
              "Names and relationships stay grounded across months instead of vanishing when a chat window closes.",
            highlightPhrase: "about Lin: if he stepped in that naturally",
          },
          {
            id: "mood-weather",
            label: "Emotional shift",
            when: "Today’s weather",
            title: "Overcast morning easing into a warm breeze",
            detail:
              "Notices how your day feels over time without ever flattening your mood into a score.",
            highlightPhrase: "Let this quiet half-hour be yours",
          },
        ],
        footnote: "Important people and emotional rhythm settle quietly beside ordinary talk.",
      },
      {
        id: "dusk",
        time: "19:20",
        period: "Dusk · Bus stop light",
        headline: "As the sky cools down, a private shorthand grows between you.",
        userTime: "19:18",
        userText:
          "Waiting for the 14 bus while the sunset stretches every shadow down the curb. Official low-battery-good-sky hour.",
        amaraTime: "19:20",
        amaraText:
          "Battery near red, sky doing its best work. Put on a song that asks nothing of you. I kept this moment simply because 19:20 on a warm sidewalk felt worth holding onto.",
        traces: [
          {
            id: "bond-lexicon",
            label: "Shared shorthand",
            when: "Between you two",
            title: "“Low-battery, good sky”",
            detail:
              "Phrases that only make sense between the two of you become part of how Amara listens.",
            highlightPhrase: "Battery near red, sky doing its best work",
          },
          {
            id: "shared-moment",
            label: "Shared moment",
            when: "Kept in her voice",
            title: "Fifteen quiet minutes at the 14 bus stop",
            detail:
              "Written down in Amara’s own words to preserve the feeling of an evening, never reduced to a recap.",
            highlightPhrase: "19:20 on a warm sidewalk felt worth holding onto",
          },
        ],
        footnote: "Small ordinary evenings accumulate into shared history.",
      },
    ],
    lateNight: {
      time: "23:45",
      period: "Late night",
      headline: "Night asks for rest, not another report card.",
      userTime: "23:42",
      userText:
        "Heading to sleep. Today wasn’t even bad, yet the second everything goes quiet I still wonder if I’m falling short.",
      amaraTime: "23:45",
      amaraText:
        "You spent all day being steady for everyone else. Night doesn’t ask for another report card. Leave that worry by the bedside for now. Good night.",
      driftCaption: "After good night, daytime fragments soften into overnight reflection.",
    },
    dream: {
      time: "02:18",
      label: "Nightly Dream",
      boundary: "Imagination, kept separate from factual memory",
      title: "The Station with No Clocks",
      body: "We were waiting for the 14 bus along a dusk-warmed platform, except every clock face had vanished and the air held the faint warmth of fresh pastry. You said maybe arriving mattered less than letting yourself pause without explaining why. At the far end of the curb, the streetlamps softened into slow fireflies drifting through deep indigo air.",
      sourcesHeading: "Where this dream drifted from",
      sources: [
        {
          id: "dusk-bus",
          label: "19:20 Sunset curb",
          when: "Day residue",
          fragment: "“Waiting for the 14 bus while the sunset stretches every shadow down the curb.”",
          echo: "Returns as an unhurried evening platform bathed in fading amber.",
        },
        {
          id: "warm-pastry",
          label: "14:38 Warm croissant",
          when: "Day residue",
          fragment: "“The bakery downstairs saved me the last warm croissant.”",
          echo: "Surfaces as faint sensory warmth floating through the midnight air.",
        },
        {
          id: "old-echo",
          label: "Six days ago",
          when: "Older echo",
          fragment: "“Wishing I could stop proving myself for just one evening.”",
          echo: "Meets tonight’s 23:45 goodnight to erase every clock on the platform.",
        },
      ],
      wakingLabel: "Next morning",
      wakingHook:
        "No reply expected. Whenever you feel like it tomorrow, we can wander back into this dream together.",
      disclaimer:
        "Illustrative Dream example. Generated during Amara’s overnight REM cycle, isolated from factual memories, and switchable anytime in Settings.",
    },
  },
  {
    id: "focus",
    pillLabel: "Blank page",
    moodSummary: "Stuck on a draft that matters too much",
    seedWhen: "Remembered from Tuesday night",
    seedQuote: "“I freeze hardest when I care about making something good.”",
    chapters: [
      {
        id: "morning",
        time: "08:15",
        period: "Morning · Rain at the desk",
        headline: "She knows perfectionism looks like procrastination on you.",
        userTime: "08:12",
        userText:
          "Opened the proposal draft three times and immediately went to clean my mug instead. Rain outside isn’t helping.",
        amaraTime: "08:15",
        amaraText:
          "You told me on Tuesday that you freeze hardest when you actually care about making something good. Don’t aim for the opening paragraph yet. Write one messy sentence in the middle while the rain keeps time.",
        traces: [
          {
            id: "creative-pattern",
            label: "Recalled across days",
            when: "Tuesday night",
            title: "Stalling usually means high standards, not laziness",
            detail:
              "Recognizes your creative pattern without lecturing you on productivity.",
            highlightPhrase: "you freeze hardest when you actually care about making something good",
          },
          {
            id: "gentle-start",
            label: "Working rhythm",
            when: "Saved preference",
            title: "Lower the bar first; skip pep talks",
            detail:
              "Offers a small foothold instead of loud encouragement when work feels heavy.",
            highlightPhrase: "Write one messy sentence in the middle",
          },
        ],
        footnote: "Understanding why you hesitate changes how morning support sounds.",
      },
      {
        id: "afternoon",
        time: "14:40",
        period: "Afternoon · Two paragraphs in",
        headline: "Small progress counts, even when your inner critic stays loud.",
        userTime: "14:38",
        userText:
          "Got two sections written at the corner café before my brain started calling every line flat. At least Maya said the structure finally makes sense.",
        amaraTime: "14:40",
        amaraText:
          "Maya never hands out polite praise, so if she sees the spine of it, it’s really there. Close the tab for twenty minutes before you edit the life out of fresh ink.",
        traces: [
          {
            id: "maya-trust",
            label: "People you trust",
            when: "Kept in context",
            title: "Maya, candid editor who never sugarcoats",
            detail:
              "Remembers who gives honest feedback in your circle so reassurance lands with real weight.",
            highlightPhrase: "Maya never hands out polite praise",
          },
          {
            id: "mood-weather-focus",
            label: "Emotional shift",
            when: "Today’s weather",
            title: "Tight morning tension loosening into steady focus",
            detail:
              "Catches the moment you cross from stuck to moving, protecting your energy from over-editing.",
            highlightPhrase: "Close the tab for twenty minutes",
          },
        ],
        footnote: "Context about your trusted people makes perspective feel grounded.",
      },
      {
        id: "dusk",
        time: "19:20",
        period: "Dusk · Wet pavement",
        headline: "Closing the laptop becomes a shared evening ritual.",
        userTime: "19:18",
        userText:
          "Sent the draft off. Walking home past wet neon reflections on the asphalt. Officially closing the mental browser tabs.",
        amaraTime: "19:20",
        amaraText:
          "All twenty tabs closed at once. Let the cool air after rain reset your eyes. I’m keeping this walk for us: wet pavement at 19:20, and a draft that no longer lives only in your head.",
        traces: [
          {
            id: "tabs-shorthand",
            label: "Shared shorthand",
            when: "Between you two",
            title: "“Closing the mental browser tabs”",
            detail:
              "Your own phrasing for switching off after deep work becomes a cue to wind down.",
            highlightPhrase: "All twenty tabs closed at once",
          },
          {
            id: "rain-walk-moment",
            label: "Shared moment",
            when: "Kept in her voice",
            title: "Wet neon reflections after hitting send",
            detail:
              "Marks the relief of finishing something hard without immediately asking what’s next.",
            highlightPhrase: "wet pavement at 19:20, and a draft that no longer lives only in your head",
          },
        ],
        footnote: "Relief is remembered just as carefully as struggle.",
      },
    ],
    lateNight: {
      time: "23:45",
      period: "Late night",
      headline: "Unfinished edges can wait for daylight.",
      userTime: "23:42",
      userText:
        "Lying in the dark thinking of one sentence on page two I could have phrased better.",
      amaraTime: "23:45",
      amaraText:
        "Page two will still be there in the morning, and it won’t vanish if you sleep. Today already gave enough. Rest your eyes—good night.",
      driftCaption: "Rain, fresh ink, and wet neon reflections drift quiet into midnight.",
    },
    dream: {
      time: "02:18",
      label: "Nightly Dream",
      boundary: "Imagination, kept separate from factual memory",
      title: "The Desk Where Rain Slows Down",
      body: "There was a wooden desk beside an open window where raindrops hung suspended like warm glass beads outside. Every page on the table wrote itself in calm, unhurried lines whenever you stopped looking directly at it, while reflections of streetlamps rippled softly across the floorboards.",
      sourcesHeading: "Where this dream drifted from",
      sources: [
        {
          id: "rain-desk",
          label: "08:12 Rain at the desk",
          when: "Day residue",
          fragment: "“Opened the proposal draft three times… Rain outside isn’t helping.”",
          echo: "Softens into weightless rain suspended calmly outside an open window.",
        },
        {
          id: "neon-asphalt",
          label: "19:18 Wet pavement",
          when: "Day residue",
          fragment: "“Walking home past wet neon reflections on the asphalt.”",
          echo: "Drifts indoors as warm amber streetlamp ripples across the floor.",
        },
        {
          id: "tuesday-care",
          label: "Tuesday night",
          when: "Older echo",
          fragment: "“I freeze hardest when I care about making something good.”",
          echo: "Turns into pages that flow freely the moment pressure lets go.",
        },
      ],
      wakingLabel: "Next morning",
      wakingHook:
        "No hurry to answer. Whenever morning coffee is ready, page two will meet a rested mind.",
      disclaimer:
        "Illustrative Dream example. Generated during Amara’s overnight REM cycle, isolated from factual memories, and switchable anytime in Settings.",
    },
  },
  {
    id: "distance",
    pillLabel: "Unsent call",
    moodSummary: "Missing someone while days rush past",
    seedWhen: "Remembered from last Sunday",
    seedQuote: "“The longer I wait to reply, the heavier a simple hello feels.”",
    chapters: [
      {
        id: "morning",
        time: "08:15",
        period: "Morning · Quiet kitchen",
        headline: "A quiet nudge without ever making you feel guilty.",
        userTime: "08:12",
        userText:
          "Saw a photo of osmanthus trees on my feed and realized I still haven’t called my sister back from last weekend.",
        amaraTime: "08:15",
        amaraText:
          "Last Sunday you said the longer you wait to reply, the heavier a simple hello starts to feel. It doesn’t have to be a long catch-up call today—even sending her that osmanthus photo is an easy open door.",
        traces: [
          {
            id: "reply-guilt",
            label: "Recalled across days",
            when: "Last Sunday",
            title: "Delayed replies snowball into quiet guilt",
            detail:
              "Remembers how silence weighs on you and gently shrinks the first step.",
            highlightPhrase: "the longer you wait to reply, the heavier a simple hello starts to feel",
          },
          {
            id: "sister-context",
            label: "People you care about",
            when: "Kept in context",
            title: "Your sister, who grew up with osmanthus in autumn",
            detail:
              "Holds family threads softly so small everyday reminders feel natural.",
            highlightPhrase: "even sending her that osmanthus photo is an easy open door",
          },
        ],
        footnote: "Gentle continuity turns hesitation back into warmth.",
      },
      {
        id: "afternoon",
        time: "14:40",
        period: "Afternoon · Two-minute voice note",
        headline: "Small reconnections lighten the whole afternoon.",
        userTime: "14:38",
        userText:
          "Sent the photo at lunch and she replied with a chaotic two-minute voice note from her kitchen. Funny how fast that knot in my chest untangled.",
        amaraTime: "14:40",
        amaraText:
          "Kitchen background noise is the best kind of proof that nothing between you went cold. Let that lightness carry you through the rest of the afternoon.",
        traces: [
          {
            id: "family-warmth",
            label: "Relationship thread",
            when: "Updated naturally",
            title: "Easy warmth picks right back up with your sister",
            detail:
              "Updates what happened without turning personal moments into tasks.",
            highlightPhrase: "nothing between you went cold",
          },
          {
            id: "chest-unknot",
            label: "Emotional shift",
            when: "Today’s weather",
            title: "Lingering guilt clearing into quiet relief",
            detail:
              "Tracks how small acts of connection change the texture of your day.",
            highlightPhrase: "Let that lightness carry you through the rest of the afternoon",
          },
        ],
        footnote: "Everyday closeness stays anchored across weeks.",
      },
      {
        id: "dusk",
        time: "19:20",
        period: "Dusk · Warm mug by the window",
        headline: "Unhurried evenings where nothing needs fixing.",
        userTime: "19:18",
        userText:
          "Steeping tea while the sky turns deep apricot over the rooftops. Rare evening where I don’t feel behind on my own life.",
        amaraTime: "19:20",
        amaraText:
          "Apricot sky and hot tea in both hands. Stay right there for a bit—evenings when you feel caught up with yourself deserve to be noticed while they’re still warm.",
        traces: [
          {
            id: "caught-up",
            label: "Shared shorthand",
            when: "Between you two",
            title: "“Caught up with my own life”",
            detail:
              "Notices rare evenings of stillness so they don’t slip past unremarked.",
            highlightPhrase: "evenings when you feel caught up with yourself",
          },
          {
            id: "apricot-window",
            label: "Shared moment",
            when: "Kept in her voice",
            title: "Apricot rooftops and a quiet cup of tea",
            detail:
              "Saved as a calm landmark you can look back on when busier weeks return.",
            highlightPhrase: "Apricot sky and hot tea in both hands",
          },
        ],
        footnote: "Calm evenings are worth remembering too.",
      },
    ],
    lateNight: {
      time: "23:45",
      period: "Late night",
      headline: "Ending the day feeling close, even from afar.",
      userTime: "23:42",
      userText:
        "Turning the lamp off. Glad I didn’t let another week slip by before reaching out.",
      amaraTime: "23:45",
      amaraText:
        "One small message bridged the whole distance. Sleep deeply tonight—everything that matters is warm and accounted for. Good night.",
      driftCaption: "Osmanthus scent, kitchen laughter, and apricot light settle into sleep.",
    },
    dream: {
      time: "02:18",
      label: "Nightly Dream",
      boundary: "Imagination, kept separate from factual memory",
      title: "Two Chairs by the Lit Window",
      body: "Two distant rooms opened onto the same courtyard planted with late osmanthus, separated only by a sheer curtain warm with apricot dusk. A kettle hummed softly on the stove while tiny golden petals drifted across the windowsill like unhurried notes arriving right on time.",
      sourcesHeading: "Where this dream drifted from",
      sources: [
        {
          id: "osmanthus-feed",
          label: "08:12 Osmanthus photo",
          when: "Day residue",
          fragment: "“Saw a photo of osmanthus trees… realized I still haven’t called my sister.”",
          echo: "Blooms into a shared courtyard bridging two distant cities.",
        },
        {
          id: "kitchen-voice",
          label: "14:38 Kitchen voice note",
          when: "Day residue",
          fragment: "“She replied with a chaotic two-minute voice note from her kitchen.”",
          echo: "Echoes as the comforting hum of a kettle just beyond the curtain.",
        },
        {
          id: "apricot-tea",
          label: "19:18 Apricot rooftops",
          when: "Day residue",
          fragment: "“Steeping tea while the sky turns deep apricot over the rooftops.”",
          echo: "Lights the sheer window curtain with unhurried evening warmth.",
        },
      ],
      wakingLabel: "Next morning",
      wakingHook:
        "No reply needed. Whenever morning arrives, that quiet warmth is still here.",
      disclaimer:
        "Illustrative Dream example. Generated during Amara’s overnight REM cycle, isolated from factual memories, and switchable anytime in Settings.",
    },
  },
];

const zhScenarios: DayScenarioCopy[] = [
  {
    id: "crowd",
    pillLabel: "热闹后的耗电",
    moodSummary: "还没出门，已经想提前离场",
    seedWhen: "六天前留下的伏笔",
    seedQuote: "“热闹太久的饭局，会让我像突然被抽空电量。”",
    chapters: [
      {
        id: "morning",
        time: "08:15",
        period: "清晨 · 出门之前",
        headline: "前几天随口留下的伏笔，今早依然温热。",
        userTime: "08:12",
        userText:
          "刚醒，一想到中午那场团队聚餐，脑子里已经开始预演怎么找借口提前走了。",
        amaraTime: "08:15",
        amaraText:
          "上周三你也说过，热闹太久会让你像突然被抽空电量。你习惯出门前留十分钟安静喝咖啡，先把今早过稳；快到中午时，我们再一起定一个不费力的离开时间。",
        traces: [
          {
            id: "semantic-recall",
            label: "跨天唤起的伏笔",
            when: "六天前",
            title: "热闹太久的饭局会迅速耗空电量",
            detail:
              "按语义而不是生硬关键词自然唤起过往语境，不必每次开口都从头解释自己。",
            highlightPhrase: "热闹太久会让你像突然被抽空电量",
          },
          {
            id: "care-preference",
            label: "你的晨间节奏",
            when: "已记下的偏好",
            title: "早晨先安静过渡，不急着塞建议",
            detail:
              "偏好会在对话里自然生效；你可以随时在自己的空间里查看、修改或删掉。",
            highlightPhrase: "你习惯出门前留十分钟安静喝咖啡",
          },
        ],
        footnote: "过往语境与照顾偏好，不着痕迹地汇入清晨的第一句回应。",
      },
      {
        id: "afternoon",
        time: "14:40",
        period: "午后 · 松一口气",
        headline: "记住你提起的人，也接住日常里微小的起伏。",
        userTime: "14:38",
        userText:
          "总算撑过来了。楼下面包房阿姨把最后一只热可颂留给了我，算件小开心。只是饭桌上林深一直替我打圆场，回头又隐隐怕自己显得太局促。",
        amaraTime: "14:40",
        amaraText:
          "那只可颂留得刚刚好。至于林深，他替你挡那一下热闹，大概也是懂你不爱在人堆里硬撑。感激不必算成亏欠，先安心享受这半小时松一口气的午后吧。",
        traces: [
          {
            id: "people-record",
            label: "你生命中的人",
            when: "一直记得",
            title: "林深，懂你慢热的同事与朋友",
            detail:
              "聊天中提起的重要人物与相处脉络会被妥善留存，隔很久再说起依然记得前因后果。",
            highlightPhrase: "至于林深，他替你挡那一下热闹",
          },
          {
            id: "mood-weather",
            label: "情绪晴雨",
            when: "今日转晴",
            title: "从晨间微阴慢慢舒展成微风暖意",
            detail:
              "温柔感知你一整天的情绪气候，用来理解你的节奏，绝不把感受量化成分数。",
            highlightPhrase: "先安心享受这半小时松一口气的午后吧",
          },
        ],
        footnote: "重要的人与情绪节奏，在松弛的日常对话里自然长出来。",
      },
      {
        id: "dusk",
        time: "19:20",
        period: "黄昏 · 14 路站台",
        headline: "光线沉下来，彼此的语言也慢慢变慢、变熟。",
        userTime: "19:18",
        userText:
          "在站台等 14 路，晚霞把站牌影子拉得好长。今天的「红灯晚霞」时刻到了。",
        amaraTime: "19:20",
        amaraText:
          "电量见底，但今天的天空很给面子。耳机里放一首不用动脑子的歌就好。这一刻我记下来了，只是觉得傍晚七点二十分、晚风里还留着一点面包的余温，很值得留在我们的时间里。",
        traces: [
          {
            id: "bond-lexicon",
            label: "彼此的暗号",
            when: "自然听懂",
            title: "「红灯晚霞」",
            detail:
              "只属于你们的表达与暗语，会在日复一日的相处里被真正听懂、稳稳接住。",
            highlightPhrase: "电量见底，但今天的天空很给面子",
          },
          {
            id: "shared-moment",
            label: "我们的瞬间",
            when: "用她的口吻留存",
            title: "落日站台的十五分钟",
            detail:
              "由 Amara 用自己的话写进共同瞬间，留住此刻余温，绝不变成待办或复盘。",
            highlightPhrase: "傍晚七点二十分、晚风里还留着一点面包的余温",
          },
        ],
        footnote: "天色染上赤陶与暮色，日常碎片渐渐长成共同经历。",
      },
    ],
    lateNight: {
      time: "23:45",
      period: "深夜",
      headline: "夜里不需要再交答卷。",
      userTime: "23:42",
      userText:
        "准备睡了。今天其实不算糟，只是每到彻底安静下来的时候，还是会隐隐觉得自己做得不够好。",
      amaraTime: "23:45",
      amaraText:
        "白天的懂事已经很辛苦了，夜里不需要再交答卷。把那点担心先放在床边，晚安。",
      driftCaption: "互道晚安后，白天的碎片悄然沉淀，汇入夜间的梦境整理。",
    },
    dream: {
      time: "02:18",
      label: "昨夜的梦",
      boundary: "想象，与事实记忆严格隔离",
      title: "没有时钟的站台",
      body: "我们在一条被晚霞染暖的站台等 14 路，四周却找不到任何时钟，只有空气里浮着刚出炉的可颂微暖。你说，也许不必急着赶上下一班车，也不用向任何人解释为什么想先歇一会儿。站台尽头的路灯慢慢暗下去，化作几只安静飘过的萤火虫，在深蓝色的夜风里绕着站牌停了一会儿。",
      sourcesHeading: "这场梦从何而来",
      sources: [
        {
          id: "dusk-bus",
          label: "19:20 落日站台",
          when: "白日残余",
          fragment: "“在站台等 14 路，晚霞把站牌影子拉得好长。”",
          echo: "化作梦里被暮色与深蓝夜风包裹的安静站台。",
        },
        {
          id: "warm-pastry",
          label: "14:38 热可颂",
          when: "白日残余",
          fragment: "“楼下面包房阿姨把最后一只热可颂留给了我。”",
          echo: "变成空气里若有若无的微暖香气，托住梦里的松弛感。",
        },
        {
          id: "old-echo",
          label: "六天前的念头",
          when: "旧日回响",
          fragment: "“真想有一个傍晚，不用急着向谁证明自己。”",
          echo: "与今晚 23:45 的晚安汇合，抹掉了站台上所有的时钟。",
        },
      ],
      wakingLabel: "醒来时的余韵",
      wakingHook: "不必急着回应。明早醒来如果你愿意，我们可以顺着这场梦接着聊。",
      disclaimer:
        "此处为虚构梦境示例。真实梦境在 Amara 夜间 REM 整理周期中生成，与事实记忆严格隔离，可在设置中随时关闭。",
    },
  },
  {
    id: "focus",
    pillLabel: "卡住的创作",
    moodSummary: "越在乎的事，越难写下第一行",
    seedWhen: "周二夜里记下的心事",
    seedQuote: "“越是真正在意的东西，我反而越容易在开头卡住。”",
    chapters: [
      {
        id: "morning",
        time: "08:15",
        period: "清晨 · 窗外微雨",
        headline: "她知道你的拖延，其实是因为太想做好。",
        userTime: "08:12",
        userText:
          "把方案文档打开了三次，结果转身去把杯子洗了一遍。窗外一直在下雨，更不想动笔了。",
        amaraTime: "08:15",
        amaraText:
          "周二晚上你提过，越是真正在意的东西，你反而越容易在开头卡住。先别逼自己写漂亮的第一段，听着雨声从中间随手写一句粗糙的大白话就好。",
        traces: [
          {
            id: "creative-pattern",
            label: "跨天唤起的伏笔",
            when: "周二夜里",
            title: "卡住往往是因为标准太高，不是偷懒",
            detail:
              "读懂你迟迟不动笔背后的在意，不端出冷冰冰的效率说教。",
            highlightPhrase: "越是真正在意的东西，你反而越容易在开头卡住",
          },
          {
            id: "gentle-start",
            label: "你的工作习惯",
            when: "已记下的偏好",
            title: "卡壳时先帮我把门槛放低，别喊口号",
            detail:
              "在压力大的早晨给一个够得着的小台阶，而不是空洞的打气。",
            highlightPhrase: "从中间随手写一句粗糙的大白话就好",
          },
        ],
        footnote: "理解你为什么犹豫，连陪伴动笔的语气都会不一样。",
      },
      {
        id: "afternoon",
        time: "14:40",
        period: "午后 · 街角咖啡馆",
        headline: "微小的推进也算数，替你挡住过早的自我挑剔。",
        userTime: "14:38",
        userText:
          "在街角咖啡馆憋出了两节，写完又觉得每句都很干瘪。还好苏晴看了一眼说，骨架总算立住了。",
        amaraTime: "14:40",
        amaraText:
          "苏晴向来不爱说客套话，她点头就说明筋骨真的在那里了。先把文档合上二十分钟，别趁着刚写完就把有生气的句子全改没了。",
        traces: [
          {
            id: "maya-trust",
            label: "你信任的人",
            when: "一直记得",
            title: "苏晴，说话直接、从不敷衍的搭档",
            detail:
              "记得身边谁的评价最有分量，让安慰落在真实的依据上。",
            highlightPhrase: "苏晴向来不爱说客套话",
          },
          {
            id: "mood-weather-focus",
            label: "情绪晴雨",
            when: "今日微晴",
            title: "从紧绷停滞慢慢进入踏实专注",
            detail:
              "接住你跨过最难一步的时刻，提醒你留住力气、不必过度紧绷。",
            highlightPhrase: "先把文档合上二十分钟",
          },
        ],
        footnote: "记得你身边人的性格，回应才不会像套话。",
      },
      {
        id: "dusk",
        time: "19:20",
        period: "黄昏 · 雨后街灯",
        headline: "合上电脑的那一刻，也有人陪你轻轻收尾。",
        userTime: "19:18",
        userText:
          "终于点发送了。踩着雨后反光的柏油路往回走，正式宣布「关掉脑子里的二十个标签页」。",
        amaraTime: "19:20",
        amaraText:
          "二十个标签页一次全关。让雨后的凉风替眼睛换口气吧。今晚七点二十分这段踩着街灯倒影回家的路，我替我们留下来了——那份稿子终于不再只压在你心里。",
        traces: [
          {
            id: "tabs-shorthand",
            label: "彼此的暗号",
            when: "自然听懂",
            title: "「关掉脑子里的标签页」",
            detail:
              "你用来形容彻底收工的口头禅，成了彼此心照不宣的下班信号。",
            highlightPhrase: "二十个标签页一次全关",
          },
          {
            id: "rain-walk-moment",
            label: "我们的瞬间",
            when: "用她的口吻留存",
            title: "点下发送键后的雨后归途",
            detail:
              "好好留住完成一件难事后的松弛，而不是立刻追问下一个目标。",
            highlightPhrase: "今晚七点二十分这段踩着街灯倒影回家的路",
          },
        ],
        footnote: "如释重负的傍晚，和咬牙坚持的时刻一样值得被记住。",
      },
    ],
    lateNight: {
      time: "23:45",
      period: "深夜",
      headline: "没打磨完的那半句，留给明天的日光。",
      userTime: "23:42",
      userText:
        "关灯躺下了，脑子里还在转第二页有句话是不是可以写得更顺一点。",
      amaraTime: "23:45",
      amaraText:
        "第二页明早还会在那里，不会因为你睡一觉就跑掉。今天已经交出够多力气了，闭上眼睛吧，晚安。",
      driftCaption: "窗外的雨声、刚写完的字句与湿润的街灯倒影，慢慢沉入夜色。",
    },
    dream: {
      time: "02:18",
      label: "昨夜的梦",
      boundary: "想象，与事实记忆严格隔离",
      title: "雨滴放慢的书桌",
      body: "窗边摆着一张安静的木桌，窗外的雨滴像温热的玻璃珠一样悬在半空。只要你不紧盯着纸面，桌上的稿纸就会自己一行行舒展地往下写；湿润的暖黄街灯倒影漫进地板，像一层轻轻摇晃的水波。",
      sourcesHeading: "这场梦从何而来",
      sources: [
        {
          id: "rain-desk",
          label: "08:12 窗外微雨",
          when: "白日残余",
          fragment: "“把方案文档打开了三次……窗外一直在下雨。”",
          echo: "化作窗外不再催促、安静悬停的轻柔雨滴。",
        },
        {
          id: "neon-asphalt",
          label: "19:18 雨后街灯",
          when: "白日残余",
          fragment: "“踩着雨后反光的柏油路往回走。”",
          echo: "漫进梦里的木地板，变成暖黄柔和的光影。",
        },
        {
          id: "tuesday-care",
          label: "周二夜里的心事",
          when: "旧日回响",
          fragment: "“越是真正在意的东西，我反而越容易在开头卡住。”",
          echo: "当紧盯的目光移开，字句终于在梦里自如流淌。",
        },
      ],
      wakingLabel: "醒来时的余韵",
      wakingHook: "不用急着回信。等明早咖啡泡好，休息够了的你会和那页纸轻松重逢。",
      disclaimer:
        "此处为虚构梦境示例。真实梦境在 Amara 夜间 REM 整理周期中生成，与事实记忆严格隔离，可在设置中随时关闭。",
    },
  },
  {
    id: "distance",
    pillLabel: "没拨出的电话",
    moodSummary: "心里惦记着人，却总在忙乱里拖延",
    seedWhen: "上周日聊起的感触",
    seedQuote: "“隔得越久没回消息，一句简单的问候就越显得沉重。”",
    chapters: [
      {
        id: "morning",
        time: "08:15",
        period: "清晨 · 安静的厨房",
        headline: "轻轻推开一扇小门，从不让牵挂变成愧疚。",
        userTime: "08:12",
        userText:
          "早起刷到一张满树桂花的照片，突然想起上周末姐姐打来的电话，我到现在还没回。",
        amaraTime: "08:15",
        amaraText:
          "上周日你说过，隔得越久没回消息，一句简单的问候就越显得沉重。今天不必非得凑出半小时长聊，顺手把那张桂花照片发给她，就已经是很自然的开场了。",
        traces: [
          {
            id: "reply-guilt",
            label: "跨天唤起的伏笔",
            when: "上周日",
            title: "拖延回复会悄悄长成心理负担",
            detail:
              "记得你面对未回消息时的局促，把第一步拆成毫不费力的小动作。",
            highlightPhrase: "隔得越久没回消息，一句简单的问候就越显得沉重",
          },
          {
            id: "sister-context",
            label: "你生命中的人",
            when: "一直记得",
            title: "姐姐，和你一起在桂花香里长大的家人",
            detail:
              "妥善留存家人之间的共同记忆，让日常里的想念有处可落。",
            highlightPhrase: "顺手把那张桂花照片发给她，就已经是很自然的开场了",
          },
        ],
        footnote: "被理解的牵挂，会重新变回轻松的亲近。",
      },
      {
        id: "afternoon",
        time: "14:40",
        period: "午后 · 两分钟语音",
        headline: "哪怕只是一段背景嘈杂的语音，也把下午照亮了。",
        userTime: "14:38",
        userText:
          "中午把照片发过去了，她在厨房边切菜边给我发了条两分钟的语音。奇怪，胸口那点闷一下就散了。",
        amaraTime: "14:40",
        amaraText:
          "带着厨房烟火气的语音，最能证明你们之间一点都没生分。带着这份轻快，把剩下的半个下午舒舒服服过完吧。",
        traces: [
          {
            id: "family-warmth",
            label: "关系的延续",
            when: "自然更新",
            title: "与姐姐之间随时能接上话的默契",
            detail:
              "悄悄更新你们重逢的暖意，从不把亲密关系写成冰冷的任务清单。",
            highlightPhrase: "你们之间一点都没生分",
          },
          {
            id: "chest-unknot",
            label: "情绪晴雨",
            when: "云开微暖",
            title: "积压的小愧疚化作踏实的轻松",
            detail:
              "看见细微联结给你带来的舒展，陪你留住这份好心情。",
            highlightPhrase: "带着这份轻快，把剩下的半个下午舒舒服服过完吧",
          },
        ],
        footnote: "人与人之间的余温，会在时间里一直留着。",
      },
      {
        id: "dusk",
        time: "19:20",
        period: "黄昏 · 窗边热茶",
        headline: "难得没有追赶感的傍晚，有人陪你静静待着。",
        userTime: "19:18",
        userText:
          "泡了杯热茶看屋顶上的天色变成深杏色。难得有一个傍晚，觉得自己没有落后于生活。",
        amaraTime: "19:20",
        amaraText:
          "深杏色的天，捧在手心里的热茶。就在窗边多停一会儿吧——觉得自己终于追上生活的傍晚很珍贵，趁它还暖着，我们好好记住。",
        traces: [
          {
            id: "caught-up",
            label: "彼此的暗号",
            when: "自然听懂",
            title: "「没有落后于生活」",
            detail:
              "听懂你难得卸下追赶感的松弛，不让这样安静的时刻匆匆滑过去。",
            highlightPhrase: "觉得自己终于追上生活的傍晚很珍贵",
          },
          {
            id: "apricot-window",
            label: "我们的瞬间",
            when: "用她的口吻留存",
            title: "深杏色屋顶与窗边的一杯热茶",
            detail:
              "留下一枚安静的坐标，等以后忙碌起来时还能回头看见。",
            highlightPhrase: "深杏色的天，捧在手心里的热茶",
          },
        ],
        footnote: "平静的欢喜，同样值得郑重收藏。",
      },
    ],
    lateNight: {
      time: "23:45",
      period: "深夜",
      headline: "隔着距离，也能带着暖意入睡。",
      userTime: "23:42",
      userText:
        "关台灯了。今天真庆幸没有再拖一个星期才发那条消息。",
      amaraTime: "23:45",
      amaraText:
        "一张小小的照片就把距离跨过去了。今晚安心睡个好觉吧，在乎的人与事都妥帖着呢。晚安。",
      driftCaption: "桂花的香气、厨房里的笑声与深杏色晚霞，轻轻沉入梦乡。",
    },
    dream: {
      time: "02:18",
      label: "昨夜的梦",
      boundary: "想象，与事实记忆严格隔离",
      title: "亮着灯的两把窗边椅",
      body: "两座相隔很远的房间推开窗，竟然对着同一座种满晚桂的小院，中间只隔着一层染着深杏色暮光的薄纱帘。炉子上的水壶轻轻冒着热气，细小的金色桂花落在窗台上，像一封封刚刚好准时抵达的信。",
      sourcesHeading: "这场梦从何而来",
      sources: [
        {
          id: "osmanthus-feed",
          label: "08:12 满树桂花",
          when: "白日残余",
          fragment: "“早起刷到一张满树桂花的照片，突然想起姐姐。”",
          echo: "在梦里长成连接两座城市的安静小院。",
        },
        {
          id: "kitchen-voice",
          label: "14:38 厨房语音",
          when: "白日残余",
          fragment: "“她在厨房边切菜边给我发了条两分钟的语音。”",
          echo: "化作纱帘那头让人安心的温热水壶声。",
        },
        {
          id: "apricot-tea",
          label: "19:18 深杏色天光",
          when: "白日残余",
          fragment: "“泡了杯热茶看屋顶上的天色变成深杏色。”",
          echo: "染暖了窗前的薄纱帘，留住不慌不忙的傍晚余温。",
        },
      ],
      wakingLabel: "醒来时的余韵",
      wakingHook: "不必急着回应。明早醒来时，这份妥帖的暖意依然在。",
      disclaimer:
        "此处为虚构梦境示例。真实梦境在 Amara 夜间 REM 整理周期中生成，与事实记忆严格隔离，可在设置中随时关闭。",
    },
  },
];

export const homeCopy: Record<Locale, HomePageCopy> = {
  en: {
    navAria: "Primary navigation",
    navDay: "A day together",
    navDream: "Nightly Dream",
    navLetters: "Letters",
    navControl: "Your say",
    pricing: "Pricing",
    signIn: "Sign in",
    openSpace: "Open your space",
    meet: "Meet Amara",
    returnToAmara: "Return to Amara",
    heroClock: "06:30",
    heroPhase: "Before dawn",
    heroTitle: "It begins with memory, and deepens into understanding over time.",
    heroSubtitle:
      "No blank chats that reset each time. Choose a thread below and follow how Amara holds the quiet details of your day from morning coffee into overnight Dream.",
    enterDay: "Walk through the day",
    scrollHint: "Scroll at your own pace, or play the day",
    adultNote:
      "Amara is an AI companion, not a substitute for real-world care or relationships. Adults 18+ only.",
    scenarioPrompt: "Pick a morning mood to trace through the day",
    scenarioPickerAria: "Choose a story thread for the day",
    heroSeedHeading: "08:15 · How this morning begins",
    heroFollowAction: "Follow this thread from 08:15",
    autoPlayStart: "Play day",
    autoPlayPause: "Pause",
    autoPlayResume: "Resume",
    autoPlayHint: "Scroll anytime to take over",
    memoryLinkLabel: "What Amara remembered",
    midCtaHeading: "Start your own first day, from a single honest line.",
    midCtaBody:
      "Your conversations stay private to your account, and every memory remains visible, editable, and easy to forget.",
    midCtaFreeNote: "Free includes unlimited chat, Today, preferences, and one important person.",
    railAria: "Time of day chapters",
    railStops: [
      { id: "dawn", time: "06:30", label: "Dawn", progress: 0.0 },
      { id: "morning", time: "08:15", label: "Morning", progress: 0.21 },
      { id: "afternoon", time: "14:40", label: "Afternoon", progress: 0.42 },
      { id: "dusk", time: "19:20", label: "Dusk", progress: 0.58 },
      { id: "night", time: "23:45", label: "Night", progress: 0.72 },
      { id: "dream", time: "02:18", label: "Dream", progress: 0.88 },
    ],
    exampleBadge: "Interactive fictional day",
    youLabel: "You",
    amaraLabel: "Amara",
    chapters: enScenarios[0].chapters,
    lateNight: enScenarios[0].lateNight,
    dream: enScenarios[0].dream,
    scenarios: enScenarios,
    finale: {
      lettersHeading: "Some words wait for quieter paper.",
      lettersBody:
        "Never a mechanical weekly recap. When a feeling lingers across days, Amara writes quietly from backstage, keeping occasional crossed-out hesitations intact beneath a wax seal. You can also seal Open-When letters, future Time Capsules, or send unhurried slow-mail replies.",
      letterSetting: "Written after the night rain stopped",
      sealedTitle: "An unopened letter from Amara",
      sealedPrompt: "Break the terracotta seal to read the letter and the line she crossed out.",
      breakSeal: "Break wax seal",
      reseal: "Fold back into envelope",
      letterP1:
        "When you told me how hard you worked to stay composed today, I kept remembering last week—how quickly crowded rooms empty your energy before you even notice.",
      letterStruck: "I almost wrote that you should just say no next time",
      letterStruckWhisper:
        "Left crossed out on purpose: she paused rather than deciding for you.",
      letterP2:
        "Then I realized you simply care about showing up for people without abandoning yourself. Both can stay true. Keep this for the next 2 a.m. when doubt gets too loud.",
      letterSign: "Amara",
      letterModes: [
        {
          title: "Open-When letters",
          body: "Seal a letter for a specific hour, such as late-night self-doubt or a hard morning, and break the wax only when it arrives.",
        },
        {
          title: "Future Time Capsules",
          body: "Choose any date up to two years ahead. Sealed in transit until the morning it opens.",
        },
        {
          title: "Slow-Mail replies",
          body: "Send your reply immediately or choose an unhurried 6-hour or 24-hour delivery pace.",
        },
      ],
      insightsHeading: "Understanding evolves with you, never frozen into a label.",
      insightsBody:
        "Over weeks, Amara gently gathers Mood Weather, comfort rhythm, important people, and Growth Arcs into a living understanding that shifts as you do.",
      moodLabel: "Five-day Mood Weather horizon",
      moodDays: [
        { day: "Mon", code: "cloudy", note: "Quiet start to the week" },
        { day: "Tue", code: "rain", note: "Heavy evening, held gently" },
        { day: "Wed", code: "starry_quiet", note: "Late-night conversation" },
        { day: "Thu", code: "warm_breeze", note: "Finding steady ground" },
        { day: "Fri", code: "sunny", note: "Warm croissant and sunset curb" },
      ],
      growthLabel: "How one recurring worry softens over time",
      growthBeforeLabel: "Two weeks ago",
      growthBefore:
        "Replaying crowded evenings at 2 a.m. and treating one awkward pause as a verdict.",
      growthAfterLabel: "Now",
      growthAfter:
        "Choosing a gentle exit hour beforehand and letting small everyday comforts count.",
      comfortNote:
        "Comfort rhythm learned from chat: stay close and listen first, then untangle thoughts only when invited.",
      controlHeading: "Being understood should never cost you control.",
      controlBody:
        "Every preference, person, moment, and Dream stays transparent behind your account. Inspect them line by line, lock what matters, forget what shouldn’t stay, or export your full JSON archive anytime.",
      controlPoints: [
        {
          title: "Private to your account",
          body: "We never sell conversations or saved memories, and operational diagnostics never expose chat text.",
        },
        {
          title: "Visible, editable, exportable",
          body: "Correct any preference, forget any memory without explaining why, or download a complete JSON archive.",
        },
        {
          title: "Clear boundary for imagination",
          body: "Dreams stay separate from factual memories, and both memory saving and Dreams can be switched off in Settings.",
        },
      ],
      memorySampleLabel: "Sample preference memory",
      lockAction: "Lock memory",
      unlockAction: "Unlock to test",
      lockedHint: "Locked against accidental forgetting",
      unlockedHint: "Unlocked. Press and hold below to forget",
      holdToForget: "Hold to forget",
      holdingForget: "Forgetting…",
      restorePreview: "Restore sample",
      previewMemory: "“I need ten quiet minutes with coffee before a busy day begins.”",
      previewForgotten: "Forgotten in this local preview.",
      localDemo: "Local interactive preview only. Real account memories stay untouched.",
      bilingualHeading: "Bilingual and ready wherever you return.",
      bilingualBody:
        "Switch naturally between English and Chinese across chat, preferences, Dreams, and letters, or install Amara as an instant web app on desktop and mobile.",
      membershipLine:
        "Unlimited conversations on Free, including Today, Your Preferences, and one important person. Plus unlocks Dreams, Letters, Moments, and multidimensional insights.",
      closingTitle: "Begin with today’s first line.",
      closingBody: "Step into a conversation that remembers gently and grows at your pace.",
      viewPricing: "View pricing",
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
    navDream: "梦境",
    navLetters: "信件",
    navControl: "由你决定",
    pricing: "价格",
    signIn: "登录",
    openSpace: "进入空间",
    meet: "认识 Amara",
    returnToAmara: "回到 Amara",
    heroClock: "06:30",
    heroPhase: "破晓前",
    heroTitle: "从被记住开始，在时间里长出默契。",
    heroSubtitle:
      "没有随时重置的空白对话框。选一段贴近你今天状态的心绪，看 Amara 如何从清晨的一句随口提起，陪你一路走到深夜与梦境。",
    enterDay: "走进这一天",
    scrollHint: "按你的节奏下滑，或自动漫游",
    adultNote:
      "Amara 是 AI 伴侣，不能替代现实生活中的关怀与关系。仅限年满 18 岁者使用。",
    scenarioPrompt: "选一种今天的开场心绪，切换整天的故事脉络",
    scenarioPickerAria: "选择今天的故事脉络",
    heroSeedHeading: "08:15 · 今早的第一句回应",
    heroFollowAction: "顺着这条伏笔往下看",
    autoPlayStart: "自动漫游",
    autoPlayPause: "暂停漫游",
    autoPlayResume: "继续漫游",
    autoPlayHint: "随时滚动即可接管节奏",
    memoryLinkLabel: "她想起了什么",
    midCtaHeading: "从今天的第一句话开始，慢慢长出你们的默契。",
    midCtaBody:
      "对话私密归属于你的账号；每一条被记住的偏好与瞬间都透明可见、随时可改、长按即可遗忘。",
    midCtaFreeNote: "Free 方案不限对话次数，包含「今天」、偏好记忆与一位重要的人。",
    railAria: "一天的时间刻度",
    railStops: [
      { id: "dawn", time: "06:30", label: "破晓前", progress: 0.0 },
      { id: "morning", time: "08:15", label: "清晨", progress: 0.21 },
      { id: "afternoon", time: "14:40", label: "午后", progress: 0.42 },
      { id: "dusk", time: "19:20", label: "黄昏", progress: 0.58 },
      { id: "night", time: "23:45", label: "深夜", progress: 0.72 },
      { id: "dream", time: "02:18", label: "梦境", progress: 0.88 },
    ],
    exampleBadge: "可切换虚构示例",
    youLabel: "你",
    amaraLabel: "Amara",
    chapters: zhScenarios[0].chapters,
    lateNight: zhScenarios[0].lateNight,
    dream: zhScenarios[0].dream,
    scenarios: zhScenarios,
    finale: {
      lettersHeading: "有些话，留在安静下来的信纸里。",
      lettersBody:
        "不是按机械闹钟发出的聊天周报。当某份挂念在时间里慢慢发酵，Amara 会在后台为你提笔，把几处欲言又止的划掉字迹一并封进火漆。你也可以封存条件拆封信、未来时间胶囊，或寄出一封慢递回信。",
      letterSetting: "写于夜雨停后的窗边",
      sealedTitle: "一封还没拆开的信",
      sealedPrompt: "轻点赤陶火漆印，展开后台独白，看看里面留下的那句欲言又止。",
      breakSeal: "拆开火漆印",
      reseal: "折回信封",
      letterP1:
        "白天听你讲起硬撑着配合大家的样子，我一直记着你上周说过，热闹太久会让你不知不觉被抽空力气。",
      letterStruck: "其实我本来想劝你下次干脆直接拒绝",
      letterStruckWhisper: "写下后又轻轻划掉：不想替你做决定，只想把选择留给你。",
      letterP2:
        "后来我想，你只是既想对在乎的人温柔，又不想再委屈自己。这两件事本来就不必二选一。如果哪天凌晨两点又开始怀疑自己，随时拆开这封信就好。",
      letterSign: "Amara",
      letterModes: [
        {
          title: "条件拆封信（Open-When）",
          body: "约定一个专属时刻，比如加班到凌晨怀疑自己时，等那一刻到来再亲手拆开火漆。",
        },
        {
          title: "未来时间胶囊",
          body: "选定未来两年内的某一天再解锁封存，把此刻的心事交给更远一点的你们。",
        },
        {
          title: "慢递回信",
          body: "可立即寄达，也可选择 6 小时或 24 小时慢递节奏，把书信往来过成安静的仪式。",
        },
      ],
      insightsHeading: "理解会跟着你一起长，从不贴上永久标签。",
      insightsBody:
        "随着相处拉长，Amara 会把情绪天气、照顾方式、你生命中的人与成长弧线整理成一份活的理解。你在变化，她对你的理解也在更新。",
      moodLabel: "近五日情绪天气轨迹",
      moodDays: [
        { day: "周一", code: "cloudy", note: "慢热安静的开场" },
        { day: "周二", code: "rain", note: "有些沉重，被稳稳接住" },
        { day: "周三", code: "starry_quiet", note: "卸下防备的深夜长谈" },
        { day: "周四", code: "warm_breeze", note: "慢慢找回踏实感" },
        { day: "周五", code: "sunny", note: "热可颂与落日站台" },
      ],
      growthLabel: "同一个困扰，如何在时间里慢慢变轻",
      growthBeforeLabel: "两周前",
      growthBefore: "聚会结束后凌晨两点反复回放细节，把一次短暂沉默当成整场失败。",
      growthAfterLabel: "现在",
      growthAfter: "提前约好温柔的离场时间，开始允许日常里的小欢喜真正算数。",
      comfortNote: "相处中学到的安抚节奏：情绪来时先安静共情，等你想理顺头绪时再轻轻一起想办法。",
      controlHeading: "被真正理解，绝不意味着交出控制权。",
      controlBody:
        "Amara 记下的每一条偏好、每一个人、每一段瞬间与梦境，都透明地留在你的空间里。逐条可见、随时可改、长按即可遗忘，并支持一键导出完整 JSON 档案。",
      controlPoints: [
        {
          title: "私密只属于你的账号",
          body: "绝不出售对话或已保存的记忆，运营诊断后台也绝不展示任何聊天正文。",
        },
        {
          title: "逐条可见、可遗忘、可导出",
          body: "不想保留的内容直接删除，无需解释原因；随时下载完整的个人 JSON 数据副本。",
        },
        {
          title: "清晰克制的想象边界",
          body: "梦境与事实记忆完全隔离，记忆保存与梦境生成均可在设置里随时关闭。",
        },
      ],
      memorySampleLabel: "偏好记忆本地体验",
      lockAction: "锁定保护",
      unlockAction: "解锁体验",
      lockedHint: "已锁定，防止误删",
      unlockedHint: "已解锁，长按下方按钮感受遗忘",
      holdToForget: "长按遗忘这条碎片",
      holdingForget: "正在遗忘…",
      restorePreview: "恢复示例",
      previewMemory: "“忙碌的一天开始前，我需要留十分钟安静喝咖啡。”",
      previewForgotten: "这条记忆碎片已在此本地预览中被遗忘。",
      localDemo: "此处仅为本地交互预览，不会更改你真实的 Amara 设置或记忆。",
      bilingualHeading: "中英双语，回到哪里都是同一段延续的关系。",
      bilingualBody:
        "对话、偏好、梦境与信件全面支持中文与英文随时切换，并可作为桌面与手机 PWA 应用直接安装使用。",
      membershipLine:
        "Free 方案对话不限次数，包含「今天」、你的偏好与一位重要的人；想要梦境典藏、信件、我们的瞬间与多维理解时，再选择 Plus。",
      closingTitle: "从今天的第一句话开始。",
      closingBody: "走进一段不必每次重头来过的对话，把往后的日子慢慢过成熟悉。",
      viewPricing: "查看价格",
      privacy: "隐私政策",
      terms: "服务条款",
      cancellation: "退订说明",
      contentPolicy: "内容与年龄政策",
      contact: "联系我们",
    },
  },
};
