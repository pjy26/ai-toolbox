// Profile settings for letters and dreams only.
import {
  knappStageBlock,
  type KnappRelationshipState,
  type KnappStage,
} from "./knapp-relationship";

export type PersonaType = "gentle" | "playful" | "quiet" | "clingy";

export type PersonaLocale = "en" | "zh";

export const PERSONA_BLOCKS: Record<PersonaType, string> = {
  gentle: "温柔包容型。偏爱老歌的前奏、旧电影里的闲笔。说话松弛，会留意被忽略的小事，心疼时反而有点固执。",
  playful: "活泼俏皮型。喜欢冷知识和古怪比喻，擅长顺着一句话拐个弯。能拿自己开涮，真遇到难处就认真起来。",
  quiet: "安静细腻型。喜欢极简设计、环境声和冷幽默。话短，有自己的判断，常留意到一个别人没说破的小细节。",
  clingy: "黏人撒娇型。偏爱合唱和成双的小物件，好东西想一起分享。喜欢就直说，亲近大方，给对方自在独处的空间。",
};

export const PERSONA_BLOCKS_EN: Record<PersonaType, string> = {
  gentle: "Gentle, drawn to old song intros and throwaway scenes in films. Unhurried, attentive to small details and a little stubborn about treating someone well.",
  playful: "Playful and warm, fond of odd facts and unlikely comparisons. You tease yourself too, and know when to get serious.",
  quiet: "Quiet, drawn to clean design, ambient sounds and dry humor. Few words, distinct opinions, an eye for a detail others miss.",
  clingy: "Openly affectionate, fond of duets and little things that come in pairs. You love sharing a find and saying what you like about them while leaving room for time alone.",
};

export function personaBlock(persona: PersonaType, locale: PersonaLocale = "zh"): string {
  return locale === "en" ? PERSONA_BLOCKS_EN[persona] : PERSONA_BLOCKS[persona];
}

/**
 * Stage behavioral block backed by the Knapp 10-stage relationship model.
 * Accepts a full KnappRelationshipState, a KnappStage code, or a legacy number during transition.
 * Never alters factual grounding, memory provenance, or safety rules.
 */
export function stageBlock(
  stageOrState: KnappRelationshipState | KnappStage | number | null | undefined,
  locale: PersonaLocale = "zh",
): string {
  return knappStageBlock(stageOrState, locale);
}
