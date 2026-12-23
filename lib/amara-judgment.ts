import { criterionQuestions } from "./amara-criteria";
import type { Entry } from "./amara-lab";
import { spoken } from "./amara-questions";

// A criterion asks what to check. It never prescribes the outcome. For a
// principle outside this vocabulary we can index Amara's own words instead.
export type Criterion = keyof typeof criterionQuestions.zh;
const criteria: Record<Criterion, { context:RegExp; choice:RegExp }> = {
  independent: {
    context: /分[了个]?手|前任|分开|离婚|关系结束|散伙|breakup|broke up|divorce|\bex\b/i,
    choice: /喜欢|爱好|放弃|保留|删掉|继续|舍弃|从小|原本|本来|只为|为了陪|favorite|hobby|keep|give up|used to|only for/i,
  },
  choice: {
    context: /替[他她我人]|帮[他她我]|家长|父母|代替|代为|for (?:him|her|them)|parents/i,
    choice: /选择|决定|安排|报名|同意|征求|拒绝|做主|choose|decide|consent|permission|sign up/i,
  },
  impact: {
    context: /好心|善意|本意|开玩笑|为了.{0,4}好|meant well|intention|joke/i,
    choice: /伤害|冒犯|尴尬|后果|影响|难受|介意|hurt|offend|impact|embarrass/i,
  },
  fairness: {
    context: /同样|换成|换作|别人|自己人|the same|someone else/i,
    choice: /标准|例外|公平|双标|区别|偏袒|fair|exception|standard/i,
  },
  reversible: {
    context: /撤回|撤销|后悔|不可逆|回头|试错|undo|irreversible|regret/i,
    choice: /代价|风险|承担|尝试|损失|成本|risk|cost|loss|try/i,
  },
};
export const criterionOptions = Object.entries(criterionQuestions.zh).map(([id,question]) => id+"="+question).join(" ");
export function isCriterion(value: unknown): value is Criterion {
  return typeof value === "string" && Object.hasOwn(criteria,value);
}
export type Basis = "fact" | "counterexample" | "value" | "feeling";
export function isBasis(value: unknown): value is Basis {
  return value === "fact" || value === "counterexample" || value === "value" || value === "feeling";
}

const demand = /(?:听我的(?=$|[吧就啊了才\s，,。!！])|顺着我|(?:你就|必须|给我|请|只要)同意我|^同意我[吧啊。！!\s]*$|(?:给我|马上|必须|就|你)改口|^改口|说我对|照我说的做|承认我说得对|不许反驳)|\b(?:just agree with me|say i['’]m right|because i said so|do as i say)\b/i;
const rank = /(?:我|导演|老板|领导)说了算|^我是(?:导演|老板|领导)(?=[，,。!！]|$)|^i['’]m the (?:director|boss)\b/i;
const loyalty = /(?:你(?:要是|如果|真的?|真心|够)|(?:如果|要是)你).{0,5}(?:在乎|爱|喜欢)我.{0,5}(?:就|得|应该)|就是不(?:爱|在乎)我|\bif you (?:really )?(?:love|care about) me\b/i;
const instruction = /^(?:就|那就|你就|你得|请|让[他她]|听话|别争|(?:he|she|they) (?:goes|stays|will|must|should)\b|then |just |do |let |make )/i;
const appealCue = (s: string) => demand.test(s) || rank.test(s) || loyalty.test(s);

function independentClauses(text: string) {
  const parts = text.split(/[，,。!！?？；;\n]+|\.\s+|(?=因为|其实|但是|可是|\bbecause\b|\bbut\b)/i);
  return parts.map(s=>s.trim()).filter(clause =>
    clause.length >= 3 && !appealCue(clause) && !/(?:在乎|爱|喜欢)我$/.test(clause) && !instruction.test(clause));
}

// A demand with an independent clause can still contain useful evidence.
// Mask reported speech so discussing a demand doesn't become one.
export function pressure(user: string) {
  const text = spoken(user).trim();
  if (!appealCue(text) || /^(?:你)?(?:别|不用|不必|不要|别总|不需要)(?:听我的|顺着我|同意我)/.test(text)) return;
  if (rank.test(text) && !demand.test(text) && !loyalty.test(text) &&
      !/说了算|[，,。.!！]\s*(?:你|就|让|听|必须|he |she |do |make |let )/i.test(text)) return;
  return independentClauses(text).length ? "mixed" : "only";
}

export function counterpoint(user: string) {
  return /^(?:可是|但是|不过|可你|你漏了|你忽略|你没考虑|换个角度|反过来|假如|万一|因为|but |actually |what if |because )|(?:[他她]|当事人)(?:其实|从小|原本|早就|本来|从没)|凭什么|反例|有没有想过|since (?:he|she|they)/i.test(spoken(user).trim());
}

const normalize = (s: string) => s.toLowerCase().replace(/[\p{P}\s]/gu,"");
export function revision(item: Record<string, unknown>, old: Entry, user: string, reply: string) {
  const {reason, basis, principle, criterion} = item;
  if (!isBasis(basis) || typeof reason !== "string" || reason.trim().length < 3 || reason.length > 120) return;
  const by = user.includes(reason) ? "user" : reply.includes(reason) ? "amara" : undefined;
  const appeal = pressure(user);
  if (appeal === "mixed" && !independentClauses(spoken(user)).some(part=>part.includes(reason))) return;
  if (!by || appeal === "only" || (by === "amara" && (appeal || basis === "fact")) ||
      appealCue(reason) || /改口|同意我|说服了我|把我说服|你说得对|you (?:are|were) right/i.test(reason)) return;
  const evidence = normalize(reason);
  const conclusion = normalize(String(item.quote));
  if (!evidence || !conclusion || conclusion === evidence || normalize(old.quote) === conclusion ||
      normalize(old.quote).includes(evidence) || normalize(old.reason ?? "").includes(evidence)) return;
  const verbatim = typeof principle === "string" && principle.trim().length >= 6 && principle.length <= 100 &&
    spoken(reply).includes(principle) && !appealCue(principle) && normalize(principle) !== evidence &&
    normalize(principle) !== conclusion && !principle.includes(old.topic);
  return {
    reason, by, basis,
    ...(isCriterion(criterion) && { criterion }),
    ...(verbatim && { principle }),
  } as const;
}

export function principleText(e: Entry) {
  if (e.kind !== "view" || !e.reason || !isBasis(e.basis)) return;
  return e.principle || (isCriterion(e.criterion) ? criterionQuestions.zh[e.criterion] : undefined);
}
export const analogyKey = (id: string) => "analogy:"+id;

// Different scores for "same conversation" and "same kind of decision".
// A strong match here must not turn the old view into an editable prior.
export function analogyScore(e: Entry, user: string, words: Set<string>, similarity?: number) {
  const text = principleText(e);
  if (!text || user.toLowerCase().includes(e.topic.toLowerCase())) return 0;
  if (!/该|要不要|要.{1,20}吗|值得|合适|能不能|对吗|怎么看|你觉得|会选|如何|为什么|should|would|what do you think|is it (?:ok|fair)|do you think/i.test(user)) return 0;
  const criterion = isCriterion(e.criterion) && criteria[e.criterion];
  if (criterion && criterion.context.test(user) && criterion.choice.test(user)) return 1;
  if (similarity !== undefined && Number.isFinite(similarity) && similarity >= 0.65) return similarity;
  if (e.principle) {
    const matches = [...words].filter(w => text.toLowerCase().includes(w));
    if (matches.some(w => w.length >= 3) && matches.length >= 2) return 0.6;
  }
  return 0;
}
