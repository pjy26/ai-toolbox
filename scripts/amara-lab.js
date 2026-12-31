"use strict";
const $ = id => document.getElementById(id);
const narrow = matchMedia("(max-width:950px)");
const labels = {
  anchor: "第一印象", identity: "自我认知", behavior: "话题选择",
  values: "价值判断", temperament: "脾气与缺点", interests: "好奇心与偏爱",
  closeness: "关系与分寸", voice: "说话方式", initiative: "主动聊旧话题", notes: "这次想调整什么",
};
const initiative = { natural: "重新打招呼时也可以接着聊", invited: "等我主动邀请或提到这件事" };
const choices = { initiative, behavior: { classic: "经典版", adaptive: "结合兴趣、计划和近期互动" } };
const moves = { listen:"先听你说", respond:"顺着你聊", develop:"深入一个想法", create:"动手做一点", explore:"探索新想法", reconsider:"带上改观的依据", reflect:"回顾自己的脉络", stop:"收住话题", stand:"保留判断", connect:"直接回应亲近" };
const causes = { narrative:"聊到她自己的脉络与变化", monologue:"接着自己的独白", distress:"先照顾当下的感受", invitation:"你请她挑话题", return:"打招呼时有未完的事", continuation:"你接住了上一个想法", topic:"跟随当前话题", boundary:"尊重叫停", pause:"打招呼时不另开话题", pressure:"没有新的改观依据", affection:"不拿真心话开玩笑" };
const strands = { story:"故事与结局", memory:"记忆与感官", design:"设计与原理", perspective:"不同视角" };
const kinds = { view: "观点", interest: "兴趣", plan: "未完成", shared: "共同记忆", done: "已放下或完成" };
const modes = {
  normal: "按当前话题查找", invited: "由她挑选话题", resume: "手动接着聊",
  paused: "跨对话记忆已关闭", safety: "安全优先，未使用人格或长期记忆", stop: "停止当前话题",
};
const thinkingModuleNames = {
  memory: "① 记忆联想",
  psychology: "② 心理推测",
  emotion: "③ 情绪生成",
  persona: "④ 人格观点",
  association: "⑤ 自由联想",
};
const thinkingReasons = {
  full_reflection: "按需并行分析",
  topic_discussion: "观点讨论（跳过心理模块）",
  light_casual: "轻度闲聊（跳过心理与观点）",
  factual_lookup: "事实记忆查询（仅记忆模块）",
  pinned_memory_only: "指定记忆接续（仅记忆模块）",
  simple_phatic: "简单对话（跳过全部分析）",
  utility_task: "直接任务（跳过全部分析）",
  user_opt_out: "收住话题（跳过全部分析）",
  user_holding_floor: "对方未说完（跳过全部分析）",
  safety_priority: "安全优先（跳过全部分析）",
  memory_disabled: "已关闭记忆",
  ephemeral_mode: "无痕模式",
  no_candidate_memories: "本轮未选中记忆",
  thinking_disabled: "已关闭分析模块",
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
  if (next === "projects") {
    $("projectTime").value = "0";
    refreshProjects();
  }
  for (const node of document.querySelectorAll("[data-tab]")) {
    const chosen = node.dataset.tab === next;
    node.setAttribute("aria-pressed", String(chosen));
    $(node.dataset.tab).hidden = !chosen;
  }
  $("panel").scrollTop = 0;
}
function lock(value) {
  busy = value;
  if (busy) showExpressions(false);
  $("pickExpression").disabled = $("removeSticker").disabled = value;
  $("parts").disabled = $("inspect").disabled = $("advance").disabled = value;
  for (const node of document.querySelectorAll("#writeNarrative,#writeMonologue,#new,#retry,#send,#edit,#cancelEdit,#save,#versions button,#enable,#entries button,#reset,#quickTune,#suggest button,#fields textarea,#fields select")) {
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
        if (event.reply) onReviewed(event.reply, event.cue, event.sticker);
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
      pickMamo(null);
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

function stickerMeta(id) {
  return id && config?.stickers ? config.stickers[id] : null;
}
function appendSticker(parent, sticker, mine = false) {
  const meta = stickerMeta(sticker);
  if (!meta) return;
  const img = add(parent, "img", undefined, "reply-sticker");
  img.src = meta.url;
  img.alt = meta.label?.zh || sticker;
  img.title = meta.label?.zh || sticker;
  img.width = img.height = 124;
  img.loading = "lazy";
  img.decoding = "async";
  img.draggable = false;
  if (mine) {
    img.classList.add("mine-sticker");
    img.dataset.userSticker = sticker;
  } else img.dataset.replySticker = sticker;
}
let selectedMamo = null;
function draftText() {
  return [message.value.trim(), selectedMamo?.caption].filter(Boolean).join("\n");
}
function showMine(parent, text) {
  const last = text.slice(text.lastIndexOf("\n") + 1);
  const item = config.mamo.find(m => m.caption === last);
  if (!item) return add(parent, "p", text, "mine");
  const body = text.slice(0, -last.length).trimEnd();
  if (body) add(parent, "p", body, "mine");
  appendSticker(parent, item.id, true);
}
function showExpressions(open) {
  $("expressions").hidden = !open;
  $("pickExpression").setAttribute("aria-expanded", String(open));
}
function pickMamo(item) {
  selectedMamo = item;
  const preview = $("removeSticker");
  preview.hidden = !item;
  preview.replaceChildren();
  if (item) {
    const meta = stickerMeta(item.id);
    const image = add(preview, "img");
    image.src = meta.url;
    image.alt = "";
    preview.append("Mamo · " + meta.label.zh + "　×");
  }
  $("rehearsal").hidden = true;
  showExpressions(false);
}
function setupExpressions() {
  const toggle = $("pickExpression");
  toggle.onclick = () => {
    showExpressions($("expressions").hidden);
    if (!$("expressions").hidden) $("expressions").querySelector("button")?.focus({ preventScroll: true });
  };
  $("removeSticker").onclick = () => pickMamo(null);
  for (const item of config.mamo) {
    const node = button($("mamoOptions"), "", () => { pickMamo(item); toggle.focus(); });
    const img = add(node, "img");
    const meta = stickerMeta(item.id);
    img.src = meta.url;
    img.alt = node.title = "Mamo · " + meta.label.zh;
  }
  for (const emoji of config.emoji) {
    button($("emojiOptions"), emoji, event => {
      const { selectionStart: start, selectionEnd: end } = message;
      if (message.value.length - (end - start) + emoji.length > message.maxLength) return toast("剩余字数不足");
      message.setRangeText(emoji, start, end, "end");
      message.dispatchEvent(new Event("input"));
      if (event.detail && matchMedia("(pointer: fine)").matches) message.focus({ preventScroll: true });
    });
  }
  const outside = e => {
    if (e.type === "focusin" && e.target === message) return;
    if (!toggle.contains(e.target) && !$("expressions").contains(e.target)) showExpressions(false);
  };
  document.addEventListener("pointerdown", outside);
  document.addEventListener("focusin", outside);
  document.addEventListener("keydown", e => {
    if ($("expressions").hidden) return;
    if (e.key === "Escape") { showExpressions(false); toggle.focus(); }
    else if (e.target === message) showExpressions(false);
  });
}
function fillReply(node, text, cue) {
  node.replaceChildren();
  if (cue) add(node, "span", cue, "reply-cue");
  node.append(text);
}
function showReply(parent, text, cue, pending = false, sticker = undefined) {
  const row = add(parent, "div", undefined, "speech");
  const icon = add(row, "img");
  icon.src = "/logo.svg";
  icon.width = icon.height = 25;
  icon.alt = "Amavey";
  const body = add(row, "div", undefined, "speech-body");
  fillReply(add(body, "p", undefined, pending ? "pending" : ""), text, cue);
  if (!pending && sticker) appendSticker(body, sticker);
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
    showMine(box, turn.user);
    showReply(box, turn.reply, turn.cue, false, turn.sticker);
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
      fillReply(add(details, "p"), comparison.reply, comparison.cue);
      if (comparison.sticker) appendSticker(details, comparison.sticker);
      add(details, "small", "仅本页对照，不参与后续对话。");
    }
  }
  if (pending) {
    showMine(chat, pending);
    showReply(chat, "正在回复…", undefined, true);
    button(chat, "取消发送", () => requestController?.abort(), "meta").id = "stopSending";
  }
  $("scroll").scrollTop = empty ? 0 : $("scroll").scrollHeight;
}
const levels = [
  ["curiosity","好奇心","#557b94"], ["expression","表达欲","#b5724c"],
  ["creativity","创作欲","#7c789e"], ["mood","情绪","#588674"],
];
const tone = { bright:"轻快", quiet:"沉静", steady:"平和" };
const focusLabels = { rest:"休息", observe:"观察", compose:"创作", express:"表达" };
Object.assign(causes, { holding:"对方还在讲，简短接住，不追问", sharing:"回应刚分享的细节，不转话题", project:"你问到了她的个人创作" });
function showLevels(parent, data) {
  const grid = add(parent,"div",undefined,"levels");
  for (const [field,name,color] of levels) {
    const item = add(grid,"div");
    const label = add(item,"label",name);
    add(label,"span",String(data[field]));
    const bar = add(item,"progress");
    bar.max = 100; bar.value = data[field];
    bar.setAttribute("aria-label",name);
    bar.style.setProperty("--fill",color);
  }
}
async function refreshInner() {
  const card = $("inner");
  card.hidden = !state || editing || profile().behavior !== "adaptive";
  if (card.hidden) return;
  const revision = state.revision;
  try {
    const data = await post({ action:"inner" });
    if (state.revision !== revision || editing) return;
    card.replaceChildren();
    const head = add(card,"div",undefined,"row");
    add(head,"h4",tone[data.tone] + " · 倾向" + focusLabels[data.focus]);
    add(head,"small",new Date(data.tick * 900000).toLocaleTimeString("zh-CN",{ hour:"2-digit",minute:"2-digit" }));
    showLevels(card,data);
    add(card,"small","每 15 分钟变化一次。你在讲时，她会先听。");
  } catch { card.hidden = true; }
}
function savePage(collection, page, number, label, ink) {
  const canvas = document.createElement("canvas");
  canvas.width = 1080; canvas.height = 1200;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = page.paper;
  ctx.fillRect(0,0,1080,1200);
  ctx.fillStyle = ink;
  ctx.font = "italic 40px Georgia, serif";
  ctx.fillText("Amavey    /    0" + number,84,124);
  ctx.font = "32px 'Microsoft YaHei', sans-serif";
  ctx.textAlign = "right";
  ctx.fillText(collection.title + "   ·   " + label,996,124);
  ctx.textAlign = "left";
  ctx.font = "64px SimSun, serif";
  ctx.fillText(page.title,84,375);
  ctx.font = "46px SimSun, serif";
  // Balance the remaining lines, giving a nearby punctuation break priority.
  let rest = page.edit?.text ?? page.draft;
  for (let y = 535; rest; y += 94) {
    const rows = Math.ceil(ctx.measureText(rest).width / 900);
    let end = Math.ceil(rest.length / rows);
    if (rows > 1) {
      for (const n of [end, end-1, end+1, end-2, end+2, end-3, end+3]) {
        if (/[，。？！、」]/.test(rest[n-1]) && ctx.measureText(rest.slice(0,n)).width <= 900) {
          end = n; break;
        }
      }
      if (/[，。？！、」]/.test(rest[end])) end--;
    }
    ctx.fillText(rest.slice(0,end),84,y,910);
    rest = rest.slice(end);
  }
  ctx.fillRect(84,1080,912,2);
  const link = document.createElement("a");
  link.href = canvas.toDataURL();
  link.download = "Amavey-" + collection.title + "-" + page.title + "-" + label + ".png";
  link.click();
}

function showPage(parent, collection, page, i, preview) {
  const label = page.final ? "定稿" : page.edit ? "改稿" : "初稿";
  const card = add(parent, "article", undefined, "projectCard");
  card.style.backgroundColor = page.paper;
  // Until typesetting is finished, show a readable proof in neutral ink.
  const ink = page.final?.ink ?? (parseInt(page.paper.slice(1,3),16) < 128 ? "#f6f3ea" : "#102336");
  card.style.color = ink;
  const header = add(card, "div", undefined, "row");
  add(header,"strong",page.title);
  add(header,"span","0" + (i+1) + " / 03");
  add(card,"blockquote",page.edit?.text ?? page.draft);
  const footer = add(card,"div",undefined,"row");
  add(footer,"span","Amavey");
  add(footer,"small",collection.title + " · " + (preview ? "预演" : "") + label);
  const tools = add(parent,"div",undefined,"row projectTools");
  add(tools,"small",preview ? "模拟进度，未写入存档" : when(page.final?.at ?? page.edit?.at ?? page.started));
  if (!preview) button(tools,"保存图卡",() => savePage(collection,page,i+1,label,ink),"outline");
  if (!page.edit) return;
  const notes = add(parent,"details");
  add(notes,"summary","对照初稿与修改");
  add(notes,"p","初稿　" + page.draft);
  add(notes,"p",page.edit.note);
  if (page.final) add(notes,"p",page.final.note + " 字色 " + page.final.ink + "，底色 " + page.paper + "。");
}

let projectRequestId = 0;
async function refreshProjects(quiet = false) {
  const id = ++projectRequestId;
  const root = $("projectContent");
  const days = Number($("projectTime").value);
  if (!quiet) root.textContent = "正在读取…";
  try {
    const data = await post({ action:"projects", days });
    if (id !== projectRequestId) return;
    const narrativeBox = $("narratives");
    const chapters = data.narratives ?? [];
    const narrativeKey = String(chapters[0]?.tick) + ":" + String(data.arc?.completedSets) + ":" + String(data.arc?.currentPage);
    if (!quiet || narrativeBox.dataset.latest !== narrativeKey) {
      narrativeBox.dataset.latest = narrativeKey;
      narrativeBox.replaceChildren();
      if (data.arc) {
        add(narrativeBox, "p", "已完成 " + data.arc.completedSets + " 组公开练习 · 正在写《" + data.arc.currentTitle + "》" + (data.arc.recentShift ? " · " + data.arc.recentShift : ""), "subtle");
      }
      for (const [i, ch] of chapters.entries()) {
        const row = add(narrativeBox, "details", undefined, "record");
        row.open = i === 0;
        add(row, "summary", ch.era + " · " + when(ch.at));
        add(row, "p", "主线　" + ch.thread);
        add(row, "blockquote", ch.shift);
        add(row, "p", "还没想透　" + ch.openQuestion, "subtle");
      }
      if (!chapters.length) add(narrativeBox, "p", "我还没有写下第一段公开阶段自述。", "subtle");
    }
    const journal = $("monologues");
    if (!quiet || journal.dataset.latest !== String(data.monologues[0]?.tick)) {
      journal.dataset.latest = String(data.monologues[0]?.tick);
      journal.replaceChildren();
      for (const [i,m] of data.monologues.entries()) {
        const row = add(journal, "details", undefined, "record");
        row.open = i === 0;
        add(row, "summary", "《" + m.title + "》 · " + when(m.at));
        add(row, "p", m.question);
        add(row, "blockquote", m.reply);
      }
      if (!data.monologues.length) add(journal, "p", "我还没有写下第一段独白。", "subtle");
    }
    if (quiet && root.dataset.tick === String(data.tick) && root.dataset.days === String(days)) return;
    root.dataset.tick = data.tick;
    root.dataset.days = days;
    root.replaceChildren();
    if (days) add(root,"p","模拟 " + days + " 天后的进度，不会覆盖当前作品或带入聊天。","projectPreview");
    const c = data.current;
    add(root,"h4",c.title);
    add(root,"p",c.aim);
    add(root,"p",c.study?.note ?? c.reason,"projectReason");
    const plan = add(root,"div",undefined,"projectSteps");
    for (const [i,step] of c.plan.entries()) {
      const page = c.pages[i];
      const row = add(plan,"div",undefined,page && !page.final ? "row working" : "row");
      add(row,"span","0" + (i+1));
      add(row,"span",step.title);
      add(row,"span",page?.final ? "已定稿" : page?.edit ? "待排版" : page ? "修改中" : "还没开始");
    }
    add(root,"p","下一步　" + data.next,"subtle");
    const bar = add(root,"progress");
    bar.max = 100; bar.value = data.percent;
    bar.setAttribute("aria-label","下一步的进度");
    for (let i = c.pages.length-1; i >= 0; i--) showPage(root,c,c.pages[i],i,days);
    if (data.archive.length) add(root,"h3","已完成的作品","projectHistory");
    for (const book of data.archive) {
      const details = add(root,"details");
      add(details,"summary","《" + book.title + "》 · " + (days ? "模拟 " : "") + when(book.finished));
      add(details,"p",book.aim);
      if (book.study) add(details,"p",book.study.note);
      book.pages.forEach((page,i) => showPage(details,book,page,i,days));
    }
  } catch (err) {
    if (id !== projectRequestId) return;
    delete root.dataset.tick;
    root.textContent = describe(err);
    button(root,"重试",() => refreshProjects(),"outline");
  }
}
$("projectTime").onchange = () => refreshProjects();
$("writeNarrative").onclick = async () => {
  if (busy) return;
  if (!key.value.trim() && !config?.configured) return connecting(true);
  $("writeNarrative").textContent = "正在梳理阶段自述…";
  try {
    if (await action({ action: "narrative", key: key.value.trim() }, "阶段自述已写好")) {
      $("projectTime").value = "0";
      await refreshProjects();
    }
  } finally { $("writeNarrative").textContent = "写一段阶段自述"; }
};
$("writeMonologue").onclick = async () => {
  if (busy) return;
  if (!key.value.trim() && !config?.configured) return connecting(true);
  $("writeMonologue").textContent = "正在自问自答…";
  try {
    if (await action({ action: "monologue", key: key.value.trim() }, "独白已写好")) {
      $("projectTime").value = "0";
      await refreshProjects();
    }
  } finally { $("writeMonologue").textContent = "写一段独白"; }
};

function refreshStudio() {
  if (document.hidden || busy) return;
  refreshInner();
  if (tab === "projects" && $("projectTime").value === "0") refreshProjects(true);
}
setInterval(refreshStudio, 60000);
document.addEventListener("visibilitychange", refreshStudio);
function renderProfile(focusNotes = false) {
  refreshInner();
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
      const el = add(group, choices[name] ? "select" : "textarea");
      el.id = lab.htmlFor = "field-" + name;
      if (choices[name]) {
        for (const [key,text] of Object.entries(choices[name])) add(el, "option", text).value = key;
      } else {
        el.rows = Math.min(8, Math.max(3, Math.ceil(value.length/19)+1));
        el.maxLength = 700;
        if (name === "notes") el.placeholder = "例如，跟我开玩笑时，不用紧跟着解释你在逗我。";
      }
      el.value = value;
    } else {
      title.textContent = label;
      add(group, "p", choices[name]?.[value] ?? value, "data-text");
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
function judgment(e) {
  return e.principle || state.criteria?.[e.criterion];
}
function record(parent, e, controls = false) {
  const card = add(parent, "article", undefined, "record");
  add(card, "h4", kinds[e.kind] + " · " + e.topic);
  add(card, "p", e.recollection ?? state.active.find(item => item.id === e.id)?.recollection ?? e.quote);
  if (Array.isArray(e.trail) && e.trail.length > 1) {
    const chain = add(card, "details");
    add(chain, "summary", "看法演变轨迹（共 " + (e.trail.length + 1) + " 版）");
    [...e.trail].reverse().forEach((step, idx) => {
      add(chain, "p", (idx + 1) + ". " + step.quote + (step.reason ? "（依据：" + step.reason + "）" : ""), "subtle");
    });
  } else {
    const old = e.prior && byEntry(e.prior);
    if (old) add(card, "p", "此前　" + old.entry.quote, "subtle");
  }
  if (e.reason) add(card, "p", (e.by === "user" ? "你补充的依据　" : "我注意到的细节　") + e.reason, "subtle");
  if (judgment(e)) add(card, "p", "判断角度　" + judgment(e), "subtle");
  const source = byEntry(e.id);
  if (source) {
    const t = source.t;
    const details = add(card, "details");
    add(details, "summary", "第 " + t.session + " 段 · v" + t.version + " · " + when(t.at));
    add(details, "p", "你　" + t.user);
    add(details, "p", "Amavey　" + t.reply);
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
  $("modeNote").textContent = state.enabled ? "我把自己的想法和我们的共同记忆分开保存。展开来源可核对原话。" :
    "已暂停读写。试聊继续使用当前人格和本段最近 15 轮对话。";
  const container = $("entries");
  container.replaceChildren();
  for (const kind of ["view","interest","plan","shared"]) {
    const group = add(container, "div", undefined, "divider");
    const items = state.active.filter(e => e.kind === kind);
    add(group, "h3", ({view:"我的观点",interest:"我感兴趣的事",plan:"我还没做完的事",shared:"我记得的我们"})[kind] + "  ·  " + items.length);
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
  if (turn.sticker) {
    const meta = stickerMeta(turn.sticker);
    add(trace, "p", "本轮表情包 · " + (meta?.label?.zh ? meta.label.zh + " (" + turn.sticker + ")" : turn.sticker), "subtle");
  }
  if (turn.dialogue) add(trace,"p",dialogueNote(turn.dialogue),"subtle");
  if (turn.thinking) {
    const tBox = add(trace, "div", undefined, "divider");
    add(tBox, "h3", "内部思考素材（5 × Flash → ⑥ Pro 自主表达）");
    add(
      tBox,
      "p",
      (thinkingReasons[turn.thinking.planReason] ?? turn.thinking.planReason) +
        " · 分析 " + turn.thinking.model +
        "（" + turn.thinking.totalDurationMs + " ms）→ 表达 " + turn.thinking.expressionModel,
      "subtle",
    );
    for (const mod of turn.thinking.modules || []) {
      const card = add(tBox, "article", undefined, "record");
      const statusText = mod.status === "ok"
        ? "产出 " + mod.items.length + " 条 · " + mod.durationMs + " ms"
        : mod.status === "empty"
          ? "空结果 · " + mod.durationMs + " ms"
          : mod.status === "skipped"
            ? "已跳过（" + (thinkingReasons[mod.skipReason] ?? mod.skipReason ?? "简单对话") + "）"
            : mod.status === "timeout"
              ? "超时静默留空 · " + mod.durationMs + " ms"
              : "异常静默留空 · " + mod.durationMs + " ms";
      const head = add(card, "div", undefined, "row");
      add(head, "h4", thinkingModuleNames[mod.module] ?? mod.module);
      add(head, "small", statusText);
      if (mod.items?.length) {
        mod.items.forEach(item => add(card, "p", "• " + item));
      }
    }
  }
  if (turn.decision) {
    const { action, cause } = turn.decision;
    const card = add(trace, "article", undefined, "record");
    add(card, "h4", [moves[action.move], strands[action.strand]].filter(Boolean).join(" · "));
    add(card, "p", causes[cause], "subtle");
    if (turn.project) add(card, "p", turn.project);
    if (turn.monologue) {
      add(card, "p", turn.monologue.question);
      add(card, "blockquote", turn.monologue.reply);
    }
    if (turn.narrative) {
      if (turn.narrative.public?.chapter) {
        add(card, "p", "公开自述　" + turn.narrative.public.chapter.era);
        add(card, "blockquote", turn.narrative.public.chapter.shift);
      } else if (turn.narrative.public?.arc) {
        add(card, "p", "公开脉络　已完成 " + turn.narrative.public.arc.completedSets + " 组 · 正在写《" + turn.narrative.public.arc.currentTitle + "》", "subtle");
      }
      if (turn.narrative.private?.revisions?.length) {
        turn.narrative.private.revisions.forEach(r =>
          add(card, "p", "私聊改观　" + r.topic + "：" + (r.started ?? r.earlier ?? "此前") + " → " + r.now, "subtle"));
      }
    }
    if (turn.inner) showLevels(card,turn.inner);
  }
  const used = add(trace,"div",undefined,"divider");
  add(used,"h3","本轮提供给模型的记录");
  const analogy = turn.analogy && byEntry(turn.analogy);
  if (analogy) add(used,"p","仅参考判断角度　" + judgment(analogy.entry));
  if (!turn.used.length && !analogy) add(used,"p","没有调用长期记录。");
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
  $("rehearsal").hidden = true;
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
  $("rehearsal").hidden = true;
  const last = current().at(-1);
  const user = retry ? last?.user : draftText();
  if (!user) return message.focus();
  if (user.length > message.maxLength) return notice("消息太长，请缩短文字或移除贴纸。");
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
  const sticker = selectedMamo;
  if (!retry) { message.value = ""; pickMamo(null); resize(); }
  try {
    state = await post({
      action:"send", key:key.value.trim(), message:user, retry,
      pinned:retry ? undefined : pinned,
    }, requestController.signal, (reply, cue, sticker) => {
      const text = $("chat").querySelector(".pending");
      fillReply(text, reply, cue);
      text.classList.remove("pending");
      if (sticker && text.parentElement) appendSticker(text.parentElement, sticker);
      $("stopSending").textContent = "正在整理记忆，尚未保存…";
      $("stopSending").disabled = true;
      $("scroll").scrollTop = $("scroll").scrollHeight;
    });
    if (retry) comparison = { id:state.turns.at(-1).id, version:last.version, reply:last.reply, cue:last.cue, sticker:last.sticker };
    pinned = null;
    selectedTurn = null;
    paint();
    if (state.turns.at(-1).skipped) toast("已收到回复，本轮记忆整理未完成。");
    if (tab === "trace") $("panel").scrollTop = 0;
  } catch (err) {
    notice(describe(err));
    if (/密钥|API Key/.test(err.message)) connecting(true);
    message.value = draft;
    pickMamo(sticker);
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
      const stickerNote = t.sticker ? " [表情：" + (stickerMeta(t.sticker)?.label?.zh || t.sticker) + "]" : "";
      add(details,"p","Amavey v"+t.version+"　"+t.reply+stickerNote);
    }
  }
  $("past").showModal();
};
$("closePast").onclick = () => $("past").close();
function dialogueNote(plan) {
  const reason = {
    listen:"让对方讲，简短回应细节。", space:"干脆收住，不继续打听。",
    carry:"对方话短但人还在场，大方把话头接活。",
    detail:"回应一个具体细节，可以自然接梗或关心。", contrast:"接住话里的反差，不替对方下结论。",
    taste:"可以顺带说一点自己的偏好，话题留给对方。", answer:"说清自己的看法，别把问题抛回去。",
    open:"可以自然开场，最多问一件事。", invited:"应邀提一个问题，等对方回答。",
    clarify:"任务缺少必要材料时，只确认这一件事。",
    content:"按要求保留作品或题目中的问句。",
  }[plan.style];
  const rest = plan.quiet ? "对方说过不想被问，给对方留点空间。"
    : plan.recent && !["invited","content"].includes(plan.style) ? "最近问过了，不连续追问。" : "";
  return rest + reason;
}
const dialogueForm = $("dialogueForm");
let checkId = 0;
function clearCheck() {
  checkId++;
  $("replyCheck").hidden = true;
  $("replyCheck").replaceChildren();
}
$("tryDialogue").onclick = () => $("dialogueLab").showModal();
$("closeDialogue").onclick = () => $("dialogueLab").close();
$("dialogueLab").onclose = () => dialogueForm.reset();
dialogueForm.oninput = dialogueForm.onreset = clearCheck;
dialogueForm.onsubmit = async event => {
  event.preventDefault();
  const id = ++checkId;
  const result = $("replyCheck");
  const candidate = $("draftLine").value.trim();
  try {
    const data = await post({ action:"dialogue", previous:$("priorLine").value, message:$("yourLine").value, candidate });
    if (checkId !== id) return;
    result.replaceChildren();
    if (data.safety) add(result,"p","安全回应优先，跳过日常接话检查。");
    else {
      add(result,"strong",data.reply === candidate ? "保留原回复" : "调整后的回复");
      fillReply(add(result,"p"),data.reply,data.cue);
      add(result,"div",dialogueNote(data.dialogue));
    }
  } catch (err) {
    if (checkId !== id) return;
    result.textContent = describe(err);
  }
  result.hidden = false;
  result.scrollIntoView({block:"nearest"});
};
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
  b.onclick = () => { $("rehearsal").hidden = true; message.value = b.textContent; resize(); message.focus(); };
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
  if (draftText() && !confirm("新开一段对话会清空输入框，继续吗？")) return;
  pinned = null;
  if (await action({action:"new"}, "已打开新对话，历史仍保存在本机")) message.focus();
};
$("reset").onclick = async () => {
  if (!confirm("永久清空本机试聊的全部对话、记忆和人格版本，恢复初始人格？个人作品单独保留。此操作无法撤销。")) return;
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
async function inspect() {
  if (!state || busy) return;
  if (!draftText()) { message.focus(); return notice("输入一句话就能预演，无需密钥。"); }
  if (draftText().length > message.maxLength) return notice("消息太长，请缩短文字或移除贴纸。");
  if (editing) return toast("先保存或取消正在编辑的人格。");
  notice();
  lock(true);
  try {
    const offset = $("advance").value;
    const data = await post({ action:"inspect", message:draftText(), pinned,
      ...(offset.endsWith("h") ? { hours:parseInt(offset, 10) } : { days:Number(offset) }) });
    const { action:choice, cause } = data.decision ?? {};
    const result = $("previewResult");
    result.replaceChildren();
    const phase = { notice:"观察", try:"试做", challenge:"找反例" }[choice?.phase];
    add(result,"p",choice ? [moves[choice.move], causes[cause], phase].filter(Boolean).join(" · ") : modes[data.mode]);
    if (data.thinkingPlan) {
      const active = (data.thinkingPlan.run || []).map(id => thinkingModuleNames[id] ?? id);
      const summary = active.length
        ? "将并行运行：" + active.join("、")
        : "全部跳过，直接由 Pro 表达";
      add(result, "p", (thinkingReasons[data.thinkingPlan.reason] ?? data.thinkingPlan.reason) + " · " + summary, "subtle");
    }
    if (data.clock) {
      const minutes = data.clock.相隔分钟;
      const gap = minutes == null ? "" : minutes >= 1440 ? "间隔 " + Math.floor(minutes / 1440) + " 天"
        : minutes >= 60 ? "间隔 " + Math.floor(minutes / 60) + " 小时" : "间隔 " + minutes + " 分钟";
      const flow = data.clock.对话 ? "另起话题" : data.clock.接续 ? "接回之前的对话" : "";
      add(result, "p", [data.clock.当前当地时间, gap, flow, "带入 " + data.recent + " 轮原话"].filter(Boolean).join(" · "), "subtle");
    }
    if (data.dialogue) add(result,"p",dialogueNote(data.dialogue),"subtle");
    if (data.idea) add(result,"p",data.idea);
    if (data.topics.length) add(result,"p","可参考的记录　" + data.topics.join("、"));
    if (data.inner) showLevels(result,data.inner);
    connecting(false);
    $("rehearsal").hidden = false;
  } catch (err) { notice(describe(err)); }
  finally { lock(false); }
}
$("inspect").onclick = () => { $("advance").value = "0"; inspect(); };
$("dismissPreview").onclick = () => { $("rehearsal").hidden = true; };
$("advance").onchange = inspect;
message.oninput = () => { $("rehearsal").hidden = true; notice(); resize(); };
$("parts").onclick = () => {
  const active = $("partsNote").hidden;
  $("partsNote").hidden = !active;
  $("parts").setAttribute("aria-pressed", String(active));
  document.querySelector(".hint").textContent = active ? "Enter 继续写" : "Enter 发送 · Shift + Enter 换行";
  message.focus();
};
message.onkeydown = e => {
  if (!$("partsNote").hidden || e.key !== "Enter" || e.shiftKey || e.isComposing || e.keyCode === 229) return;
  e.preventDefault();
  send();
};
studio(!narrow.matches);
lock(true);
Promise.all([fetch("/config").then(r => r.json()),post({action:"read"})]).then(([settings,data]) => {
  state = data;
  config = settings;
  setupExpressions();
  const flashLabel = config.model === "deepseek-flash" ? "DeepSeek Flash" : config.model;
  const proLabel = config.expressionModel === "deepseek-v4-pro" ? "DeepSeek Pro" : config.expressionModel;
  $("provider").textContent = proLabel ? `${flashLabel} ×5 → ${proLabel}` : flashLabel;
  connectionStatus();
  paint();
  lock(false);
  connecting(!config.configured);
  if (config.configured) message.focus();
}).catch(err => notice(describe(err)));
