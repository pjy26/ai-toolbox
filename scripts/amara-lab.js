"use strict";
const $ = id => document.getElementById(id);
const narrow = matchMedia("(max-width:950px)");
const labels = {
  values: "价值判断", temperament: "脾气与缺点", interests: "好奇心与偏爱",
  closeness: "关系与分寸", voice: "说话方式", initiative: "主动聊旧话题", notes: "这次想调整什么",
};
const initiative = { natural: "新对话打招呼时也可以接着聊", invited: "等我主动邀请或提到这件事" };
const kinds = { view: "观点", interest: "兴趣", plan: "未完成", done: "已放下或完成" };
const modes = {
  normal: "按当前话题查找", invited: "由她挑选话题", resume: "手动接着聊",
  paused: "跨对话记忆已关闭", safety: "安全优先，未使用人格或长期记忆", stop: "停止当前话题",
};
let state, config, busy = true, editing = false, tab = "profile", selectedTurn;
let pinned, timer, requestController, comparison;
const message = $("message");
const key = $("key");
const when = date => new Date(date).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
const current = () => state.turns.filter(t => t.session === state.session);
const profile = () => state.versions[state.version - 1].profile;

function add(parent, tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  parent.append(node);
  return node;
}
function button(parent, text, action, cls) {
  const node = add(parent, "button", text, cls);
  node.onclick = action;
  return node;
}
function notice(text = "") {
  $("notice").textContent = text;
  $("notice").hidden = !text;
}
function toast(text) {
  clearTimeout(timer);
  $("toast").textContent = text;
  $("toast").hidden = false;
  timer = setTimeout(() => { $("toast").hidden = true; }, 3300);
}
function connecting(show) {
  $("connect").hidden = !show;
  $("connection").setAttribute("aria-expanded", String(show));
  if (show) key.focus();
}
function connectionStatus() {
  const hasKey = !!key.value.trim() || config?.configured;
  $("keyState").textContent = hasKey ? "已填密钥" : "填写密钥";
  $("dot").classList.toggle("ready", hasKey);
  $("useKey").textContent = key.value.trim() || !config?.configured ? "使用密钥" : "使用本机配置";
}
function studio(show) {
  $("studio").hidden = !show;
  $("shade").hidden = !show || !narrow.matches;
  $("toggle").setAttribute("aria-expanded", String(show));
  document.querySelector("main").inert = narrow.matches && show;
  document.querySelector("header").inert = narrow.matches && show;
  if (narrow.matches && show) $("hideStudio").focus();
}
function switchTab(next) {
  tab = next;
  studio(true);
  for (const node of document.querySelectorAll("[data-tab]")) {
    const chosen = node.dataset.tab === next;
    node.setAttribute("aria-pressed", String(chosen));
    $(node.dataset.tab).hidden = !chosen;
  }
  $("panel").scrollTop = 0;
}
function lock(value) {
  busy = value;
  for (const node of document.querySelectorAll("#new,#retry,#send,#edit,#cancelEdit,#save,#versions button,#enable,#entries button,#reset,#quickTune,#suggest button,#fields textarea,#fields select")) {
    node.disabled = value;
  }
  message.readOnly = value;
  key.readOnly = value;
}
async function post(data, signal, onReviewed) {
  const response = await fetch("/lab-api", {
    method: "POST", headers: { "Content-Type": "application/json", Accept: onReviewed ? "application/x-ndjson" : "application/json" },
    body: JSON.stringify({ revision: state?.revision, ...data }), signal,
  });
  if (response.headers.get("content-type")?.startsWith("application/x-ndjson")) {
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let pending = "";
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) throw Error("未收到保存结果，请刷新确认。");
      const lines = (pending + chunk.value).split("\n");
      pending = lines.pop();
      for (const line of lines) {
        const event = JSON.parse(line);
        if (event.error) throw Error(event.error);
        if (event.data) return event.data;
        if (event.reply) onReviewed(event.reply);
      }
    }
  }
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "操作失败，请重试。");
  return result;
}
function describe(err) {
  return err.name === "AbortError" ? "已取消本次发送。" :
    err instanceof TypeError ? "暂时连不上本机服务，请重新打开启动器。" : err.message;
}
async function action(data, success) {
  if (busy) return;
  notice();
  lock(true);
  try {
    state = await post(data);
    if (data.action === "save" || data.action === "reset" || data.action === "version") editing = false;
    if (["new","reset"].includes(data.action)) {
      comparison = null;
      selectedTurn = null;
      message.value = "";
      resize();
    }
    if (!state.enabled || !state.active.some(item => item.id === pinned)) pinned = null;
    paint();
    if (success) toast(success);
    return true;
  } catch (err) {
    notice(describe(err));
    toast(describe(err));
    $("enable").checked = state.enabled;
    return false;
  } finally { lock(false); }
}

function showReply(parent, text, pending = false) {
  const row = add(parent, "div", undefined, "speech");
  const icon = add(row, "img");
  icon.src = "/logo.svg";
  icon.width = icon.height = 25;
  icon.alt = "Amara";
  add(row, "p", text, pending ? "pending" : "");
}
function renderChat(pending, retry = false) {
  const turns = current();
  const chat = $("chat");
  const empty = !pending && !turns.length;
  $("intro").hidden = !empty;
  $("welcome").textContent = state.session > 1 ?
    "第 " + state.session + " 段对话 · " + (state.enabled ? "还可以接着上回聊。" : "只看这段对话。") :
    "聊到一半也能调人格，随时重答上一句。";
  chat.hidden = empty;
  $("turnTools").hidden = !turns.length || !!pending;
  chat.replaceChildren();
  for (const turn of (retry ? turns.slice(0,-1) : turns)) {
    const box = add(chat, "article", undefined, "exchange");
    add(box, "p", turn.user, "mine");
    showReply(box, turn.reply);
    const changes = turn.skipped ? "记忆整理失败" : turn.changes.length ? turn.changes.length + " 处变化" : "查看本轮";
    const version = turn.mode === "safety" ? "安全优先" : "v" + turn.version;
    button(box, version + "  ·  " + changes + "  ›", () => {
      selectedTurn = turn.id;
      renderTrace();
      switchTab("trace");
    }, "meta");
    if (comparison?.id === turn.id) {
      const details = add(box, "details", undefined, "compare");
      add(details, "summary", "对照重答前的回复 · v" + comparison.version);
      add(details, "p", comparison.reply);
      add(details, "small", "仅本页对照，不参与后续对话。");
    }
  }
  if (pending) {
    add(chat, "p", pending, "mine");
    showReply(chat, "正在回复…", true);
    button(chat, "取消发送", () => requestController?.abort(), "meta").id = "stopSending";
  }
  $("scroll").scrollTop = empty ? 0 : $("scroll").scrollHeight;
}
function renderProfile(focusNotes = false) {
  $("version").textContent = (editing ? "正在调整 v" : "人格 v") + state.version;
  $("edit").hidden = editing;
  $("editActions").hidden = !editing;
  const fields = $("fields");
  fields.replaceChildren();
  for (const [name,label] of Object.entries(labels)) {
    const value = profile()[name];
    if (!editing && !value) continue;
    const group = add(fields, "div", undefined, "field");
    const title = add(group, "h4");
    if (editing) {
      const lab = add(title, "label", label);
      const el = add(group, name === "initiative" ? "select" : "textarea");
      el.id = lab.htmlFor = "field-" + name;
      if (name === "initiative") {
        for (const [key,text] of Object.entries(initiative)) add(el, "option", text).value = key;
      } else {
        el.rows = Math.min(8, Math.max(3, Math.ceil(value.length/19)+1));
        el.maxLength = 700;
        if (name === "notes") el.placeholder = "例如，跟我开玩笑时，不用紧跟着解释你在逗我。";
      }
      el.value = value;
    } else {
      title.textContent = label;
      add(group, "p", name === "initiative" ? initiative[value] : value, "data-text");
    }
  }
  const versions = $("versions");
  versions.replaceChildren();
  state.versions.forEach((v, i) => {
    const row = document.createElement("div");
    row.className = "row version-row";
    versions.prepend(row);
    const info = add(row, "div");
    add(info, "h4", "v" + (i+1) + (v.parent ? "  ·  从 v" + v.parent + " 调整" : "  ·  初始人格"));
    const changed = v.parent && Object.keys(labels).filter(k => v.profile[k] !== state.versions[v.parent-1].profile[k]);
    add(info, "p", when(v.at) + (changed ? " · " + changed.map(k => labels[k]).join("、") : ""), "subtle");
    if (i+1 === state.version) add(row, "span", "当前");
    else button(row, "切换", () => {
      if (!editing || confirm("放弃未保存的编辑，切换人格版本？")) action({ action:"version", version:i+1 }, "已切换到人格 v"+(i+1));
    }, "outline");
  });
  if (focusNotes) $("field-notes").focus();
}
function tune(quick) {
  if (!state || busy) return;
  switchTab("profile");
  if (!editing) {
    editing = true;
    renderProfile(quick);
  } else if (quick) $("field-notes").focus();
  const target = quick ? $("field-notes") : $("field-values");
  target.focus();
  if (quick) target.scrollIntoView({block:"center"});
}
function byEntry(id) {
  for (const t of state.turns) {
    const entry = t.changes.find(e => e.id === id);
    if (entry) return { entry, t };
  }
}
function record(parent, e, controls = false) {
  const card = add(parent, "article", undefined, "record");
  add(card, "h4", kinds[e.kind] + " · " + e.topic);
  add(card, "p", e.quote);
  const old = e.prior && byEntry(e.prior);
  if (old) add(card, "p", "此前　" + old.entry.quote, "subtle");
  if (e.reason) add(card, "p", (e.by === "user" ? "你补充的依据　" : "她给的依据　") + e.reason, "subtle");
  const source = byEntry(e.id);
  if (source) {
    const t = source.t;
    const details = add(card, "details");
    add(details, "summary", "第 " + t.session + " 段 · v" + t.version + " · " + when(t.at));
    add(details, "p", "你　" + t.user);
    add(details, "p", "Amara　" + t.reply);
  }
  if (controls) {
    const row = add(card, "div", undefined, "row");
    if (state.enabled) button(row, "接着聊", () => {
      pinned = e.id;
      if (!message.value.trim()) message.value = "接着聊聊「" + e.topic + "」吧。";
      if (narrow.matches) studio(false);
      showPin();
      resize();
      message.focus();
    });
    button(row, "停止调用", () => {
      if (confirm("从长期记忆中移除这条记录？历史对话和最近 15 轮中的原话会保留。")) {
        action({action:"archive",id:e.id},"已停止调用这条记录");
      }
    });
  }
}
function showPin() {
  $("memoryState").replaceChildren();
  const item = state.active.find(e => e.id === pinned);
  if (item) button($("memoryState"), "接续已选记录 ×", () => { pinned = null; showPin(); });
  else $("memoryState").textContent = state.enabled ? "跨对话记忆已开" : "只看当前对话";
}
function renderMemory() {
  $("enable").checked = state.enabled;
  $("modeNote").textContent = state.enabled ? "仅记录 Amara 说过的内容。展开来源可核对原话。" :
    "已暂停读写。试聊继续使用当前人格和本段最近 15 轮对话。";
  const container = $("entries");
  container.replaceChildren();
  for (const kind of ["view","interest","plan"]) {
    const group = add(container, "div", undefined, "divider");
    const items = state.active.filter(e => e.kind === kind);
    add(group, "h3", ({view:"她的观点",interest:"她感兴趣的事",plan:"还没做完的事"})[kind] + "  ·  " + items.length);
    if (!items.length) add(group, "p", "还没有记录。");
    items.forEach(e => record(group, e, true));
  }
}
function renderTrace() {
  const trace = $("trace");
  trace.replaceChildren();
  const turns = current();
  const turn = turns.find(t => t.id === selectedTurn) || turns.at(-1);
  if (!turn) return add(trace,"p","聊完第一轮，这里会显示当轮传给模型的记录和实际保存的变化。");
  const n = turns.indexOf(turn);
  add(trace,"h3","第 " + (n+1) + " 轮 · 人格 v" + turn.version);
  add(trace,"p",turn.user,"tracequote");
  add(trace,"p",modes[turn.mode] + " · 本段历史 " + turn.recent + " 轮","subtle");
  const used = add(trace,"div",undefined,"divider");
  add(used,"h3","本轮提供给模型的记录");
  if (!turn.used.length) add(used,"p","没有调用长期记录。");
  turn.used.forEach(id => {
    const source = byEntry(id);
    if (source) record(used,source.entry);
  });
  const changes = add(trace,"div",undefined,"divider");
  add(changes,"h3","本轮保存的变化");
  if (turn.skipped) add(changes,"p","记忆整理未完成。这次回复已保留，没有新增长期记录。");
  else if (!turn.changes.length) add(changes,"p","没有变化。");
  turn.changes.forEach(e => record(changes,e));
}
function paint() {
  $("badge").textContent = "人格 v" + state.version;
  showPin();
  renderChat();
  if (!editing) renderProfile();
  renderMemory();
  renderTrace();
}
function resize() {
  message.style.height = "";
  if (message.scrollHeight > message.clientHeight) message.style.height = message.scrollHeight + "px";
}
async function send(retry = false) {
  if (!state || busy) return;
  const last = current().at(-1);
  const user = retry ? last?.user : message.value.trim();
  if (!user) return message.focus();
  if (!config.configured && !key.value.trim()) {
    connecting(true);
    return notice("先在这里填写 DeepSeek API Key，消息会留在输入框。");
  }
  if (editing) {
    switchTab("profile");
    return toast("先保存或取消正在编辑的人格。");
  }
  notice();
  connecting(false);
  lock(true);
  requestController = new AbortController();
  renderChat(user, retry);
  const draft = message.value;
  if (!retry) { message.value = ""; resize(); }
  try {
    state = await post({
      action:"send", key:key.value.trim(), message:user, retry,
      pinned:retry ? undefined : pinned,
    }, requestController.signal, reply => {
      const text = $("chat").querySelector(".pending");
      text.textContent = reply;
      text.classList.remove("pending");
      $("stopSending").textContent = "正在整理记忆，尚未保存…";
      $("stopSending").disabled = true;
      $("scroll").scrollTop = $("scroll").scrollHeight;
    });
    if (retry) comparison = { id:state.turns.at(-1).id, version:last.version, reply:last.reply };
    pinned = null;
    selectedTurn = null;
    paint();
    if (state.turns.at(-1).skipped) toast("已收到回复，本轮记忆整理未完成。");
    if (tab === "trace") $("panel").scrollTop = 0;
  } catch (err) {
    notice(describe(err));
    if (/密钥|API Key/.test(err.message)) connecting(true);
    message.value = draft;
    resize();
    renderChat();
  } finally {
    requestController = null;
    lock(false);
    if ($("connect").hidden && !narrow.matches) message.focus();
  }
}
$("history").onclick = () => {
  if (!state) return;
  const past = $("pastContent");
  past.replaceChildren();
  const groups = new Map();
  for (const t of state.turns) {
    if (!groups.has(t.session)) groups.set(t.session, []);
    groups.get(t.session).push(t);
  }
  if (!groups.size) add(past,"p","还没有已保存的对话。");
  for (const [n, turns] of [...groups].reverse()) {
    const details = add(past,"details");
    add(details,"summary","第 "+n+" 段 · "+turns.length+" 轮 · "+turns[0].user.slice(0,32));
    for (const t of turns) {
      add(details,"p","你　"+t.user);
      add(details,"p","Amara v"+t.version+"　"+t.reply);
    }
  }
  $("past").showModal();
};
$("closePast").onclick = () => $("past").close();
$("connection").onclick = () => connecting($("connect").hidden);
$("hideConnect").onclick = () => connecting(false);
$("useKey").onclick = () => {
  if (!key.value.trim() && !config?.configured) return key.focus();
  notice();
  connecting(false);
  connectionStatus();
  message.focus();
};
key.oninput = connectionStatus;
key.onkeydown = e => { if (e.key === "Enter") $("useKey").click(); };
window.addEventListener("pagehide", () => { key.value = ""; connectionStatus(); });
$("toggle").onclick = () => studio($("studio").hidden);
$("hideStudio").onclick = $("shade").onclick = () => studio(false);
narrow.onchange = () => studio(!narrow.matches);
document.addEventListener("keydown", e => {
  if (e.key === "Escape" && narrow.matches && !$("past").open) studio(false);
});
document.querySelectorAll("[data-tab]").forEach(b => { b.onclick = () => switchTab(b.dataset.tab); });
document.querySelectorAll("#suggest button").forEach(b => {
  b.onclick = () => { message.value = b.textContent; resize(); message.focus(); };
});
$("badge").onclick = () => switchTab("profile");
$("quickTune").onclick = () => tune(true);
$("edit").onclick = () => tune(false);
$("cancelEdit").onclick = () => { editing = false; renderProfile(); $("panel").scrollTop = 0; };
$("save").onclick = async () => {
  const data = Object.fromEntries(Object.keys(labels).map(name => [name,$("field-"+name).value.trim()]));
  if (await action({ action:"save", profile:data }, "人格已保存，下一条消息或重答时生效")) {
    $("panel").scrollTop = 0;
    if (narrow.matches) studio(false);
  }
};
$("enable").onchange = () => action({action:"enable",enabled:$("enable").checked});
$("new").onclick = async () => {
  if (message.value.trim() && !confirm("新开一段对话会清空输入框，继续吗？")) return;
  pinned = null;
  if (await action({action:"new"}, "已打开新对话，历史仍保存在本机")) message.focus();
};
$("reset").onclick = async () => {
  if (!confirm("永久清空本机试聊的全部对话、记忆和人格版本，恢复初始人格？此操作无法撤销。")) return;
  if (await action({action:"reset", confirm:true}, "已清空本机试聊")) {
    key.value = "";
    connectionStatus();
    connecting(!config.configured);
    $("pastContent").replaceChildren();
    if (narrow.matches) studio(false);
  }
};
$("send").onclick = () => send();
$("retry").onclick = () => send(true);
message.oninput = () => { notice(); resize(); };
message.onkeydown = e => {
  if (e.key !== "Enter" || e.shiftKey || e.isComposing || e.keyCode === 229) return;
  e.preventDefault();
  send();
};
studio(!narrow.matches);
lock(true);
Promise.all([fetch("/config").then(r => r.json()),post({action:"read"})]).then(([settings,data]) => {
  state = data;
  config = settings;
  $("provider").textContent = config.model === "deepseek-flash" ? "DeepSeek Flash" : config.model;
  connectionStatus();
  paint();
  lock(false);
  connecting(!config.configured);
  if (config.configured) message.focus();
}).catch(err => notice(describe(err)));
