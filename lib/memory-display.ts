import type { Locale } from "@/lib/i18n";

const labels: Record<string, { zh: string; en: string }> = {
  name: { zh: "名字", en: "Name" },
  nickname: { zh: "喜欢的称呼", en: "Preferred name" },
  gender: { zh: "性别", en: "Gender" },
  age: { zh: "年龄", en: "Age" },
  birthday: { zh: "生日", en: "Birthday" },
  city: { zh: "所在城市", en: "City" },
  location: { zh: "所在地方", en: "Location" },
  language: { zh: "常用语言", en: "Language" },
  occupation: { zh: "职业", en: "Occupation" },
  food: { zh: "喜欢的食物", en: "Favorite food" },
  drink: { zh: "喜欢的饮料", en: "Favorite drink" },
  hobby: { zh: "爱好", en: "Hobby" },
  hobbies: { zh: "爱好", en: "Hobbies" },
};

const values: Record<string, { zh: string; en: string }> = {
  male: { zh: "男性", en: "Male" },
  female: { zh: "女性", en: "Female" },
  "non-binary": { zh: "非二元性别", en: "Non-binary" },
};

/** Profile keys stay canonical in storage; only the console presentation is localized. */
export function displayMemoryText(summary: string, locale: Locale): string {
  const match = summary.match(/^([A-Za-z][A-Za-z0-9_ -]{0,60}):\s*([\s\S]+)$/);
  if (!match) return summary;
  const [, rawKey, rawValue] = match;
  const key = rawKey.trim().toLowerCase().replaceAll(" ", "_");
  const label = labels[key]?.[locale] || (locale === "zh"
    ? "关于你的细节"
    : rawKey.replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase()));
  const value = values[rawValue.trim().toLowerCase()]?.[locale] || rawValue;
  return `${label} · ${value}`;
}

type Recollection = { quote: string; speaker?: "user" | "amara"; note?: "manual" | "archive" | "profile" };

// Rebuild from the current source on every read. Quoted clauses, mixed pronouns
// and time-relative speech stay verbatim rather than changing their meaning.
export function firstPersonMemory(item: Recollection, locale: Locale) {
  const text = item.quote.trim();
  const zh = locale === "zh";
  if (item.speaker !== "user" && !item.note) {
    if (/^我(?!们)|^I(?:\b|['’])/i.test(text)) return text;
    return zh ? "我当时说过「" + text + "」" : "I said, “" + text + "”";
  }
  const personField = item.note && text.match(/^(?:重要的人|Important person)\s*[:：]\s*([\s\S]+)$/);
  if (personField) {
    const detail = personField[1].trim();
    return zh ? "我记得你提过你身边的人：" + detail : "I remember you mentioning " + detail;
  }
  const field = text.match(/^([A-Za-z][A-Za-z0-9_ -]{0,60}):\s*([\s\S]+)$/);
  if (field && item.note) {
    const key = field[1].trim().toLowerCase().replaceAll(" ", "_");
    const value = field[2].trim();
    const forms: Record<string, [string, string]> = {
      name: ["我记得你叫", "I remember your name is "],
      nickname: ["我记得你喜欢我叫你", "I remember you like being called "],
      birthday: ["我记得你的生日是", "I remember your birthday is "],
      city: ["我记得你在", "I remember you’re in "],
      location: ["我记得你在", "I remember you’re in "],
      occupation: ["我记得你的职业是", "I remember your occupation is "],
      age: ["我记得你当时的年龄是", "I remember your age was "],
      food: ["我记得你喜欢吃", "I remember you like eating "],
      drink: ["我记得你喜欢喝", "I remember you like drinking "],
      hobby: ["我记得你喜欢", "I remember you enjoy "],
      hobbies: ["我记得你喜欢", "I remember you enjoy "],
    };
    if (Object.hasOwn(forms, key)) return forms[key][zh ? 0 : 1] + value;
    const detail = Object.hasOwn(labels, key) ? displayMemoryText(text, locale) : text;
    return zh ? "我记下了关于你的这一点「" + detail + "」" : "I noted this about you: “" + detail + "”";
  }
  if (zh) {
    const simple = text.match(/^(?:我(?!们)|用户)((?:的|叫|是|住|在|来自|希望|想|习惯|怕|爱|偏爱|对|最|更|很|正在|最近|一直|有|养|讨厌|平时|喜欢|不|从|曾|准备|计划|打算|觉得|认为|常常|说过|经常|偏好|比较|习惯于|想要|想让|擅长|就读于|毕业于|出生于)[^你我“”「」‘’"'？?！!\n]*)$/);
    if (simple && !/今天|明天|昨天|刚才|这周|最近|上周|下周|今晚|现在/.test(text))
      return "我记得你" + simple[1];
    if (item.note && /^你(?:的|叫|是|喜欢|不喜欢|希望|想|习惯|偏爱|爱|讨厌)[^我你？?「」“”\n]+$/.test(text))
      return "我记得" + text;
    if (/^(?:喜欢|讨厌|偏爱|不喜欢|习惯|来自|正在)[^你我？?「」“”\n]+$/.test(text))
      return "我记得你" + text;
    if (item.note && /^用户(?!界面|名|体验|协议|数量|资料|数据)[^我你「」“”‘’"'\n]+$/.test(text))
      return "我记得你" + text.slice(2);
    return (item.note ? "我为你记下了「" : "我记得你说过「") + text + "」";
  }
  const simple = text.match(/^I (like|love|prefer|enjoy|live|work|have|hate|dislike|want|need) ([^?!"“”\n]+)$/i);
  if (simple && !/\b(I|me|my|you|your|today|tomorrow|yesterday)\b/i.test(simple[2]))
    return "I remember you " + simple[1].toLowerCase() + " " + simple[2];
  return (item.note ? "I noted this about you: “" : "I remember you saying, “") + text + "”";
}

export function atlasMemoryText(item: {
  record_type: "voice" | "summary" | "profile"; summary: string; quote?: string;
  speaker?: "amara" | "user"; provenance?: string;
}, locale: Locale) {
  if (item.record_type !== "voice") return firstPersonNote(item.summary,locale);
  const speaker = item.speaker ?? (item.provenance === "voice_amara" ? "amara"
    : item.provenance === "voice_user" ? "user" : undefined);
  const quote = item.quote || item.summary;
  // Older cached atlas responses may have neither speaker nor provenance.
  return speaker ? firstPersonMemory({quote,speaker},locale) : quote;
}

export function firstPersonNote(summary: string, locale: Locale) {
  return firstPersonMemory({ quote: summary, note: "archive" }, locale);
}
