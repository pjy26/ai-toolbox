import { AMARA_STICKERS, type AmaraSticker } from "./amara-stickers";

// Delimit by spaces so skin tones, variation selectors and joined emoji stay intact.
export const CHAT_EMOJI = [
  "😊 😂 🥹 😍 🥰 😘 😏 🙈",
  "🤣 😄 😉 🫠 🤭 😌 😎 🥳",
  "🥺 😭 😅 🤔 🙃 😳 😴 🥱",
  "😮 😤 😑 🫡 🤗 😇 🤩 🥲",
  "👋 👍 👌 🤝 🙌 👏 🫶 🫂",
  "❤️ 🧡 💛 💙 🤍 💕 💌 ❤️‍🔥",
  "✨ 🎉 🌙 ☀️ 🌈 🌷 🍀 🔥",
  "🐘 🐱 🐶 🐾 👀 ☕ 🍰 💤",
].flatMap(row => row.split(" "));

export const MAMO_STICKERS = AMARA_STICKERS.filter(item => item.id.startsWith("mamo_"));

// The user's message is plain text throughout the API, conversation and export.
// Reserve one readable final line for a sticker, never an assistant control tag.
export function mamoCaption(item: AmaraSticker, locale: "zh" | "en") {
  return `🐘 Mamo · ${item.label[locale]}`;
}

const byCaption = new Map<string, AmaraSticker>();
for (const item of MAMO_STICKERS) {
  byCaption.set(mamoCaption(item, "zh"), item);
  byCaption.set(mamoCaption(item, "en"), item);
}

export function composeUserMessage(text: string, sticker: AmaraSticker | undefined, locale: "zh" | "en") {
  if (!sticker) return text;
  const caption = mamoCaption(sticker, locale);
  return text.trim() ? text + "\n" + caption : caption;
}

export function readUserMessage(content: string): { text: string; sticker?: AmaraSticker } {
  const lastBreak = content.lastIndexOf("\n");
  const sticker = byCaption.get(content.slice(lastBreak + 1));
  if (!sticker) return { text: content };
  return { text: lastBreak === -1 ? "" : content.slice(0, lastBreak), sticker };
}
