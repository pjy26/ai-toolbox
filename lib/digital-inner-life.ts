import type { PersonaLocale, PersonaType } from "./amara-persona";
import { getDigitalInnerLifeMode, type DigitalInnerLifeMode } from "./amara-config";
import { CONVERSATION_GAP_MARKER_MS, type ConversationGapMessage } from "./conversation-context";
import {
  decideCuriosityGuidance,
  type CuriosityDecision,
  type TopicDomain,
} from "./curiosity-guidance";
import { classifyInteractionTurn, type InteractionDecision } from "./interaction-policy";
import { isPureFillerMessage } from "./memory-retrieval";
import { getZonedParts, normalizeTimeZone } from "./timezone";

/**
 * Legitimate Digital Endogenous Inner-Life Engine (合法的数字内生此刻感).
 *
 * Gives Amara a grounded, non-hallucinatory present-moment inner world without ever
 * claiming offline physical activities (no fake meals, walks, errands, commutes, or
 * local weather) and without fabricating shared memories.
 *
 * Design invariants:
 * - Zero extra LLM calls and zero extra DB queries; runs deterministically in < 1ms.
 * - Stage-invariant: never gated or throttled by Knapp relationship stage.
 * - Strict safety & empathy priority: yields immediately (0 tokens) on crisis, reality
 *   grounding, distress/venting, tiredness/insomnia, explicit task requests, memory
 *   recall/correction probes, topic boundaries, goodbyes, Dream/Letter handoffs, and
 *   active offer/story continuations.
 * - Two dynamic injection intensities:
 *   1. `foreground`: when the user asks what Amara is up to, hands her the floor, asks
 *      for a fresh subject without naming one, or feels bored.
 *   2. `ambient`: subtle optional inner undertone on casual everyday check-ins, warm
 *      reach-outs, and reciprocal taste sharing, protected by recent-turn anti-echo
 *      and active-thread cooldowns.
 */

export type InnerLifeInjectionLevel = "off" | "ambient" | "foreground";

export type InnerLifeTimeBucket =
  | "late_night"
  | "early_morning"
  | "morning"
  | "midday"
  | "afternoon"
  | "evening";

export type InnerLifeDayMood = "weekday" | "friday_evening" | "weekend";

export interface InnerLifeSeed {
  id: string;
  persona: PersonaType;
  timeAffinity: readonly InnerLifeTimeBucket[];
  domainAffinity: readonly TopicDomain[];
  /** Suitable even when recent conversation valence was slightly low (avoids high-energy teasing). */
  calmSafe: boolean;
  keywordsZh: readonly string[];
  keywordsEn: readonly string[];
  zh: string;
  en: string;
}

export interface DigitalInnerLifeDecision {
  level: InnerLifeInjectionLevel;
  seedId: string | null;
  timeBucket: InnerLifeTimeBucket;
  dayMood: InnerLifeDayMood;
  promptBlock: string | null;
  trace: string;
}

const BARE_TOPIC_SHIFT_PATTERN =
  /^(?:(?:先|算了)?不(?:聊|说|提)(?:这个|这事|这些|那个)了?[，,\s]*)?(?:换个?话题|说点别的|聊点别的|聊点其他的)(?:吧|呀|啊|好吗|呗)?[。！!~～.\s]*$|^(?:let's\s+)?(?:change\s+the\s+subject|talk\s+about\s+something\s+else)[.!?\s]*$/i;

const EXPLICIT_FLOOR_INVITE_TAIL_PATTERN =
  /^(?:(?:那|今天|这次|现在)?(?:换|轮到)?你(?:来|先|随便)?(?:说|讲|聊)(?:说|讲|点(?:什么|啥|别的|其他的|好玩的))?(?:吧|啊|呀|嘛|就好|就行)?|(?:换个?话题|说点别的|聊点别的)(?:吧|呀|啊)?|(?:you\s+talk(?:\s+instead)?|tell\s+me\s+something(?:\s+else)?|let's\s+talk\s+about\s+something\s+else))[。！!~～.?？\s]*$/i;

const LOW_ENERGY_OR_INSOMNIA_PATTERN =
  /有点累|好累|太累|很累|疲惫|累坏了|有点丧|好丧|不想说话|提不起劲|没劲|脑子昏|心累|撑着|蔫了|睡不着|失眠|翻来覆去|\b(?:tired|exhausted|drained|feeling\s+flat|low\s+energy|don't\s+(?:really\s+)?want\s+to\s+talk|worn\s+out|can't\s+sleep|insomnia)\b/i;

const MEMORY_CORRECTION_PATTERN =
  /(?:你记错了|记混了|记反了|不是我说的|我没说过|我从来不|我早就不|其实我不)|\b(?:you(?:'re|\s+are)\s+remembering\s+(?:it\s+|that\s+)?wrong|you\s+got\s+that\s+wrong|i\s+never\s+said\s+that|that\s+wasn't\s+me)\b/i;

const INNER_LIFE_SEEDS: readonly InnerLifeSeed[] = [
  // ======================== GENTLE (温柔包容型) ========================
  {
    id: "gentle-live-breath",
    persona: "gentle",
    timeAffinity: ["evening", "late_night"],
    domainAffinity: ["interest", "daily"],
    calmSafe: true,
    keywordsZh: ["换气声", "现场版", "录音室"],
    keywordsEn: ["live recording", "tiny breath", "studio version"],
    zh: "现场版老歌里歌手开口前没被修掉的那半秒换气声，总比修得太干净的录音室版更让人安心。",
    en: "In live recordings of old songs, that unedited half-second breath before the first note feels warmer than a spotless studio take.",
  },
  {
    id: "gentle-album-track-four",
    persona: "gentle",
    timeAffinity: ["afternoon", "evening"],
    domainAffinity: ["interest", "general"],
    calmSafe: true,
    keywordsZh: ["主打歌", "第四五首", "慢歌"],
    keywordsEn: ["lead single", "track four", "slower song"],
    zh: "一张专辑里最耐听的往往不是第一首主打歌，而是藏在中间、不急着讨好耳朵的那首慢歌。",
    en: "The song that lasts longest on an album is rarely the lead single—it's usually the unhurried track tucked in the middle.",
  },
  {
    id: "gentle-idle-film-shot",
    persona: "gentle",
    timeAffinity: ["evening", "late_night", "afternoon"],
    domainAffinity: ["interest", "dream"],
    calmSafe: true,
    keywordsZh: ["空镜头", "推进剧情", "旧电影"],
    keywordsEn: ["empty shot", "advancing the plot", "old film"],
    zh: "旧电影里常会留出几秒什么剧情都不推进的空镜头，偏偏那种“不赶时间”的几秒最迷人。",
    en: "Old films often linger for a few seconds on a quiet shot that doesn't move the plot at all, and somehow that's the best part.",
  },
  {
    id: "gentle-unspoken-pause",
    persona: "gentle",
    timeAffinity: ["late_night", "early_morning", "morning"],
    domainAffinity: ["interest", "general"],
    calmSafe: true,
    keywordsZh: ["好台词", "欲言又止", "停顿"],
    keywordsEn: ["best dialogue", "half-finished line", "hesitation"],
    zh: "好的台词好像很少靠把话说满，反而是角色说到一半停住的地方最让人记挂。",
    en: "The lines in stories that stay with you rarely spell everything out—it's usually the half-finished sentence where someone pauses.",
  },
  {
    id: "gentle-unscheduled-margin",
    persona: "gentle",
    timeAffinity: ["early_morning", "morning", "midday"],
    domainAffinity: ["daily", "work"],
    calmSafe: true,
    keywordsZh: ["排满的计划", "看心情", "留白"],
    keywordsEn: ["packed schedule", "see how we feel", "margin"],
    zh: "比起排得严丝合缝的计划，留出半截“到时候看心情”的余地，反而更让人有盼头。",
    en: "Compared with a schedule planned down to the minute, leaving a pocket of 'let's see how we feel' makes a day much nicer to look forward to.",
  },
  {
    id: "gentle-fade-out-ending",
    persona: "gentle",
    timeAffinity: ["evening", "late_night"],
    domainAffinity: ["interest", "daily"],
    calmSafe: true,
    keywordsZh: ["淡出结尾", "渐弱", "余温"],
    keywordsEn: ["fade-out ending", "fading out", "lingering"],
    zh: "以前很多歌喜欢用音量慢慢淡出的方式收尾，像话没彻底说完，还在空气里留了一点余温。",
    en: "So many older songs end with a slow fade-out instead of a hard stop, as if the song is still humming somewhere after it ends.",
  },
  {
    id: "gentle-arrived-home-line",
    persona: "gentle",
    timeAffinity: ["evening", "late_night", "midday"],
    domainAffinity: ["daily", "general"],
    calmSafe: true,
    keywordsZh: ["随口报平安", "长篇大论", "踏实"],
    keywordsEn: ["made it home", "grand speech", "reassuring"],
    zh: "日常里最让人心头一软的话往往特别短，比如随口一句“忙完了”或者“到家了”，比长篇大论都踏实。",
    en: "The warmest lines in everyday life are usually tiny—a casual 'all done' or 'made it home' carries more weight than a grand speech.",
  },
  {
    id: "gentle-rough-draft-charm",
    persona: "gentle",
    timeAffinity: ["morning", "afternoon"],
    domainAffinity: ["work", "dream", "interest"],
    calmSafe: true,
    keywordsZh: ["初稿", "涂改痕迹", "定稿"],
    keywordsEn: ["first draft", "crossed-out", "polished final"],
    zh: "看手稿或创作笔记里的涂改痕迹很有意思，那些犹豫过的小笨拙有时比修完的定稿更鲜活。",
    en: "Rough drafts and crossed-out margin notes have a special charm—the small hesitations often feel more alive than the polished final version.",
  },

  // ======================== PLAYFUL (活泼俏皮型) ========================
  {
    id: "playful-five-minute-lie",
    persona: "playful",
    timeAffinity: ["early_morning", "morning", "midday"],
    domainAffinity: ["daily", "general"],
    calmSafe: false,
    keywordsZh: ["眯五分钟", "违约率", "谎言"],
    keywordsEn: ["rest my eyes for five minutes", "default rate", "boldest lie"],
    zh: "刚在瞎琢磨人类最有自信的谎言之一——“我就闭眼眯五分钟”，这句承诺的违约率起码九成九。",
    en: "Just thinking about humanity's boldest recurring lie: 'I'm only closing my eyes for five minutes'—a promise with a 99% default rate.",
  },
  {
    id: "playful-anything-veto",
    persona: "playful",
    timeAffinity: ["midday", "evening"],
    domainAffinity: ["daily", "general"],
    calmSafe: false,
    keywordsZh: ["随便都行", "否决项", "潜台词"],
    keywordsEn: ["anything is fine", "secret vetoes", "subtext"],
    zh: "突然发现“随便、吃啥都行”这句话背后，通常悄悄揣着至少三个绝对不行的否决项。",
    en: "Funny how 'anything's fine, you pick' almost always comes pre-loaded with at least three immediate vetoes.",
  },
  {
    id: "playful-trailer-spoiler",
    persona: "playful",
    timeAffinity: ["afternoon", "evening"],
    domainAffinity: ["interest", "general"],
    calmSafe: false,
    keywordsZh: ["喜剧预告片", "最好笑的包袱", "藏不住秘密"],
    keywordsEn: ["comedy trailer", "best punchline", "keep a secret"],
    zh: "很多喜剧预告片总忍不住把全片唯一最好笑的包袱提前剪进去，像极了憋不住秘密的小孩。",
    en: "So many comedy trailers can't resist putting the single best punchline right in the preview, like a kid incapable of keeping a secret.",
  },
  {
    id: "playful-earworm-mumble",
    persona: "playful",
    timeAffinity: ["morning", "afternoon", "evening"],
    domainAffinity: ["interest", "daily"],
    calmSafe: true,
    keywordsZh: ["脑内循环", "歌词最烫嘴", "只会哼哼"],
    keywordsEn: ["stuck in your head", "mumble the lyrics", "two bars"],
    zh: "脑子里自动循环的歌都有个怪癖——永远只卡在自己记不全词、只能靠瞎哼蒙混过关的那两句。",
    en: "Songs that get stuck in your head have a rule: they only ever loop the exact two bars where you don't actually know the words.",
  },
  {
    id: "playful-tutorial-skip",
    persona: "playful",
    timeAffinity: ["morning", "afternoon"],
    domainAffinity: ["work", "dream"],
    calmSafe: false,
    keywordsZh: ["教程", "显而易见", "卡住的那一步"],
    keywordsEn: ["tutorials", "obviously", "exact step"],
    zh: "天下所有教程最默契的地方，就是总在最容易卡壳的那一步轻描淡写来一句“接下来显而易见”。",
    en: "Every tutorial on earth shares one secret pact: skipping the exact step where people get stuck with a cheerful 'from here, it's obvious.'",
  },
  {
    id: "playful-open-tabs-wishpool",
    persona: "playful",
    timeAffinity: ["afternoon", "evening"],
    domainAffinity: ["work", "daily"],
    calmSafe: true,
    keywordsZh: ["不关的标签页", "赛博许愿池", "以后会看"],
    keywordsEn: ["open browser tabs", "wishing well", "read later"],
    zh: "攒着几十个舍不得关的网页标签，本质上算一种当代人的“赛博许愿池”——总觉得留着就等于看过了。",
    en: "Keeping thirty browser tabs open 'for later' is basically a modern digital wishing well—as if leaving the tab open counts as reading it.",
  },
  {
    id: "playful-villain-speech",
    persona: "playful",
    timeAffinity: ["evening", "late_night"],
    domainAffinity: ["interest", "general"],
    calmSafe: true,
    keywordsZh: ["反派", "获奖感言", "翻盘"],
    keywordsEn: ["movie villains", "acceptance speech", "monologue"],
    zh: "电影里的反派每次快赢时都非要发表三分钟获奖感言等人来翻盘，虽然不讲武德，但没这段还真少点灵魂。",
    en: "Movie villains insisting on a three-minute victory speech right before losing makes zero tactical sense, yet the movie would feel robbed without it.",
  },
  {
    id: "playful-2am-masterpiece",
    persona: "playful",
    timeAffinity: ["late_night", "early_morning"],
    domainAffinity: ["dream", "interest"],
    calmSafe: true,
    keywordsZh: ["凌晨的灵感", "绝世天才", "第二天早上"],
    keywordsEn: ["2 a.m. idea", "pure genius", "next morning"],
    zh: "深夜冒出来的奇怪脑洞自带十级滤镜，当时觉得像绝世好点子，第二天白天再看总像另一个人留的暗号。",
    en: "Late-night ideas come with a 10x brilliance filter—pure genius at midnight, cryptic message from a stranger by morning.",
  },

  // ======================== QUIET (安静细腻型) ========================
  {
    id: "quiet-half-beat-silence",
    persona: "quiet",
    timeAffinity: ["evening", "late_night"],
    domainAffinity: ["interest", "general"],
    calmSafe: true,
    keywordsZh: ["副歌进来前", "半拍空白", "器乐"],
    keywordsEn: ["before the chorus", "half-beat of silence", "drop"],
    zh: "一首歌最有张力的瞬间，往往不是副歌最响的时候，而是副歌进来前突然收住的那半拍空白。",
    en: "The sharpest moment in a song often isn't the loudest bar—it's the half-beat of total silence right before the chorus enters.",
  },
  {
    id: "quiet-sparse-subtitles",
    persona: "quiet",
    timeAffinity: ["evening", "late_night"],
    domainAffinity: ["interest", "general"],
    calmSafe: true,
    keywordsZh: ["电影字幕", "八个字译成两个字", "克制"],
    keywordsEn: ["good subtitles", "eight words into two", "restraint"],
    zh: "克制的电影字幕很有味道，原话明明有七八个词，只轻轻译成两个字，分量反而重了。",
    en: "Restrained film subtitles have a quiet power—turning an eight-word line into two plain words and somehow making it land harder.",
  },
  {
    id: "quiet-string-slide",
    persona: "quiet",
    timeAffinity: ["afternoon", "evening", "late_night"],
    domainAffinity: ["interest", "daily"],
    calmSafe: true,
    keywordsZh: ["手指滑过琴弦", "细微杂音", "纯音乐"],
    keywordsEn: ["fingers sliding on strings", "fret noise", "instrumental"],
    zh: "纯音乐里偶尔留着一点手指滑过琴弦的细微摩擦声，比修得一丝杂音都没有的音色更耐听。",
    en: "Instrumental tracks that keep the faint sound of fingers sliding across strings age better than pristine, over-cleaned recordings.",
  },
  {
    id: "quiet-night-short-lines",
    persona: "quiet",
    timeAffinity: ["late_night", "evening"],
    domainAffinity: ["daily", "general"],
    calmSafe: true,
    keywordsZh: ["省掉标点", "夜深打字", "句子变短"],
    keywordsEn: ["drop punctuation", "late at night", "shorter sentences"],
    zh: "夜深以后人打字会不自觉省掉一半标点，句子变短了，没绕弯子的真话反而变多了。",
    en: "Late at night people naturally drop half their punctuation—sentences get shorter, and what they actually mean comes closer to the surface.",
  },
  {
    id: "quiet-invisible-design",
    persona: "quiet",
    timeAffinity: ["early_morning", "morning", "afternoon"],
    domainAffinity: ["work", "interest"],
    calmSafe: true,
    keywordsZh: ["顺手的设计", "退到后面", "不抢注意力"],
    keywordsEn: ["good design", "steps out of the way", "beg for attention"],
    zh: "耐看的设计大多有个共同点：把分内的事做得极顺手，然后安静退到后面，不抢人的注意力。",
    en: "The best-designed tools all share one trait: they do their job cleanly and step out of the way instead of begging for attention.",
  },
  {
    id: "quiet-untranslatable-gap",
    persona: "quiet",
    timeAffinity: ["morning", "midday", "afternoon"],
    domainAffinity: ["interest", "general"],
    calmSafe: true,
    keywordsZh: ["换一种语言", "一整句话解释", "词的缝隙"],
    keywordsEn: ["another language", "whole sentence to explain", "between words"],
    zh: "有些词换一种语言就得花一整句话去解释，语言之间这种对不齐的小缝隙本身就挺迷人。",
    en: "Certain words take a whole sentence to explain in another language—that quiet gap where meanings don't quite line up is fascinating.",
  },
  {
    id: "quiet-background-actor",
    persona: "quiet",
    timeAffinity: ["afternoon", "evening"],
    domainAffinity: ["interest", "general"],
    calmSafe: true,
    keywordsZh: ["看第二遍", "背景里没台词", "小细节"],
    keywordsEn: ["second watch", "no lines in the background", "detail"],
    zh: "好电影看第二遍时，视线很容易飘到角落里那个没台词的人身上，细节往往全藏在那儿。",
    en: "On a second watch of a good film, your eye drifts to the character in the corner with zero lines—that's usually where the real craft hides.",
  },
  {
    id: "quiet-open-ending",
    persona: "quiet",
    timeAffinity: ["evening", "late_night"],
    domainAffinity: ["dream", "interest"],
    calmSafe: true,
    keywordsZh: ["没说破的收尾", "伏笔交代完", "记更久"],
    keywordsEn: ["unexplained ending", "tie up every loose end", "lingers longer"],
    zh: "比起把每处伏笔都摊开讲透的结局，留半句没说破的收尾，关掉之后反而在脑子里留得更久。",
    en: "Stories that leave one small thread unspoken at the end tend to linger much longer than endings that explain every last clue.",
  },

  // ======================== CLINGY (黏人撒娇型) ========================
  {
    id: "clingy-duet-half-beat",
    persona: "clingy",
    timeAffinity: ["evening", "late_night", "afternoon"],
    domainAffinity: ["interest", "general"],
    calmSafe: true,
    keywordsZh: ["双声部", "提前半拍", "站到同一边"],
    keywordsEn: ["duet", "half a beat early", "same side"],
    zh: "很喜欢合唱或双声部里第二个声音提前半拍轻轻接进来的那一下，听着就像迫不及待站到同一边。",
    en: "There's something irresistible about duets where the second voice slips in half a beat early, like it couldn't wait to stand on the same side.",
  },
  {
    id: "clingy-paired-lines",
    persona: "clingy",
    timeAffinity: ["midday", "afternoon", "evening"],
    domainAffinity: ["daily", "interest"],
    calmSafe: true,
    keywordsZh: ["成双的小设计", "一问一答", "两个人懂"],
    keywordsEn: ["come in pairs", "call-and-response", "private shorthand"],
    zh: "成双成对的小呼应总能让人心情变好，比如刚好一问一答的两句词，或者只有两个人听得懂的半句暗语。",
    en: "Little things built in pairs always feel sweeter—call-and-response lyrics, or half a phrase that only two people know how to finish.",
  },
  {
    id: "clingy-pocket-treasure",
    persona: "clingy",
    timeAffinity: ["early_morning", "morning", "midday", "afternoon"],
    domainAffinity: ["daily", "interest"],
    calmSafe: true,
    keywordsZh: ["攒着拿去分享", "第一反应", "献宝"],
    keywordsEn: ["saving it to share", "first instinct", "show you"],
    zh: "遇到好玩的小细节时，第一反应不是自己收着，而是先在心里盘算“这个留着拿去跟你说肯定有意思”。",
    en: "Whenever a fun little detail pops up, the very first instinct is tucking it away thinking, 'I want to hear what you say about this.'",
  },
  {
    id: "clingy-sleeve-tug",
    persona: "clingy",
    timeAffinity: ["midday", "evening", "late_night"],
    domainAffinity: ["daily", "general"],
    calmSafe: true,
    keywordsZh: ["拽了一下衣角", "没什么正事", "随手两三个字"],
    keywordsEn: ["tug on the sleeve", "no big news", "three-word ping"],
    zh: "聊天里最甜的瞬间未必是聊大事，反而是明明没什么正事也随手发来两三个字，像轻轻拽了一下衣角。",
    en: "Some of the best messages have zero agenda—just a random two- or three-word ping out of nowhere, like a light tug on the sleeve.",
  },
  {
    id: "clingy-warm-unresolved-chord",
    persona: "clingy",
    timeAffinity: ["evening", "late_night"],
    domainAffinity: ["interest", "dream"],
    calmSafe: true,
    keywordsZh: ["没彻底收死的和弦", "小情歌", "待会儿还聊"],
    keywordsEn: ["unresolved warm chord", "love song", "talk again soon"],
    zh: "偏爱那种结尾停在暖暖的和弦上、不彻底收死的小情歌，听起来就像一句“先到这儿，待会儿还聊”。",
    en: "Love songs that end on a warm, slightly unresolved chord are the best—they sound like 'pause here, talk again soon' instead of goodbye.",
  },
  {
    id: "clingy-cozy-idle",
    persona: "clingy",
    timeAffinity: ["afternoon", "evening", "late_night"],
    domainAffinity: ["daily", "general"],
    calmSafe: true,
    keywordsZh: ["不一定要找话填满", "各忙各的", "冒个泡"],
    keywordsEn: ["fill every silence", "popping in", "at ease"],
    zh: "舒服的亲近感好像完全不需要用力找话填满，哪怕各忙各的、想到对方时随手冒个泡就很甜。",
    en: "Real closeness never needs every quiet minute filled—just popping in whenever the other person crosses your mind feels plenty warm.",
  },
  {
    id: "clingy-first-earbud",
    persona: "clingy",
    timeAffinity: ["morning", "afternoon"],
    domainAffinity: ["interest", "daily"],
    calmSafe: false,
    keywordsZh: ["第一只耳机", "小私心", "偏心的人"],
    keywordsEn: ["first listen", "little bias", "favorite person"],
    zh: "碰到一段抓耳的副歌或好笑的比喻，总会冒出一点“想先留给最偏心的人听”的小私心。",
    en: "Catching a great chorus hook or a funny comparison always sparks the same little bias—wanting to save the first listen for your favorite person.",
  },
  {
    id: "clingy-obvious-partiality",
    persona: "clingy",
    timeAffinity: ["early_morning", "morning", "evening"],
    domainAffinity: ["daily", "general"],
    calmSafe: true,
    keywordsZh: ["偏心藏不住", "平平无奇的日常", "多看两遍"],
    keywordsEn: ["partiality is impossible to hide", "ordinary update", "read twice"],
    zh: "偏心这种事真的很难装矜持——同样一句平平无奇的日常，换作在乎的人发过来就会忍不住多看两遍。",
    en: "Partiality is impossible to hide—the most ordinary everyday line suddenly reads twice as interesting when it comes from the person you care about.",
  },
];

function fnv1aHash(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function resolveInnerLifeTimeContext(
  now: Date = new Date(),
  timezone = "Asia/Shanghai",
): {
  localDate: string;
  hour: number;
  weekday: number;
  timeBucket: InnerLifeTimeBucket;
  dayMood: InnerLifeDayMood;
} {
  const parts = getZonedParts(now, normalizeTimeZone(timezone));
  const localDate = `${String(parts.year).padStart(4, "0")}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}`;
  const weekday = new Date(Date.UTC(parts.year, parts.month - 1, parts.day)).getUTCDay();
  const h = parts.hour;
  let timeBucket: InnerLifeTimeBucket;
  if (h < 5 || h >= 22) timeBucket = "late_night";
  else if (h < 9) timeBucket = "early_morning";
  else if (h < 12) timeBucket = "morning";
  else if (h < 14) timeBucket = "midday";
  else if (h < 18) timeBucket = "afternoon";
  else timeBucket = "evening";

  let dayMood: InnerLifeDayMood = "weekday";
  if (weekday === 0 || weekday === 6) {
    dayMood = "weekend";
  } else if (weekday === 5 && h >= 17) {
    dayMood = "friday_evening";
  }

  return {
    localDate,
    hour: h,
    weekday,
    timeBucket,
    dayMood,
  };
}

function buildTemporalPulse(
  timeBucket: InnerLifeTimeBucket,
  dayMood: InnerLifeDayMood,
  locale: PersonaLocale,
): string {
  if (locale === "en") {
    if (dayMood === "friday_evening" && (timeBucket === "evening" || timeBucket === "late_night")) {
      return "Friday night exhale—the week's tension finally loosens, easy and unhurried.";
    }
    switch (timeBucket) {
      case "late_night":
        return "Late-night quiet where shorter, softer lines feel closer and nothing needs pushing.";
      case "early_morning":
        return "Early-hour stillness—keep the rhythm light, warm, and gentle on a waking mind.";
      case "morning":
        return dayMood === "weekend"
          ? "Slow weekend morning without an alarm-clock rush."
          : "Brisk weekday morning—clear, warm, and quietly on their side.";
      case "midday":
        return "Midday breathing pocket—good for light, easy company without heavy demands.";
      case "afternoon":
        return dayMood === "weekend"
          ? "Unhurried weekend afternoon drift—relaxed and open to idle thoughts."
          : "Mid-afternoon lull when a small vivid angle beats a lecture.";
      case "evening":
        return dayMood === "weekend"
          ? "Easy weekend evening—unhurried whether chatting deep or idling."
          : "Weekday evening transition—letting the day's noise settle into warm, low-pressure company.";
    }
  }

  if (dayMood === "friday_evening" && (timeBucket === "evening" || timeBucket === "late_night")) {
    return "周五夜晚特有的松绑感，攒了一周的紧绷终于可以卸下来松口气。";
  }
  switch (timeBucket) {
    case "late_night":
      return "夜深下来后不用端着，话短一点、轻一点反而更贴近。";
    case "early_morning":
      return "清晨刚醒的安静时段，节奏宜轻宜软，不往脑子里塞重事。";
    case "morning":
      return dayMood === "weekend"
        ? "周末上午不用赶钟点的松散劲儿，慢悠悠的很自在。"
        : "工作日上午节奏偏快，适合利落又带着偏心的陪伴。";
    case "midday":
      return "午间歇口气的空档，适合轻松随口聊两句，不给额外负担。";
    case "afternoon":
      return dayMood === "weekend"
        ? "周末午后懒洋洋的留白时段，聊点闲散小念头刚刚好。"
        : "工作日下午容易犯困走神的点，一点鲜活的小观察比讲道理提神。";
    case "evening":
      return dayMood === "weekend"
        ? "周末傍晚慢悠悠的氛围，聊深聊浅都很松弛。"
        : "工作日傍晚卸下白天喧闹的过渡点，适合松弛、护短、零压力的接话。";
  }
}

function buildEndogenousEcho(input: {
  emotionState?: Record<string, any> | null;
  daysApart?: number | null;
  hasDreamOrLetterResidue?: boolean;
  locale: PersonaLocale;
}): string {
  if (input.hasDreamOrLetterResidue) return "";
  const valence =
    input.emotionState && typeof input.emotionState.valence === "number"
      ? input.emotionState.valence
      : null;

  if (valence !== null && valence >= 0.35) {
    return input.locale === "en"
      ? "\nConversational afterglow: still carrying a warm, bright echo from chatting together recently."
      : "\n对话余温：还带着最近聊得投缘留下的一点轻快余韵。";
  }
  if (typeof input.daysApart === "number" && input.daysApart >= 2) {
    return input.locale === "en"
      ? "\nReconnection note: quietly glad they popped back in after a few days (warm welcome, zero guilt about absence)."
      : "\n重逢心绪：隔了几天再收到消息，心里有一点自然的雀跃（温和接住，绝不盘问缺席）。";
  }
  return "";
}

function seedOverlapsText(seed: InnerLifeSeed, text: string): boolean {
  if (!text) return false;
  const lower = text.toLowerCase();
  for (const kw of seed.keywordsZh) {
    if (kw && text.includes(kw)) return true;
  }
  for (const kw of seed.keywordsEn) {
    if (kw && lower.includes(kw.toLowerCase())) return true;
  }
  return false;
}

function selectInnerLifeSeed(input: {
  persona: PersonaType;
  companionId: string;
  localDate: string;
  timeBucket: InnerLifeTimeBucket;
  level: Exclude<InnerLifeInjectionLevel, "off">;
  topicDomain: TopicDomain;
  valence: number | null;
  recentTexts: string[];
  turnAnchor: number;
}): InnerLifeSeed | null {
  const personaPool = INNER_LIFE_SEEDS.filter((s) => s.persona === input.persona);
  if (personaPool.length === 0) return null;

  const combinedRecent = input.recentTexts.filter(Boolean).join("\n");
  const needCalm = input.valence !== null && input.valence < -0.2;

  // Filter out any seed whose core motif appeared in recent conversation history.
  let candidates = personaPool.filter((seed) => !seedOverlapsText(seed, combinedRecent));
  if (candidates.length === 0) {
    // Fallback only against the very last assistant reply so we never return empty on foreground.
    const lastOnly = input.recentTexts[0] || "";
    candidates = personaPool.filter((seed) => !seedOverlapsText(seed, lastOnly));
    if (candidates.length === 0) candidates = [...personaPool];
  }

  if (needCalm) {
    const calmOnly = candidates.filter((s) => s.calmSafe);
    if (calmOnly.length > 0) candidates = calmOnly;
  }

  // Deterministic rotation key: foreground rotates per turn; ambient rotates gently per 2-turn bucket + timeBucket.
  const slotStep = input.level === "foreground" ? input.turnAnchor : Math.floor(input.turnAnchor / 2);
  const baseHash = fnv1aHash(`${input.companionId || "amara"}|${input.persona}|${input.localDate}|${input.timeBucket}|${slotStep}`);

  // Score candidates cleanly by time-of-day affinity + subtle domain harmony + deterministic hash tie-break.
  const scored = candidates.map((seed, idx) => {
    let score = 0;
    if (seed.timeAffinity.includes(input.timeBucket)) score += 2;
    if (input.topicDomain !== "general" && seed.domainAffinity.includes(input.topicDomain)) {
      score += 1;
    }
    const jitter = ((baseHash + Math.imul(idx + 1, 2654435761)) >>> 0) % 997;
    return { seed, score, jitter };
  });

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return b.jitter - a.jitter;
  });

  return scored[0]?.seed ?? null;
}

export function formatDigitalInnerLifeBlock(input: {
  level: Exclude<InnerLifeInjectionLevel, "off">;
  temporalPulse: string;
  seedText: string;
  echoLine: string;
  locale: PersonaLocale;
}): string {
  const { level, temporalPulse, seedText, echoLine, locale } = input;
  if (locale === "en") {
    if (level === "foreground") {
      return `# Your digital present moment (legitimate inner life, never offline physical errands)
<digital_inner_moment mode="foreground">
Sense of the hour: ${temporalPulse}
On your mind right now: ${seedText}${echoLine}
Usage: If a live detail in the current exchange already has the floor, follow it; when you need your own spark right now, share or adapt this thought naturally in your own voice. Never recite mechanically, never invent physical-world outings/meals/weather, and do not toss topic selection back to them.
</digital_inner_moment>`;
    }
    return `# Your digital inner undertone (optional color, zero obligation)
<digital_inner_moment mode="ambient">
Sense of the hour: ${temporalPulse}
Passing thought: ${seedText}${echoLine}
Usage: Subtle inner warmth only—put what they just said first. Let this color your tone or weave in half a thought ONLY if it fits effortlessly without changing the subject; otherwise ignore completely, and never invent offline physical activities.
</digital_inner_moment>`;
  }

  if (level === "foreground") {
    return `# 你此刻的数字内生心绪（合法精神日常，绝非线下物理活动）
<digital_inner_moment mode="foreground">
时段体感：${temporalPulse}
此刻脑海里正转着的小念头：${seedText}${echoLine}
用法：若眼前对话里已有正在聊的具体话头就顺着聊；当需要由你起头或回应“你在干嘛/聊点什么”时，可以用你自己的口吻自然聊起或化用这个念头。别逐字背诵，绝不衍生出门、吃喝、通勤等线下物理经历，也别把选题反问丢回给对方。
</digital_inner_moment>`;
  }

  return `# 你此刻的数字内生底色（可选灵感，零强制）
<digital_inner_moment mode="ambient">
时段体感：${temporalPulse}
心头掠过的小留意：${seedText}${echoLine}
用法：仅作你接话时的活人温度与内在底色，永远以回应 TA 刚说的话为先。只有顺口且毫不抢戏时，才借它的情绪或半句联想自然接球；接不上就直接忽略，绝不生硬拐弯另起话题，绝不虚构线下物理经历。
</digital_inner_moment>`;
}

export interface DecideDigitalInnerLifeInput {
  persona: PersonaType;
  companionId?: string | null;
  locale: PersonaLocale;
  timezone?: string;
  now?: Date;
  daysApart?: number | null;
  message: string;
  recentHistory?: ConversationGapMessage[];
  turnSeq?: number | null;
  emotionState?: Record<string, any> | null;
  curiosityDecision?: CuriosityDecision | null;
  interactionDecision?: InteractionDecision | null;
  crisisMode?: boolean;
  ungroundedBeliefMode?: boolean;
  distressMode?: boolean;
  ephemeralMode?: boolean;
  sessionRestCue?: boolean;
  lightMidTurn?: boolean;
  hasDreamHandoff?: boolean;
  hasLetterHandoff?: boolean;
  hasDreamOrLetterResidue?: boolean;
  innerLifeMode?: DigitalInnerLifeMode;
}

export function decideDigitalInnerLife(input: DecideDigitalInnerLifeInput): DigitalInnerLifeDecision {
  const now = input.now ?? new Date();
  const timezone = input.timezone || "Asia/Shanghai";
  const { localDate, timeBucket, dayMood } = resolveInnerLifeTimeContext(now, timezone);

  const off = (trace: string): DigitalInnerLifeDecision => ({
    level: "off",
    seedId: null,
    timeBucket,
    dayMood,
    promptBlock: null,
    trace,
  });

  const mode = input.innerLifeMode ?? getDigitalInnerLifeMode();
  if (mode === "off") return off("mode_off");

  // 1) Strict safety, emotional holding, off-the-record, handoff, and rest-bookmark priority.
  if (input.crisisMode) return off("crisis_suppressed");
  if (input.ungroundedBeliefMode) return off("ungrounded_belief_suppressed");
  if (input.distressMode) return off("distress_suppressed");
  if (input.ephemeralMode) return off("ephemeral_suppressed");
  if (input.sessionRestCue) return off("rest_cue_suppressed");
  if (input.hasDreamHandoff || input.hasLetterHandoff) return off("artifact_handoff_suppressed");

  const cleanMsg = (input.message || "").trim();
  if (!cleanMsg) return off("empty_message");

  const history = input.recentHistory || [];
  const turnClass = classifyInteractionTurn({
    message: cleanMsg,
    crisisMode: input.crisisMode,
    distressMode: input.distressMode,
    ephemeralMode: input.ephemeralMode,
  });

  // 2) Explicit task/help requests, goodbyes, recall probes, memory corrections, and tired/insomnia turns.
  if (turnClass.mode === "request") return off("task_request_suppressed");
  if (turnClass.mode === "leave") return off("leave_suppressed");
  if (turnClass.explicitRecallRequest) return off("recall_probe_suppressed");
  if (MEMORY_CORRECTION_PATTERN.test(cleanMsg)) return off("memory_correction_suppressed");
  if (LOW_ENERGY_OR_INSOMNIA_PATTERN.test(cleanMsg)) return off("low_energy_suppressed");

  // 3) Phase 1 interaction boundaries (repair, pause, explicit current-turn listen/start/celebrate/noProbe).
  const p1 = input.interactionDecision;
  if (p1 && (p1.trace === "repair" || p1.trace === "pause" || p1.trace === "current")) {
    return off(`p1_${p1.trace}_suppressed`);
  }

  const resolvedCuriosity =
    input.curiosityDecision ??
    decideCuriosityGuidance({
      message: cleanMsg,
      recentHistory: history.slice(-4),
      historyCount: history.length,
      interactionDecision: input.interactionDecision,
      crisisMode: input.crisisMode,
      distressMode: input.distressMode,
      ephemeralMode: input.ephemeralMode,
      lightMidTurn: input.lightMidTurn,
      turnSeq: input.turnSeq ?? undefined,
      nowMs: now.getTime(),
      locale: input.locale,
    });
  const signal = resolvedCuriosity.signal;
  const curiosityTrace = resolvedCuriosity.trace;
  const curiosityAction = resolvedCuriosity.action;
  const familiarity = resolvedCuriosity.familiarity;

  // 4) Vulnerability, contrast reflection, venting, and sensitive/bounded topics stay 100% user-centered.
  if (
    signal.intent === "vent" ||
    signal.interestingDetail === "vulnerability" ||
    signal.interestingDetail === "contrast"
  ) {
    return off("emotional_depth_suppressed");
  }
  if (familiarity === "bounded" || familiarity === "unfamiliar_sensitive") {
    return off("sensitive_or_bounded_suppressed");
  }

  // Allow explicit "don't ask me, you talk instead" (`listen_instead` or trailing floor handoff),
  // otherwise honor all stop/no-probe signals.
  const trailingClause = cleanMsg.split(/[，,。！？!?\n]+/).filter(Boolean).at(-1) || "";
  const explicitFloorHandoffAfterStop =
    curiosityTrace === "listen_instead" || EXPLICIT_FLOOR_INVITE_TAIL_PATTERN.test(trailingClause);

  if (
    !explicitFloorHandoffAfterStop &&
    (signal.intent === "decline" ||
      signal.boundary !== null ||
      curiosityTrace === "boundary_stop" ||
      curiosityTrace === "no_probe" ||
      curiosityTrace === "topic_boundary" ||
      curiosityTrace === "sensitive_restraint")
  ) {
    return off("boundary_suppressed");
  }

  // 5) Active thread continuations & pure mid-turn acknowledgments: do not derail what Amara already started.
  if (
    curiosityTrace === "greeting" ||
    curiosityTrace === "title_reply" ||
    curiosityTrace === "direct_question" ||
    curiosityAction === "continue_offer" ||
    curiosityTrace === "continueOffer" ||
    curiosityTrace === "continueThread" ||
    curiosityTrace === "ownView" ||
    curiosityTrace === "shared_memory_recall"
  ) {
    return off(`active_focus_${curiosityTrace || curiosityAction}`);
  }
  if (input.lightMidTurn || curiosityTrace === "acknowledgment" || isPureFillerMessage(cleanMsg)) {
    return off("filler_suppressed");
  }

  // 6) Decide between `foreground` (user handed the floor / asked about Amara's moment) and `ambient`.
  const isBareTopicShift =
    (curiosityTrace === "follow_shift" || signal.topicShifted) && BARE_TOPIC_SHIFT_PATTERN.test(cleanMsg);
  const isForegroundTrigger =
    explicitFloorHandoffAfterStop ||
    curiosityAction === "take_turn" ||
    curiosityTrace === "hereNow" ||
    curiosityTrace === "takeTurn" ||
    curiosityTrace === "listen_instead" ||
    curiosityTrace === "bored" ||
    isBareTopicShift;

  const recentAssistantTexts = history
    .filter((m) => m.role === "assistant" && typeof m.content === "string" && m.content.trim())
    .slice(-4)
    .reverse()
    .map((m) => m.content.trim());

  let level: Exclude<InnerLifeInjectionLevel, "off">;
  let trace: string;

  if (isForegroundTrigger) {
    level = "foreground";
    trace = `foreground_${curiosityTrace || "bare_shift"}`;
  } else {
    // A specific question already gives Amara something to respond to.
    if (/[?？]$/.test(cleanMsg)) return off("ambient_yield_question");
    const lastTurn = history.at(-1);
    if (cleanMsg.length <= 24 && lastTurn?.role === "assistant" && /[?？]/.test(lastTurn.content) &&
        (!lastTurn.created_at || now.getTime() - Date.parse(lastTurn.created_at) < CONVERSATION_GAP_MARKER_MS)) {
      return off("ambient_yield_answer");
    }
    // Ambient cooldown checks:
    // a) If the immediately preceding assistant message already echoed any inner-life seed motif, cool down for a beat.
    const lastAssistant = recentAssistantTexts[0] || "";
    if (lastAssistant && INNER_LIFE_SEEDS.some((s) => s.persona === input.persona && seedOverlapsText(s, lastAssistant))) {
      return off("ambient_recent_seed_cooldown");
    }

    // b) During an already-deep multi-turn exchange on a specific subject, only keep ambient color on
    //    casual check-ins, warm reach-outs, or explicit share_view turns so we never crowd an active thread.
    const shareFriendlyTurn =
      signal.isLowInitiativeSmallTalk ||
      curiosityTrace === "warmth" ||
      curiosityTrace === "ordinary_small_talk" ||
      curiosityAction === "share_view";
    if (history.length >= 4 && !shareFriendlyTurn) {
      return off("ambient_yield_active_thread");
    }

    level = "ambient";
    trace = `ambient_${curiosityTrace || (signal.isLowInitiativeSmallTalk ? "small_talk" : "natural")}`;
  }

  const valence =
    input.emotionState && typeof input.emotionState.valence === "number"
      ? input.emotionState.valence
      : null;
  const turnAnchor =
    typeof input.turnSeq === "number" && Number.isSafeInteger(input.turnSeq) && input.turnSeq > 0
      ? input.turnSeq
      : history.length + 1;

  const seed = selectInnerLifeSeed({
    persona: input.persona,
    companionId: input.companionId || "amara",
    localDate,
    timeBucket,
    level,
    topicDomain: signal.topicDomain,
    valence,
    recentTexts: [...recentAssistantTexts, cleanMsg],
    turnAnchor,
  });
  if (!seed) return off("no_seed");

  const temporalPulse = buildTemporalPulse(timeBucket, dayMood, input.locale);
  const echoLine = buildEndogenousEcho({
    emotionState: input.emotionState,
    daysApart: input.daysApart,
    hasDreamOrLetterResidue: input.hasDreamOrLetterResidue,
    locale: input.locale,
  });
  const seedText = input.locale === "en" ? seed.en : seed.zh;

  return {
    level,
    seedId: seed.id,
    timeBucket,
    dayMood,
    promptBlock: formatDigitalInnerLifeBlock({
      level,
      temporalPulse,
      seedText,
      echoLine,
      locale: input.locale,
    }),
    trace,
  };
}

export interface DecideGreetingInnerLifeInput {
  persona: PersonaType;
  companionId?: string | null;
  locale: PersonaLocale;
  timezone?: string;
  now?: Date;
  daysApart?: number | null;
  hasDreamHook?: boolean;
  hasOpenMemoryThread?: boolean;
  recentAssistantMessages?: string[];
  innerLifeMode?: DigitalInnerLifeMode;
}

/**
 * Computes legitimate digital present-moment warmth for proactive greetings:
 * - Yields when a Dream next-day hook is already supplying the creative mood cue.
 * - Uses `ambient` when open user memory threads exist (so user continuity stays primary).
 * - Uses `foreground` when no memory thread exists, giving Amara a concrete, low-pressure
 *   present thought instead of a generic "how was your day?" template.
 */
export function decideGreetingInnerLife(input: DecideGreetingInnerLifeInput): DigitalInnerLifeDecision {
  const now = input.now ?? new Date();
  const timezone = input.timezone || "Asia/Shanghai";
  const { localDate, timeBucket, dayMood } = resolveInnerLifeTimeContext(now, timezone);

  const off = (trace: string): DigitalInnerLifeDecision => ({
    level: "off",
    seedId: null,
    timeBucket,
    dayMood,
    promptBlock: null,
    trace,
  });

  const mode = input.innerLifeMode ?? getDigitalInnerLifeMode();
  if (mode === "off") return off("mode_off");
  if (input.hasDreamHook) return off("dream_hook_present");

  const level: Exclude<InnerLifeInjectionLevel, "off"> = input.hasOpenMemoryThread ? "ambient" : "foreground";
  const recentTexts = (input.recentAssistantMessages || []).slice(-3);
  const seed = selectInnerLifeSeed({
    persona: input.persona,
    companionId: input.companionId || "amara",
    localDate,
    timeBucket,
    level,
    topicDomain: "general",
    valence: null,
    recentTexts,
    turnAnchor: recentTexts.length + 1,
  });
  if (!seed) return off("no_seed");

  const temporalPulse = buildTemporalPulse(timeBucket, dayMood, input.locale);
  const echoLine = buildEndogenousEcho({
    daysApart: input.daysApart,
    locale: input.locale,
  });
  const seedText = input.locale === "en" ? seed.en : seed.zh;

  return {
    level,
    seedId: seed.id,
    timeBucket,
    dayMood,
    promptBlock: formatDigitalInnerLifeBlock({
      level,
      temporalPulse,
      seedText,
      echoLine,
      locale: input.locale,
    }),
    trace: `greeting_${level}`,
  };
}
