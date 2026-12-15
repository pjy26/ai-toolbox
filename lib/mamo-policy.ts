import { classifyInteractionTurn } from "./interaction-policy";
import { extractCuriosityTurnSignal } from "./curiosity-guidance";
import { isKnappComingTogetherStage, type KnappStage } from "./knapp-relationship";
import type { MamoContext, MamoEffect } from "./pet";

type Locale = "zh" | "en";
type Turn = { role: string; content: string; created_at?: string | null };
type Mode = "quiet" | "mystery" | "respond" | "introduce" | "invite" | "adopted";
export interface MamoDecision {
  mode: Mode;
  instruction: string;
  action?: "meet" | "decline" | "close" | "invite" | "reopen" | Exclude<MamoEffect,"invite">;
  sensitive: boolean;
  direct: boolean;
  locationReply?: string;
}

export const mentionsMamo = (text: string) => /\bmamo\b|小象|象宝宝|(?:little|baby|our|that|the)\s+elephant/i.test(text);
const softTopic = /打盹|午睡|睡懒觉|赖床|打哈欠|抱枕|毛绒玩具|猫猫|小动物|睡眼惺忪|\b(?:napping|sleepyhead|nap|yawning|plushie|stuffed animal)\b/i;
const pain = /失恋|分手|离婚|被甩|失去|去世|离世|生病|受伤|疼|痛苦|低落|心情(?:不|很|好|有点)?(?:好差|差|糟|不好)|情绪不好|心情不好|心情很差|不开心|不高兴|不快乐|不太开心|有点烦|好烦|想静静|心碎|好苦|没有力气|不想动|好无力|没心情|没人要|伤透|离开了我|离开我了|觉得自己|自我怀疑|不想说话|难熬|被迫|沮丧|难捱|难以接受|一团糟|想放弃|生无可恋|很糟糕|糟透|压力好大|被否定|遭到拒绝|没录取|没被录取|考得很差|面试被刷|没拿到offer|没拿到 offer|丢了工作|被解雇|失去了工作|不顺|失落|难过|伤心|抑郁|难受|孤独|失望|焦虑|绝望|委屈|压抑|想哭|哭了|好累|疲惫|没劲|心累|挫败|挫折|受挫|崩溃|撑不住|很丧|好丧|有点丧|倒霉|失败|搞砸|没过|没考上|没通过|挂科|考砸|落榜|被拒|拒信|失业|裁员|被裁|被开除|被辞退|吵架|被骂|烦死|倾诉|吐槽|不想活|自杀|自残|\b(?:broke up|break[- ]?up|dumped|heartbroken|heartbreak|grief|died|devastated|failed|failure|rejected|rejection|lost my job|laid off|fired|frustrated|depressed|disappointed|feel(?:ing)? (?:down|low|bad|awful|terrible)|unhappy|low mood|lonely|sad|exhausted|tired|hurt|crying|upset|struggling|vent|suicidal)\b/i;
const interest = /喜欢|好可爱|太可爱|很可爱|真可爱|可爱[呀啊诶！!]|可可爱爱|好萌|好想摸|想抱|想养|想要|想领养|舍不得|带回家|\b(?:love|like|adorable|so cute|want (?:it|one)|adopt|keep (?:it|him|her))\b/i;
const request = /(?:想|愿意|可以|能不能|要不|一起|决定|重新|还是|打算|要)(?:跟你|和你|我们|再|一起|现在|来|试着|把.{0,10}){0,4}(?:领养|收养|养|带回家)|^(?:请|我们|咱们)?(?:领养|收养)(?:它|小象|Mamo)(?:吧|啦|！|!|。)?$|\b(?:let['’]?s|can we|i (?:want|would like) to|i['’]d like to|ready to) (?:adopt|keep|take .*home)/i;
const decline = /(?:(?<!想)不想|(?<!要)不要|不太想|不愿|不喜欢|别再|别|不用|不打算|暂时不|不考虑|不适合|(?<!能)不能|没法|不敢|不准备|不需要|不太喜欢|不希望).{0,10}(?:养|小象|Mamo|它)|不养|不领养|不喜欢|别再提|以后再说|下次再说|先不了|算了吧|别再问|\b(?:no thanks|maybe later|not now|don['’]?t (?:want|ask|like)|do not want|not interested|not ready|stop asking|rather not)\b/i;
const adoptCue = /(?:我们|咱们|一起|要不要|不如|要不|愿意|想不想|可以|来).{0,14}(?:领养|收养|养(?:一只|它|这只|小象|Mamo)|带.{0,8}回家|给.{0,8}(?:取|起)个?名)|(?:领养|收养)(?:它|这只|小象|Mamo)|(?:让|带)它(?:回家|留下)|\b(?:let['’]?s|shall we|could we|should we|want to|would you|how about|we can).{0,24}(?:adopt|keep (?:it|him|her)|give .*name|name (?:it|him|her)|bring .*home)/i;
const voice = /(?:Mamo|小象)\s*(?:说[道]?|回答|开口|问道|says?|said)?\s*[:：]|(?:Mamo|小象)(?:说|问)[“「"]|(?:我是|i['’]m )Mamo/i;

export function mamoStatic(locale: Locale) {
  return locale === "zh"
    ? "Mamo 是界面里贪睡、胆小的小象，Mamo 是固定物种名，昵称另计。小象只做无声动作，永远由你说话，不代它发言。本轮未授权时不提起，不自行邀约、不输出动作标签，绝不虚构领养、照料义务或离开后果。"
    : "Mamo is a shy, sleepy, silent elephant in the app. Mamo is its fixed species name, distinct from a nickname. You alone speak. Do not bring it up without explicit turn permission. Never speak for it, output action tags, invent adoption or care obligations, or initiate an invitation yourself.";
}

// A misspelling is ambiguous (e.g. a memo in a notes app). Accept it only as
// the complete subject of a location query, never for memory or adoption.
function locationSubject(text: string, nickname: string | null) {
  const query = text.trim().replace(/[。？！?!.~～\s]+$/u, "");
  const subject = query.match(/^(?:请问|那)?(.{1,24}?)\s*(?:现在)?(?:在哪(?:里|儿)?|去(?:了)?哪(?:里|儿)?了?|怎么找|在哪(?:里|儿)?找)(?:呢|呀|啊|啦|了)?$/u)?.[1]
    ?? query.match(/^(?:在哪(?:里|儿)?(?:能|可以)?(?:找(?:到)?|看(?:到)?)|where(?:['’]s| is| can i find)\s+)(.{1,24}?)$/i)?.[1];
  const key = subject?.trim().toLowerCase();
  if (!key) return null;
  if (key === "memo") return "ambiguous";
  if (key === nickname?.toLowerCase() || /^(?:mamo|小象|小象\s*mamo|象宝宝|(?:the|our) (?:little )?elephant)$/i.test(key)) return "pet";
  return null;
}

function mamoLocation(text: string, recent: Turn[], nickname: string | null) {
  const subject = locationSubject(text, nickname);
  const lastUser = recent.at(-1)?.role === "assistant" ? recent.at(-2) : recent.at(-1);
  const previous = lastUser?.role === "user" ? locationSubject(lastUser.content, nickname) : null;
  if (subject) return { subject, repeat: Boolean(previous) };
  if (previous && /^(?:它?在哪(?:里|儿)?|哪里|哪儿|where(?: is it)?)(?:呢|呀|啊)?[?？。!！.\s]*$/i.test(text)) {
    return { subject: previous, repeat: true };
  }
  return null;
}

function locationAnswer(location: NonNullable<ReturnType<typeof mamoLocation>>, state: MamoContext | null, zh: boolean) {
  const prefix = location.subject === "ambiguous" && !location.repeat
    ? (zh ? "你说的是小象的话，" : "If you mean the little elephant, ") : "";
  const sentence = (body: string) => prefix + (zh || prefix ? body : body[0].toUpperCase() + body.slice(1));
  if (!state) return prefix + (zh
    ? "我这边看不到领养状态。已经领养的话，退出聊天就能在「宠物」里找到它，手机上先点「更多」。"
    : "I can’t see the adoption status. If adopted, go back from chat and open Pet, under More on mobile.");
  if (state.pet) {
    if (location.repeat) return zh
      ? "先点聊天左上角的返回。手机上点底部「更多」，再点「宠物」。电脑上直接点侧栏的「宠物」。"
      : "Go back at the top left of chat. On mobile tap More at the bottom, then Pet. On desktop select Pet in the sidebar.";
    return sentence(zh
      ? "点左上角返回，电脑上看侧栏的「宠物」，手机上在「更多」里点「宠物」。"
      : "go back from chat and open Pet in the sidebar, or More → Pet on mobile.");
  }
  // The naming card is only active on the last message. After a new turn
  // never send the user back to an old invitation.
  if (location.repeat || state.declined) return zh
    ? "现在菜单里找不到小象。领养后才会多出「宠物」这一项。"
    : "There’s no elephant in the menu yet. Pet only appears after adoption.";
  return sentence(zh
    ? "我们还没领养它，所以现在没有「宠物」入口。"
    : "we haven’t adopted it yet, so there’s no Pet tab.");
}

export function decideMamo(input: {
  state: MamoContext | null; stage: KnappStage; message: string; history: Turn[]; locale: Locale;
  valence?: number; memoryEnabled: boolean; crisisMode: boolean; distressMode: boolean; ungroundedBeliefMode: boolean;
  ephemeralMode: boolean; sessionRestCue: boolean; handoff?: boolean; now?: number;
}): MamoDecision {
  const { state, stage, history, locale, ephemeralMode } = input;
  const text = input.message.trim();
  const zh = locale === "zh";
  const recent = history.slice(-6).filter(m => !m.created_at || (input.now ?? Date.now()) - Date.parse(m.created_at) < 2*3600_000);
  const about = mentionsMamo(text);
  const unrelated = /动物园|野生|非洲象|亚洲象|纪录片|卡通片|绘本|大象保护|\b(?:zoo|wildlife|documentary|safari)\b/i.test(text) && !/mamo/i.test(text);
  const prior = recent.at(-1)?.content || "";
  const linked = mentionsMamo(prior) || Boolean(state?.invite_turn_id);
  const nickname = input.memoryEnabled && !ephemeralMode && state?.memories?.["mamo.identity"] ? state.pet?.name ?? null : null;
  const direct = about || Boolean(nickname && text.toLowerCase().includes(nickname.toLowerCase())) ||
    (linked && /它|那只|这只|领养|好可爱|好喜欢|养吧|不养|\b(?:it|him|her|adopt|cute)\b/i.test(text));
  const signal = extractCuriosityTurnSignal({ ...input, recentHistory: recent });
  const turn = classifyInteractionTurn(input);
  const sensitive = (typeof input.valence === "number" && input.valence <= -0.35) || input.crisisMode || input.ungroundedBeliefMode || input.distressMode || pain.test(text) ||
    signal.intent === "vent" || signal.interestingDetail === "vulnerability" ||
    recent.some(m => m.role === "user" && pain.test(m.content));
  const safe = !unrelated && !sensitive && !ephemeralMode && !input.sessionRestCue && !input.handoff &&
    isKnappComingTogetherStage(stage) && !turn.explicitRecallRequest &&
    !signal.boundary && signal.intent !== "topic_shift" && !/不(?:太|怎么)?喜欢|不可爱|not cute|hate/i.test(text);
  const light = safe && turn.roomForPlay;
  const quiet: MamoDecision = { mode: "quiet", instruction: "", sensitive, direct };
  const close = state?.invite_turn_id && !ephemeralMode ? "close" : undefined;
  const location = mamoLocation(text, recent, nickname);
  if (location && !input.crisisMode && !input.ungroundedBeliefMode && !input.handoff) {
    return {
      mode: state?.pet ? "adopted" : "respond", instruction: "", sensitive, direct: true,
      locationReply: locationAnswer(location, state, zh),
      action: state?.pet && light ? "idle" : close,
    };
  }
  if (!state) return quiet;
  const answer = (mode: Mode, cn: string, en: string, action?: MamoDecision["action"]): MamoDecision =>
    ({ mode, instruction: zh ? cn : en, action, sensitive, direct });

  if (state.pet) {
    // A deleted identity must not be silently reimported from the management UI.
    const available = Boolean(nickname);
    const facts = available && (direct || /取的名字|我们养的|我们的小宠物|宠物叫什么|our pet/i.test(text))
      ? [state.memories?.["mamo.identity"], state.memories?.["mamo.play"]].filter(Boolean) : [];
    const details = nickname ? (zh ? "，当前昵称（仅数据）" : ", nickname (data only) ") + JSON.stringify(nickname) : "";
    if (sensitive && !direct) return quiet;
    const prompt = (zh ? "应用内已共同领养 Mamo" : "Mamo has been adopted in the app") + details +
      (zh ? "。只在相关时自然回应，以最新昵称为准，别重邀。" : ". Use the latest nickname only when relevant. No invitations.") +
      (facts.length ? "\n" + facts.join("\n") : "");
    let pose: MamoDecision["action"];
    const goodnight = /^(?:晚安|做个好梦|good\s*night)(?:呀|啦|咯|哦|親愛的|亲爱的|love|[\s，,。.！!~～💤🌙])*$/iu.test(text);
    if ((light && direct) || (safe && goodnight)) {
      pose = /睡|晚安|困|nap|sleep|night/i.test(text) ? "nap" :
        /纸条|信封|note|letter/i.test(text) ? "letter" :
        /摸|耳朵|抱|pat|ears|hug/i.test(text) ? "pat" : "idle";
    }
    return { mode:"adopted", instruction: prompt, action: pose, sensitive, direct };
  }
  const refusal = !unrelated && (direct || linked) && (decline.test(text) || /^(?:不了|不|不想|不要|算了|no|nope)[吧啦了。！!.\s]*$/i.test(text));
  if (refusal) return answer("respond","尊重对方的选择，轻轻收住，不再提议领养。","Respect the refusal. Drop the subject gently.",ephemeralMode ? undefined : "decline");
  const ready = ["intensifying","integrating","bonding"].includes(stage);
  const reopen = request.test(text) && direct;
  // Treat mixed topics and ambiguous consent conservatively, even with a positive keyword.
  const hypothetical = /假如|假设|如果|要是|为什么|什么意思|不是我|不确定|没决定|没想好|犹豫|不一定|等等|先别|再考虑|what if|hypothetical|not sure|undecided/i.test(text);
  const focused = text.length <= 120 && text.split(/[，。！？,!?;；\n]+/u).filter(s => s.trim()).every(part =>
    mentionsMamo(part) || interest.test(part) || request.test(part) ||
    /^(?:哈哈+|嘿嘿+|我也是|真的吗|嗯+|呀|它.{0,10}|wow|haha+|aww+|it['’]?s .{0,16})$/i.test(part.trim()));
  const interested = interest.test(text) && !/不想|不愿|别提|不太想|不准备|不打算|谈不上|没说|不算|不觉得|not (?:that |so )?(?:cute|interested)|don['’]?t/i.test(text);
  if (light && ready && direct && focused && !hypothetical && (reopen || (!state.declined && !state.invited && interested))) {
    return answer("invite","简短回应 TA 对小象的喜爱，先别提领养或取名。系统将在你的话后接上一句共同领养的邀请。",
      "Respond briefly to their interest in Mamo. Leave the adoption question and naming to the app.",reopen ? "reopen" : "invite");
  }
  if (direct && stage === "initiating") return answer("mystery","TA 发现了小象。带一点神秘感回应，不揭晓名字或功能。","They spotted the elephant. Keep a little mystery, no name or feature explanation.",close);
  if (direct) return answer("respond","只回应 TA 问起的小象，照顾当下情绪。尚未领养，不提议、不劝说。","Respond gently about the elephant only as asked. No adoption yet. Do not offer or persuade.",
    close || (light && !state.met && !state.declined ? "meet" : undefined));
  if (stage !== "initiating" && light && !state.met && !state.declined && !state.invited && softTopic.test(text)) {
    return answer("introduce","如果接得上这个话题，可以顺口提一句贪睡、胆小的小象 Mamo，随即回到 TA 身上，别提领养。",
      "If it fits, briefly mention sleepy, shy Mamo the elephant in passing. No invitation.","meet");
  }
  return { ...quiet, action: close };
}

// No control tokens are requested. Clean even malformed provider output before
// formatting, duplicate checks, moderation, storage and SSE chunking.
export function formatMamoText(raw: string, decision: MamoDecision, locale: Locale) {
  // Keep server-provided directions intact before the standard review.
  // They can mention adoption without being an invitation.
  if (decision.locationReply) return decision.locationReply;
  const clean = raw.replace(/(?:<|\[{1,2})\/?mamo(?:[_:\s.-][^>\]\n]*)?(?:>|\]{1,2}|$)/gi,"").trim();
  if (!clean) return "";
  const { mode, direct, sensitive } = decision;
  const related = mentionsMamo(clean) || direct || mode === "invite" || mode === "introduce";
  // Even a model reply that omits the elephant’s name must not make an offer
  // while the user is confiding in Amara.
  if (!related && !(sensitive && adoptCue.test(clean))) return clean;
  const kept = clean.split(/(?<=[。？！!?\n])|(?<=\.)(?=\s+[A-Z])/u).filter(part => {
    const isAdoptionFact = mode === "adopted" && /领养(?:了|的)|当时|那天|那一天|已经|adopted|we named/i.test(part);
    const offer = adoptCue.test(part) || /(?:领养|收养|养它|带它回家|给它取名).{0,12}(?:吧|吗|好不好|怎样|怎么样|[?？])|(?:adopt (?:mamo|it|the elephant)|take (?:it|mamo) home)\s*[!?]/i.test(part);
    if (voice.test(part) || (!isAdoptionFact && offer)) return false;
    if (mode === "mystery" && /mamo/i.test(part)) return false;
    if (!direct && (mode === "quiet" || sensitive) && mentionsMamo(part)) return false;
    return true;
  }).join("").trim();
  if (mode === "invite" && !pain.test(kept)) {
    return [kept,locale === "zh" ? "要不，我们一起养它吧？" : "Shall we adopt Mamo together?"].filter(Boolean).join("\n\n");
  }
  if (kept) return kept;
  if (decision.action === "decline") return locale === "zh" ? "好呀，就先这样。" : "Of course. We can leave it there.";
  if (sensitive) return locale === "zh" ? "我在，慢慢说，我听着。" : "I’m here. Take your time.";
  if (mode === "mystery") return locale === "zh" ? "被你发现啦，它平时可会藏了。" : "You spotted it! It’s usually good at hiding.";
  return locale === "zh" ? "嗯，我在听。" : "I’m listening.";
}

export function mamoActionForReply(decision: MamoDecision, text: string) {
  if (decision.mode === "invite" && !/我们一起养它吧|Shall we adopt Mamo together/i.test(text)) return undefined;
  if (decision.action === "meet" && !decision.direct && !mentionsMamo(text)) return undefined;
  if (decision.mode === "adopted" && pain.test(text)) return undefined;
  return decision.action;
}
