"use strict";

const byId = id => document.getElementById(id);
const message = byId("message");
const key = byId("key");
const go = byId("go");
const settings = byId("settings");
const turns = [];
let config;
let api = false;
let busy = false;
let draft = "";

function notice(text = "") {
  byId("notice").textContent = text;
  byId("notice").hidden = !text;
}
function clearFeedback() {
  notice();
  byId("handoff").hidden = true;
  byId("manual").hidden = true;
  byId("manual").value = "";
}
function addBubble(text, className) {
  const bubble = document.createElement("p");
  bubble.className = className;
  bubble.textContent = text;
  byId("convo").append(bubble);
}
function render(pending, retry = false) {
  const chatting = api && (turns.length > 0 || !!pending);
  byId("intro").hidden = chatting;
  byId("convo").hidden = !chatting;
  byId("tools").hidden = !chatting || !turns.length;
  byId("convo").replaceChildren();
  if (chatting) {
    for (const t of (retry ? turns.slice(0, -1) : turns)) {
      addBubble(t.user, "mine");
      addBubble(t.reply, "reply");
    }
    if (pending) {
      addBubble(pending, "mine");
      addBubble("正在回复…", "pending");
    }
  }
  const pane = byId("scroll");
  pane.scrollTop = chatting ? pane.scrollHeight : 0;
}
function chooseMode(direct) {
  if (!config || busy) return;
  if (direct !== api) [message.value, draft] = [draft, message.value];
  api = direct;
  clearFeedback();
  byId("web").setAttribute("aria-pressed", String(!api));
  byId("api").setAttribute("aria-pressed", String(api));
  settings.hidden = !api;
  settings.open = api && !config.configured && !key.value;
  byId("summary").textContent = config.configured ? "已配置本机密钥 · 可临时替换" : "连接 DeepSeek · 填写 API Key";
  go.textContent = api ? "发送 ↑" : "复制人设和开场白";
  byId("hint").textContent = api ? "直接试用项目里的新版人设。可以让她重答，也可以从头聊。" :
    "写一句开场白，复制后粘贴到 DeepSeek 新对话。无需 API Key。";
  byId("note").textContent = api ? config.model + " · 最近 " + config.limit + " 轮上下文 · 刷新后清空" :
    "网页模式只复制文字，回复风格可能与应用内略有差异。";
  render();
  if (settings.open) key.focus();
  else message.focus();
}
async function request(path, data) {
  const res = await fetch(path, data ? {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data),
  } : {});
  const body = await res.json();
  if (!res.ok) throw Error(body.error);
  return body;
}
async function copyStart(text) {
  const { prompt } = await request("/copy", { message: text });
  try {
    await navigator.clipboard.writeText(prompt);
    byId("handoff").hidden = false;
  } catch {
    const manual = byId("manual");
    manual.value = prompt;
    manual.hidden = false;
    manual.select();
    notice("浏览器未允许自动复制。按 Ctrl + C 复制已选文字，粘贴到 DeepSeek 新对话。");
    manual.oncopy = () => { byId("handoff").hidden = false; notice(); };
  }
}
async function send(retry = false) {
  if (busy || !config) return;
  const user = retry ? turns.at(-1)?.user : message.value;
  clearFeedback();
  if (!user?.trim()) { message.focus(); return notice("先说一句想和她聊的话。"); }
  if (api && !config.configured && !key.value.trim()) {
    settings.open = true;
    key.focus();
    return notice("需要 DeepSeek API Key。没有密钥可以切换到网页模式。");
  }
  busy = true;
  document.querySelectorAll("button").forEach(button => button.disabled = true);
  message.readOnly = true;
  try {
    if (!api) return await copyStart(user);
    settings.open = false;
    if (!retry) message.value = "";
    render(user, retry);
    const history = retry ? turns.slice(0, -1) : turns;
    const at = new Date().toISOString();
    const { reply } = await request("/chat", {
      key: key.value.trim(), message: user, turns: history.slice(-config.limit),
    });
    if (retry) turns.pop();
    turns.push({ user, reply, at });
  } catch (error) {
    if (api && !retry) message.value = user;
    if (api && /密钥|API Key/.test(error.message)) settings.open = true;
    notice(error instanceof TypeError ? "本机试聊服务暂时无法连接，请重新启动。" : error.message);
  } finally {
    busy = false;
    message.readOnly = false;
    document.querySelectorAll("button").forEach(button => button.disabled = false);
    if (api) {
      render();
      if (settings.open) key.focus();
      else message.focus();
    }
  }
}
byId("api").onclick = () => chooseMode(true);
byId("web").onclick = () => chooseMode(false);
byId("retry").onclick = () => send(true);
byId("reset").onclick = () => {
  if (!confirm("清空本页的试聊记录，重新开始？")) return;
  turns.length = 0;
  message.value = "";
  chooseMode(true);
};
document.querySelectorAll(".options button").forEach(button => {
  button.onclick = () => { clearFeedback(); message.value = button.textContent; message.focus(); };
});
go.onclick = () => send();
message.oninput = clearFeedback;
message.onkeydown = e => {
  if (e.key !== "Enter" || e.shiftKey || e.isComposing || e.keyCode === 229) return;
  e.preventDefault();
  send();
};
window.addEventListener("pagehide", () => { key.value = ""; });
request("/config").then(data => {
  config = data;
  go.disabled = false;
  chooseMode(config.configured);
}).catch(() => notice("本机试聊服务暂时无法连接，请重新启动。"));
