// A verbatim substring is not necessarily an assertion. Keep the original
// UTF-16 offset of the occurrence we verified, even when a phrase is repeated.
const conditional = /如果|假如|假设|万一|要是|倘若|哪怕|就算|除非|假装|假想|(?:在|写)(?:故事|小说|剧本)里|角色扮演|\b(?:if|suppose|assuming|pretend|imagine|unless|what if)\b/i;
const reported = /以为我|(?:别人|大家|他们|她们|有人|朋友|同事|家人|父母|外人|我妈|我爸|男主|女主|他|她).{0,4}(?:以为|觉得|说|传|猜|问)|(?:说|写|问|台词|原话)[道着是]*\s*[:：]?\s*[“「"]|(?:翻译|改写|复述|举例|比如)[一下这句]*[:：\s“「"]|\b(?:people think|everyone thinks|thought i|said i|asked if i|he said|she said|translate)\b/i;
const denied = /并不是|不是说|并非|从没说过?|没说过?|才不是|哪里是|哪有|绝不是|绝对不是|不是真的|不曾|从未|压根不|根本不|谈不上|算不上|是不是|是否|有没有|难道|怎么会|怎么可能|\b(?:not that|never said|whether)\b/i;
const negatedEdge = /(?:不是|不|没|没有|别|非|未|莫|不再|不想|不能|不要|不会|不太|很少|几乎不|以前|曾经|原来|本来|原本|差点|差点以为|\b(?:not|never|don't|doesn't|didn't|won't|can't|hardly|barely|used to|formerly))\s*$/i;
const withdrawn = /^(?:(?:刚才|刚刚|前面|上面|我刚才)(?:说的|那句|说的那句)?(?:都)?(?:是|只是|在)?\s*)?(?:才怪|才不是|才没有|才不|骗你的|开玩笑|玩笑|说着玩|说错了|逗你|假的|不是真的|是不可能的|是不对的|才不会|just kidding\b|jk\b|i was kidding\b)/i;
const question = /[?？]|(?:吗|么)(?:[。！\s]|$)|(?:是不是|是否|为什么|难道|有没有|记不记得|还记得我)/;
const firstPersonField = /^(?:(?:对了|其实|嗯|那个|顺便说一下)[，,\s]+)*(?:我(?:现在|目前|已经)?(?:叫|名叫|住在|搬到|搬去)|我的?(?:名字|职业|生日|工作)是|(?:请)?叫我|(?:my name is|i (?:now )?live in|i work as)\b)/i;
const conclusion = /^(?:其实|实际上|事实上|但现实中|说真的|现实中|更正一下)[，,\s]*(?:我|现在|目前)|^我(?:也)?(?:确实|真的|的确)/;
const disclosure = /^如果你(?:想知道|问的?是?)(?:我(?:的)?(?:名字|姓名|住址|工作|职业|生日)|的话)[，,]\s*$/;

function validOccurrence(source: string, quote: string, start: number) {
  const prefix = source.slice(0, start);
  const sentence = prefix.split(/[。！？!?；;\n]|\.\s/).at(-1)!;
  const clause = sentence.split(/[，,]/).at(-1)!;
  const rest = source.slice(start + quote.length);
  const text = quote.trim();
  const tail = rest.split(/[，,。！!；;\n]|\.\s/, 1)[0];
  const next = rest.replace(/^[\s。！!，,；;.]+/, "");
  // A comma may separate the premise from the supposed fact. A genuine
  // correction in a later clause has to introduce itself independently.
  const reset = conclusion.test(clause + text) || disclosure.test(sentence);
  // An omitted subject in a move is safe only after a first-person clause.
  if (/^(?:现在|目前)(?:已经)?(?:搬到|搬去了|住在)/.test(text) &&
      !/(?:^|[，,\s])我(?:以前|之前|原来|曾经|过去)?(?:住在|住|在)[^，,]{1,40}[，,]\s*$|我$/.test(sentence)) return false;
  if (conditional.test(text) || reported.test(text) || question.test(text) ||
      (!reset && (conditional.test(sentence) || reported.test(sentence))) ||
      denied.test(clause) || negatedEdge.test(clause)) return false;
  // A bare predicate can become a first-person statement on display.
  // Never detach it from a negation or a third-party subject.
  if (/^(?:喜欢|爱吃|想吃|喝|吃|讨厌|住在|偏爱|习惯|来自|过敏)/.test(text) &&
      /(?:不(?:太|怎么|再|喜欢|爱|想|能)|没(?:有)?|(?:妈妈?|爸爸?|姐姐?|妹妹?|弟弟?|哥哥?|朋友|同事|邻居|他|她)(?:也|特别|最|很)?)\s*$/.test(clause)) return false;
  if (/^[“「"]\s*$/.test(clause.trim()) || /[“「"][^”」"]*$/.test(sentence)) return false;
  if (question.test(tail) || /^\s*(?:的话|吗|嘛|么)(?:[，,。！？!?\s]|$)/.test(rest) ||
      withdrawn.test(next) || /[，,。！!；;]\s*(?:开玩笑|骗你的|说错了|才怪|just kidding\b)/i.test(text)) return false;
  // A direct field value cannot end in the middle of a word or a name.
  if (firstPersonField.test(text) && !/[。！!.，,]$/.test(text) &&
      /^[\p{L}\p{N}]/u.test(rest) && !/^(?:了|的|呀|啊|呢)(?:[。！!，,\s]|$)/.test(rest)) return false;
  if (/^(?:其实(?:不是|并没有|并不是|没有|才不|根本不|一点都不|压根不)|其实我(?:根本不|一点都不|压根不|才不|并不是|并不|压根没|根本没)|actually (?:no|not|i don't|i never|i hate))/i.test(next)) {
    // "喜欢吃辣，其实我一点都不喜欢吃甜" contrasts two objects.
    const object = (s: string) => s.match(/(?:喜欢|爱|吃|喝|讨厌)(?:吃|喝)?([^，,。！？!?；;\s]{1,15})[。！!]?$/)?.[1];
    const first = object(text);
    const second = object(next.split(/[，,。！？!?；;\n]/, 1)[0]);
    if (!first || !second || first === second) return false;
  }
  return true;
}

export function userQuoteStart(source: string, quote: string): number {
  if (!quote || quote.length > 180) return -1;
  for (let start = source.indexOf(quote); start >= 0; start = source.indexOf(quote, start + 1)) {
    if (validOccurrence(source, quote, start)) return start;
  }
  return -1;
}
