"use strict";

/* ============================================================
 * 通用工具
 * ============================================================ */
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

function toast(msg) {
  const el = $("#toast");
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(el._t);
  el._t = setTimeout(() => el.classList.remove("show"), 2600);
}

function esc(s) {
  return String(s ?? "")
    .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

function pad2(n) { return String(n).padStart(2, "0"); }
function fmtDate(d) { const x = new Date(d); return `${x.getFullYear()}-${pad2(x.getMonth() + 1)}-${pad2(x.getDate())}`; }
function todayStr() { return fmtDate(new Date()); }
function fmtCN(d) { const x = new Date(d); return `${x.getMonth() + 1}月${x.getDate()}日 周${"日一二三四五六"[x.getDay()]}`; }

async function api(url, options = {}) {
  const opts = { headers: { "Content-Type": "application/json" }, ...options };
  if (opts.body && typeof opts.body !== "string") opts.body = JSON.stringify(opts.body);
  const res = await fetch(url, opts);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `请求失败（${res.status}）`);
  return data;
}

function debounce(fn, wait = 250) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), wait); }; }

function renderMarkdown(src) {
  const text = String(src ?? "");
  if (!text.trim()) return '<p class="empty-hint">写下的内容会在这里实时预览。</p>';
  const lines = text.split("\n");
  const out = [];
  let listBuf = null, codeBuf = [], quoteBuf = [];
  const flushList = () => { if (!listBuf) return; out.push(`<${listBuf.type}>${listBuf.items.map(i => `<li>${i}</li>`).join("")}</${listBuf.type}>`); listBuf = null; };
  const flushCode = () => { if (!codeBuf.length) return; out.push(`<pre><code>${codeBuf.map(esc).join("\n")}</code></pre>`); codeBuf = []; };
  const flushQuote = () => { if (!quoteBuf.length) return; out.push(`<blockquote>${quoteBuf.map(inline).join("<br>")}</blockquote>`); quoteBuf = []; };
  function inline(s) {
    let r = esc(s);
    r = r.replace(/`([^`]+)`/g, "<code>$1</code>");
    r = r.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    r = r.replace(/\*([^*]+)\*/g, "<em>$1</em>");
    r = r.replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
    return r;
  }
  for (const raw of lines) {
    const line = raw.replace(/\r$/, "");
    if (line.trim().startsWith("```")) { flushList(); flushQuote(); if (codeBuf.length) flushCode(); continue; }
    if (codeBuf.length) { codeBuf.push(line); continue; }
    if (/^>\s?/.test(line)) { flushList(); quoteBuf.push(line.replace(/^>\s?/, "")); continue; }
    if (/^\s*[-*]\s+/.test(line)) { flushQuote(); listBuf = listBuf || { type: "ul", items: [] }; listBuf.items.push(inline(line.replace(/^\s*[-*]\s+/, ""))); continue; }
    if (/^\s*\d+[.、]\s+/.test(line)) { flushQuote(); listBuf = listBuf || { type: "ol", items: [] }; listBuf.items.push(inline(line.replace(/^\s*\d+[.、]\s+/, ""))); continue; }
    flushList(); flushQuote();
    if (!line.trim()) continue;
    const m = line.match(/^(#{1,3})\s+(.*)$/);
    if (m) out.push(`<h${m[1].length}>${inline(m[2])}</h${m[1].length}>`);
    else out.push(`<p>${inline(line)}</p>`);
  }
  flushList(); flushQuote(); flushCode();
  return out.join("") || '<p class="empty-hint">写下的内容会在这里实时预览。</p>';
}

/* ============================================================
 * 心情 / 主题
 * ============================================================ */
const MOODS = [
  { id: "happy", emoji: "😊", label: "开心" },
  { id: "calm", emoji: "🌿", label: "平静" },
  { id: "sad", emoji: "😢", label: "难过" },
  { id: "angry", emoji: "😠", label: "生气" },
  { id: "anxious", emoji: "😰", label: "焦虑" },
  { id: "love", emoji: "💗", label: "浪漫" },
  { id: "tired", emoji: "😪", label: "疲惫" },
  { id: "energy", emoji: "⚡", label: "元气" },
];
const WEATHERS = ["☀️", "⛅", "🌧️", "🌨️", "🌫️", "🌬️", "⛈️", "🌙"];

function applyMood(moodId) {
  const mood = MOODS.find(m => m.id === moodId) || MOODS.find(m => m.id === "calm");
  document.body.dataset.mood = mood.id;
  $("#moodIndicator").textContent = `${mood.emoji} ${mood.label}`;
}

/* ============================================================
 * 全局状态
 * ============================================================ */
let diaryEntries = [];
let calCursor = new Date();
let selectedDate = todayStr();
let editingEntry = null;
let currentTags = [];
let currentMood = "calm";
let currentWeather = "☀️";
let calendarMonth = new Map();
let settingsState = { comments_enabled: true, music_folder: "" };
let bots = {};
let selectedBots = new Set(["nuan"]);
let avatarMap = {};
let chatAbort = null;
let chatHistory = [];   // AI 记忆：从后端加载的聊天记录
let currentCommentsId = null;
let currentGame = "gomoku";
let _2048KeyHandler = null;

/* ============================================================
 * 侧边栏折叠 & 抽屉
 * ============================================================ */
$("#collapseSidebarBtn").addEventListener("click", () => document.body.classList.add("sidebar-collapsed"));
$("#expandCalBtn").addEventListener("click", () => document.body.classList.remove("sidebar-collapsed"));
$("#mobileMenuBtn").addEventListener("click", () => $("#sidebar").classList.toggle("open"));
$("#companionBtn").addEventListener("click", () => { $("#companionDrawer").hidden = false; renderStage(); Live2D.onDrawerOpen(); });
$("#closeCompanionBtn").addEventListener("click", () => { $("#companionDrawer").hidden = true; Live2D.onDrawerClose(); });
$("#gamesBtn").addEventListener("click", () => { $("#gamesOverlay").hidden = false; switchGame("gomoku"); });
$("#closeGamesBtn").addEventListener("click", () => ($("#gamesOverlay").hidden = true));
$("#settingsBtn").addEventListener("click", () => { loadSettingsUI(); $("#settingsModal").hidden = false; });
$("#closeSettingsBtn").addEventListener("click", () => ($("#settingsModal").hidden = true));
// 伙伴界面：点击空白背景关闭（内容区不响应）
$("#companionDrawer").addEventListener("click", e => { if (e.target === $("#companionDrawer")) { $("#companionDrawer").hidden = true; Live2D.onDrawerClose(); } });
$("#todayChip").textContent = fmtCN(new Date());

/* ============================================================
 * 日记：加载与日历
 * ============================================================ */
async function loadDiaryEntries() {
  const data = await api("/api/diary");
  diaryEntries = data.entries || [];
  renderCalendar();
  renderMonthList();
}

async function loadCalendarMonth(year, month) {
  try {
    const data = await api(`/api/calendar/month?year=${year}&month=${month}`);
    (data.days || []).forEach(d => calendarMonth.set(d.date, d));
  } catch {
    /* 联网失败时日历仍可用 */
  }
  renderCalendar();
}

function renderCalendar() {
  const year = calCursor.getFullYear();
  const month = calCursor.getMonth();
  $("#calTitle").textContent = `${year}年${month + 1}月`;
  const first = new Date(year, month, 1);
  const startWeekday = first.getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const daysInPrev = new Date(year, month, 0).getDate();
  const byDate = new Map(diaryEntries.map(e => [e.date, e]));

  const html = ['<div class="weekdays">'];
  "日一二三四五六".split("").forEach(w => html.push(`<div class="weekday">${w}</div>`));
  html.push("</div><div class='days'>");
  const totalCells = Math.ceil((startWeekday + daysInMonth) / 7) * 7;
  for (let i = 0; i < totalCells; i++) {
    const dayNum = i - startWeekday + 1;
    let dateStr, label;
    let cls = "day-cell";
    if (dayNum < 1) { dateStr = fmtDate(new Date(year, month - 1, daysInPrev + dayNum)); label = daysInPrev + dayNum; cls += " out"; }
    else if (dayNum > daysInMonth) { dateStr = fmtDate(new Date(year, month + 1, dayNum - daysInMonth)); label = dayNum - daysInMonth; cls += " out"; }
    else { dateStr = fmtDate(new Date(year, month, dayNum)); label = dayNum; }
    if (dateStr === todayStr()) cls += " today";
    if (dateStr === selectedDate) cls += " selected";
    const info = calendarMonth.get(dateStr);
    const lunar = info?.lunar?.cnDay || "";
    const fest = (info?.festivals || [])[0] || info?.jieqi || "";
    const entry = byDate.get(dateStr);
    const moodEmoji = entry && entry.mood ? MOODS.find(m => m.id === entry.mood)?.emoji : "";
    html.push(
      `<div class="${cls}" data-date="${dateStr}">
        <span>${label}</span>
        <span class="lunar">${esc(lunar || "")}</span>
        ${fest ? `<span class="fest">${esc(fest)}</span>` : ""}
        ${moodEmoji ? `<span class="mood-dot">${moodEmoji}</span>` : ""}
      </div>`
    );
  }
  html.push("</div>");
  $("#calendar").innerHTML = html.join("");
  $$("#calendar .day-cell").forEach(cell => cell.addEventListener("click", () => selectDate(cell.dataset.date, true)));
}

function renderMonthList() {
  const year = calCursor.getFullYear();
  const month = calCursor.getMonth();
  const list = diaryEntries
    .filter(e => { const d = new Date(e.date); return d.getFullYear() === year && d.getMonth() === month; })
    .sort((a, b) => a.date.localeCompare(b.date));
  const el = $("#monthList");
  el.innerHTML = list.length
    ? list.map(e => {
        const mood = MOODS.find(m => m.id === e.mood);
        return `<div class="month-entry" data-date="${e.date}">
          <span class="date-badge">${e.date.slice(5)}</span>
          <span class="entry-mood">${mood?.emoji || "📄"}</span>
          <span class="entry-title">${esc(e.title || e.preview || "（无标题）")}</span>
        </div>`;
      }).join("")
    : '<p class="muted" style="padding:12px">这个月还没有日记。</p>';
  $$("#monthList .month-entry").forEach(row => row.addEventListener("click", () => selectDate(row.dataset.date, true)));
}

async function renderDayExtra(dateStr) {
  const box = $("#dayExtra");
  let info = calendarMonth.get(dateStr);
  if (!info) {
    try { const d = await api(`/api/calendar/day?date=${dateStr}`); info = d.day; calendarMonth.set(dateStr, info); } catch { info = null; }
  }
  const parts = dateStr.split("-").map(Number);
  let html = `<div><strong>${dateStr}</strong> · ${info?.lunar?.cnMonth || ""}${info?.lunar?.cnDay || ""}`;
  if (info?.lunar?.zodiac) html += ` · 属${info.lunar.zodiac}`;
  if (info?.astro) html += ` · ${info.astro}`;
  html += "</div>";
  if ((info?.festivals || []).length) html += `<div>🎉 节日：${info.festivals.map(esc).join("、")}</div>`;
  if (info?.jieqi) html += `<div>🌾 节气：${esc(info.jieqi)}</div>`;
  if (info?.yi) html += `<div class="muted">宜：${esc(info.yi)}</div>`;
  if (info?.ji) html += `<div class="muted">忌：${esc(info.ji)}</div>`;
  try {
    const h = await api(`/api/calendar/history?month=${parts[1]}&day=${parts[2]}`);
    if ((h.events || []).length) {
      html += `<div class="history"><strong>历史上的今天</strong>`;
      h.events.slice(0, 4).forEach(ev => { html += `<div class="history-item">${ev.year} · ${esc(ev.title)}</div>`; });
      html += "</div>";
    }
  } catch {}
  box.innerHTML = html || '<span class="muted">暂无联网信息</span>';
}

async function selectDate(dateStr, fromCalendar = false) {
  selectedDate = dateStr;
  if (fromCalendar) {
    const parts = dateStr.split("-").map(Number);
    calCursor = new Date(parts[0], parts[1] - 1, 1);
    renderCalendar();
    renderMonthList();
  }
  $("#diaryDate").value = dateStr;
  renderDayExtra(dateStr);
  const entry = diaryEntries.find(e => e.date === dateStr);
  if (entry) await openEntry(entry.id);
  else resetEditor(dateStr);
}

/* ============================================================
 * 日记：编辑、预览、保存
 * ============================================================ */
function setEditorLoading(on) {
  $("#diaryTitle").disabled = on;
  $("#diaryContent").disabled = on;
  $("#saveEntryBtn").disabled = on;
  $("#diaryDate").disabled = on;
  $(".editor-card").classList.toggle("loading", on);
  if (on) $("#commentsBody").innerHTML = '<div class="comments-loading">伙伴正在读你的日记，稍等一下…</div>';
}

async function getComments(entryId) {
  if (!settingsState.comments_enabled) return [];
  try {
    const res = await api(`/api/diary/${entryId}/comments`, { method: "POST", body: {} });
    return res.comments || [];
  } catch {
    return [];
  }
}

async function openEntry(entryId) {
  setEditorLoading(true);
  let fullEntry, comments;
  try {
    const [e, c] = await Promise.all([
      api(`/api/diary/${entryId}`),
      getComments(entryId),
    ]);
    fullEntry = e.entry;
    comments = c;
  } catch (err) {
    toast(err.message);
    setEditorLoading(false);
    return;
  }
  editingEntry = fullEntry;
  currentCommentsId = entryId;
  $("#diaryDate").value = fullEntry.date;
  $("#diaryTitle").value = fullEntry.title || "";
  $("#diaryContent").value = fullEntry.content || "";
  currentTags = Array.isArray(fullEntry.tags) ? fullEntry.tags.slice() : [];
  currentMood = fullEntry.mood || "calm";
  currentWeather = fullEntry.weather || "☀️";
  renderTags(); renderMoodPicker(); renderWeatherPicker();
  applyMood(currentMood);
  updatePreview();
  renderComments(comments, entryId);
  setEditorLoading(false);
  setSaveState("");
}

function resetEditor(dateStr) {
  editingEntry = null;
  currentCommentsId = null;
  $("#diaryDate").value = dateStr;
  $("#diaryTitle").value = "";
  $("#diaryContent").value = "";
  currentTags = [];
  currentMood = "calm";
  currentWeather = "☀️";
  renderTags(); renderMoodPicker(); renderWeatherPicker();
  applyMood(currentMood);
  updatePreview();
  renderComments([], null);
  setSaveState("");
}

function renderComments(comments, entryId) {
  const box = $("#commentsBody");
  if (!settingsState.comments_enabled) {
    box.innerHTML = '<div class="comments-loading">「伙伴读后说」已关闭，可在设置中重新开启。</div>';
    return;
  }
  if (!comments.length) {
    if (!entryId) {
      box.innerHTML = '<div class="comments-loading">写完日记并保存后，伙伴会在这里回应你。</div>';
    } else {
      box.innerHTML = '<div class="comments-loading">伙伴暂时没有回应（请确认已配置 DeepSeek API Key）。</div>';
    }
    return;
  }
  box.innerHTML = comments.map(c => {
    const bot = bots[c.bot] || {};
    const avatar = avatarSVG(avatarMap[c.bot] || "robot", bot);
    return `<div class="comment-item">
      <div class="avatar">${avatar}</div>
      <div>
        <div class="comment-bubble">${esc(c.text)}</div>
        <div class="comment-meta">${c.emoji || "💬"} ${esc(c.name || c.bot)}</div>
      </div>
    </div>`;
  }).join("");
}

function renderMoodPicker() {
  $("#moodPicker").innerHTML = MOODS.map(m => `<button class="mood-btn ${m.id === currentMood ? "on" : ""}" data-mood="${m.id}" title="${m.label}">${m.emoji}</button>`).join("");
  $$("#moodPicker .mood-btn").forEach(b => b.addEventListener("click", () => {
    currentMood = b.dataset.mood;
    applyMood(currentMood);
    renderMoodPicker();
    markDirty();
  }));
}

function renderWeatherPicker() {
  $("#weatherPicker").innerHTML = WEATHERS.map(w => `<button class="weather-btn ${w === currentWeather ? "on" : ""}" data-weather="${w}">${w}</button>`).join("");
  $$("#weatherPicker .weather-btn").forEach(b => b.addEventListener("click", () => {
    currentWeather = b.dataset.weather;
    renderWeatherPicker();
    markDirty();
  }));
}

function renderTags() {
  $("#tagList").innerHTML = currentTags.map(t => `<span class="tag-chip">#${esc(t)}<span class="x" data-tag="${esc(t)}">×</span></span>`).join("");
  $$("#tagList .x").forEach(x => x.addEventListener("click", () => {
    currentTags = currentTags.filter(t => t !== x.dataset.tag);
    renderTags(); markDirty();
  }));
}

function updatePreview() {
  const title = $("#diaryTitle").value.trim();
  const content = $("#diaryContent").value;
  $("#wordCount").textContent = `${content.replace(/\s/g, "").length} 字`;
  $("#previewDate").textContent = `${$("#diaryDate").value} · ${MOODS.find(m => m.id === currentMood)?.emoji || ""} ${currentWeather}`;
  let html = title ? `<h1>${esc(title)}</h1>` : "";
  html += renderMarkdown(content);
  $("#diaryPreview").innerHTML = html;
}

function setSaveState(text) { $("#saveState").textContent = text; }
function markDirty() { setSaveState("未保存"); }

async function saveEntry() {
  const date = $("#diaryDate").value || todayStr();
  const body = {
    date, title: $("#diaryTitle").value, content: $("#diaryContent").value,
    mood: currentMood, weather: currentWeather, tags: currentTags,
  };
  if (!body.content.trim() && !body.title.trim()) { toast("先写点什么再保存吧～"); return; }
  try {
    if (editingEntry) editingEntry = (await api(`/api/diary/${editingEntry.id}`, { method: "PUT", body })).entry;
    else editingEntry = (await api("/api/diary", { method: "POST", body })).entry;
    currentCommentsId = editingEntry.id;
    setSaveState("已保存 ✓");
    toast(`已保存到 data/diary.db`);
    await loadDiaryEntries();
    renderCalendar(); renderMonthList();
    // 保存后立刻重新生成伙伴点评
    setEditorLoading(true);
    const comments = await getComments(editingEntry.id);
    renderComments(comments, editingEntry.id);
    setEditorLoading(false);
  } catch (err) {
    toast(err.message);
    setEditorLoading(false);
  }
}

async function deleteEntry() {
  if (!editingEntry) { toast("这篇日记还没有保存内容"); return; }
  if (!confirm("确定要删除这篇日记吗？")) return;
  await api(`/api/diary/${editingEntry.id}`, { method: "DELETE" });
  toast("已删除");
  await loadDiaryEntries();
  resetEditor(selectedDate);
  renderCalendar(); renderMonthList();
}

function renderSearchResults() {
  const q = $("#searchInput").value.trim().toLowerCase();
  const box = $("#searchResults");
  if (!q) { box.innerHTML = ""; return; }
  const results = diaryEntries.filter(e => {
    const moodLabel = MOODS.find(m => m.id === e.mood)?.label || "";
    const hay = `${e.date} ${e.title || ""} ${e.content || ""} ${e.preview || ""} ${(e.tags || []).join(" ")} ${moodLabel}`.toLowerCase();
    return hay.includes(q);
  });
  box.innerHTML = results.length
    ? results.slice(0, 50).map(e => {
        const mood = MOODS.find(m => m.id === e.mood)?.emoji || "📄";
        return `<div class="search-result" data-date="${e.date}">
          <span class="res-date">${e.date}</span><span class="res-mood">${mood}</span>
          <span class="res-title">${esc(e.title || "（无标题）")}</span>
          <span class="res-preview">${esc(e.preview || "")}</span>
        </div>`;
      }).join("")
    : '<p class="muted" style="padding:12px">没有找到相关内容。</p>';
  $$("#searchResults .search-result").forEach(row => row.addEventListener("click", () => selectDate(row.dataset.date, true)));
}

async function exportDiary() {
  const data = await api("/api/export");
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `拾光日记_${todayStr()}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
}

async function importDiary(file) {
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    const res = await api("/api/import", { method: "POST", body: data });
    toast(`成功导入 ${res.imported} 篇日记`);
    await loadDiaryEntries(); renderCalendar(); renderMonthList();
  } catch (err) { toast(`导入失败：${err.message}`); }
}

/* 日记事件 */
$("#prevMonth").addEventListener("click", () => {
  calCursor.setMonth(calCursor.getMonth() - 1);
  renderCalendar(); renderMonthList();
  loadCalendarMonth(calCursor.getFullYear(), calCursor.getMonth() + 1);
});
$("#nextMonth").addEventListener("click", () => {
  calCursor.setMonth(calCursor.getMonth() + 1);
  renderCalendar(); renderMonthList();
  loadCalendarMonth(calCursor.getFullYear(), calCursor.getMonth() + 1);
});
$("#todayBtn").addEventListener("click", () => {
  calCursor = new Date();
  selectDate(todayStr());
  renderCalendar(); renderMonthList();
});
$("#saveEntryBtn").addEventListener("click", saveEntry);
$("#deleteEntryBtn").addEventListener("click", deleteEntry);
$("#diaryTitle").addEventListener("input", () => { updatePreview(); markDirty(); });
$("#diaryContent").addEventListener("input", () => { updatePreview(); markDirty(); });
$("#diaryDate").addEventListener("change", () => { selectedDate = $("#diaryDate").value; markDirty(); });
$("#tagInput").addEventListener("keydown", e => {
  if (e.key === "Enter") {
    e.preventDefault();
    const v = $("#tagInput").value.trim();
    if (v && !currentTags.includes(v)) { currentTags.push(v); renderTags(); markDirty(); }
    $("#tagInput").value = "";
  }
});
$("#searchInput").addEventListener("input", debounce(renderSearchResults, 180));
$("#exportBtn").addEventListener("click", exportDiary);
$("#importBtn").addEventListener("click", () => $("#importFile").click());
$("#importFile").addEventListener("change", e => { importDiary(e.target.files[0]); e.target.value = ""; });
$("#commentsToggle").addEventListener("change", e => {
  settingsState.comments_enabled = e.target.checked;
  saveSettings({ comments_enabled: settingsState.comments_enabled }, false);
  if (settingsState.comments_enabled && editingEntry) {
    setEditorLoading(true);
    getComments(editingEntry.id).then(c => { renderComments(c, editingEntry.id); setEditorLoading(false); });
  } else {
    renderComments([], editingEntry ? editingEntry.id : null);
  }
});
$("#regenerateComments").addEventListener("click", async () => {
  if (!editingEntry) { toast("先打开一篇日记"); return; }
  setEditorLoading(true);
  const c = await getComments(editingEntry.id);
  renderComments(c, editingEntry.id);
  setEditorLoading(false);
  toast("伙伴的话已重新生成");
});

/* ============================================================
 * 机器人形象库
 * ============================================================ */
/* ============================================================
 * Live2D 动漫角色（抽屉大舞台 + 主界面浮动角色）
 * 依赖 static/live2d/live2d.bundle.js（构建产物）与 core 脚本。
 * WebGL 不可用或加载失败时静默降级，不影响其他功能。
 * ============================================================ */
const Live2D = {
  supported: false,
  drawer: null,           // Live2DStage 实例（抽屉大舞台）
  widget: null,           // Live2DStage 实例（主界面浮动角色）
  activeBotId: "nuan",
  modelFor: { nuan: "Hiyori", logic: "Ren", nova: "Mao", sassy: "Natori" },
  _talkingCount: {},
  _loaded: false,
  _ready: false,

  testWebGL() {
    try {
      const c = document.createElement("canvas");
      return !!(c.getContext("webgl2") || c.getContext("webgl"));
    } catch {
      return false;
    }
  },

  async init() {
    this.supported = !!window.Live2DStage && !!$("#live2dStageCanvas") && !!$("#live2dWidgetCanvas") && this.testWebGL();
    if (!this.supported) return;
    try {
      // 启动只初始化主界面浮动角色（轻量）；抽屉大舞台首次打开时才懒加载
      this.widget = new window.Live2DStage();
      await this.widget.init($("#live2dWidgetCanvas"), { shaderBasePath: "/static/live2d/shaders/" });
      this.showWidget(localStorage.getItem("live2d_widget_hidden") !== "1");
      this.initWidgetDrag();
      $("#live2dWidgetClose").addEventListener("click", (e) => {
        e.stopPropagation();
        localStorage.setItem("live2d_widget_hidden", "1");
        this.showWidget(false);
      });
      this._ready = true;
      await this.setActiveBot(this.activeBotId);
    } catch (e) {
      console.warn("Live2D 初始化失败：", e);
      this.supported = false;
    }
  },

  /** 懒加载抽屉大舞台（首次打开伙伴界面时创建） */
  async ensureDrawer() {
    if (!this.supported || this.drawer) return;
    const wantBot = this.activeBotId;
    try {
      this.drawer = new window.Live2DStage();
      await this.drawer.init($("#live2dStageCanvas"), { shaderBasePath: "/static/live2d/shaders/" });
      if (wantBot) {
        const { base, url } = this.modelUrl(wantBot);
        await this.drawer.loadModel(url, base);
      }
      // 加载期间主角可能已切换，同步一次
      if (this.activeBotId !== wantBot) {
        const { base, url } = this.modelUrl(this.activeBotId);
        await this.drawer.loadModel(url, base);
      }
      if (!$("#companionDrawer").hidden) this.drawer.resume();
    } catch (e) {
      console.warn("Live2D 抽屉舞台初始化失败：", e);
      this.drawer = null;
    }
  },

  modelUrl(botId) {
    const m = this.modelFor[botId] || "Hiyori";
    return { base: `/static/live2d/models/${m}/`, url: `/static/live2d/models/${m}/${m}.model3.json` };
  },

  async setActiveBot(botId) {
    if (!this.supported || !this._ready) return;
    if (this.activeBotId === botId && this._loaded) return; // 相同不重复加载
    this.activeBotId = botId;
    updateCompanionHead(); // 召唤按钮头像跟随主角
    const { base, url } = this.modelUrl(botId);
    this._loaded = true;
    const name = `${(bots[botId] || {}).emoji || ""} ${(bots[botId] || {}).name || ""}`;
    $("#live2dWidgetName").textContent = name;
    await Promise.allSettled([
      this.drawer ? this.drawer.loadModel(url, base) : Promise.resolve(),
      this.widget ? this.widget.loadModel(url, base) : Promise.resolve(),
    ]);
  },

  setTalking(on, botId) {
    if (!this.supported) return;
    if (on) this._talkingCount[botId] = (this._talkingCount[botId] || 0) + 1;
    else this._talkingCount[botId] = Math.max(0, (this._talkingCount[botId] || 0) - 1);
    const any = Object.values(this._talkingCount).some(Boolean);
    if (this.drawer) this.drawer.setTalking(any);
    if (this.widget) this.widget.setTalking(any);
  },

  stopTalkingAll() {
    this._talkingCount = {};
    if (this.drawer) this.drawer.setTalking(false);
    if (this.widget) this.widget.setTalking(false);
  },

  onDrawerOpen() {
    if (!this.supported) return;
    if (this.widget) this.widget.pause();
    renderStage();
    this.ensureDrawer().then(() => {
      if (this.drawer) {
        this.drawer.resize(); // 全屏界面刚显示，画布尺寸变了
        this.drawer.resume();
      }
    });
  },
  onDrawerClose() {
    if (!this.supported) return;
    if (this.drawer) this.drawer.pause();
    if (this.widget) this.widget.resume();
  },
  onVisibility(hidden) {
    if (!this.supported) return;
    if (hidden) {
      if (this.drawer) this.drawer.pause();
      if (this.widget) this.widget.pause();
    } else if (!$("#companionDrawer").hidden) {
      if (this.drawer) this.drawer.resume();
    } else {
      if (this.widget) this.widget.resume();
    }
  },

  showWidget(show) {
    $("#live2dWidget").hidden = !show;
    if (show) { if (this.widget) this.widget.resume(); }
    else { if (this.widget) this.widget.pause(); }
  },

  // 浮动角色：拖拽移动 / 视线跟随 / 点击触发动作
  initWidgetDrag() {
    const el = $("#live2dWidget");
    const canvas = $("#live2dWidgetCanvas");
    let dragging = false, moved = false, sx = 0, sy = 0, ox = 0, oy = 0, t0 = 0;

    canvas.addEventListener("pointermove", (e) => {
      if (!this.widget) return;
      if (dragging) {
        const dx = e.clientX - sx, dy = e.clientY - sy;
        if (Math.abs(dx) > 6 || Math.abs(dy) > 6) moved = true;
        if (moved) {
          el.style.left = (ox + dx) + "px";
          el.style.top = (oy + dy) + "px";
          el.style.right = "auto";
        }
      } else {
        const r = canvas.getBoundingClientRect();
        this.widget.setPointer(e.clientX - r.left, e.clientY - r.top);
      }
    });
    canvas.addEventListener("pointerdown", (e) => {
      dragging = true; moved = false; t0 = performance.now();
      sx = e.clientX; sy = e.clientY;
      const r = el.getBoundingClientRect();
      ox = r.left; oy = r.top;
      el.setPointerCapture && el.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener("pointerup", (e) => {
      dragging = false;
      const dt = performance.now() - t0;
      if (!moved && dt < 500 && this.widget) {
        const r = canvas.getBoundingClientRect();
        this.widget.onTap(e.clientX - r.left, e.clientY - r.top); // 点头/身体触发表情或动作
      }
    });
    canvas.addEventListener("pointercancel", () => { dragging = false; });
  },

  bindVisibility() {
    document.addEventListener("visibilitychange", () => this.onVisibility(document.hidden));
  },
};

/** 更新「召唤机器人」按钮上的头部形象（跟随当前主角） */
function updateCompanionHead() {
  const el = $("#companionHead");
  if (!el) return;
  const botId = Live2D.activeBotId || "nuan";
  const bot = bots[botId] || bots.nuan || {};
  const av = avatarMap[botId] || DEFAULT_AVATARS[botId] || "robot";
  el.innerHTML = avatarSVG(av, bot);
}

function avatarSVG(id, bot = {}) {
  const c = bot.color || "#7c3aed";
  const c2 = bot.color2 || "#38bdf8";
  const skin = "#ffe3d0";
  const hair = "#6b4f3a";
  const eye = "#2f2a3a";
  const white = "#fff";
  const variants = {
    robot: `<g class="bob"><line x1="50" y1="14" x2="50" y2="26" stroke="${c}" stroke-width="4" stroke-linecap="round"/><circle cx="50" cy="11" r="5" fill="${c2}"/><rect x="22" y="26" width="56" height="48" rx="20" fill="${c}"/><rect x="22" y="26" width="56" height="48" rx="20" fill="#ffffff" opacity=".18"/><circle class="blink" cx="39" cy="45" r="5" fill="${white}"/><circle class="blink" cx="61" cy="45" r="5" fill="${white}"/><circle cx="39" cy="45" r="2.2" fill="${eye}"/><circle cx="61" cy="45" r="2.2" fill="${eye}"/><path d="M44 54 Q50 58 56 54" stroke="${white}" stroke-width="2.5" fill="none" stroke-linecap="round"/></g><rect x="35" y="74" width="30" height="22" rx="9" fill="${c}"/><g class="arm-l"><rect x="18" y="76" width="8" height="18" rx="4" fill="${c}"/></g><g class="arm-r"><rect x="74" y="76" width="8" height="18" rx="4" fill="${c}"/></g>`,
    cat: `<g class="bob"><path d="M30 34 L38 12 L52 32 Z" fill="${c}"/><path d="M70 34 L62 12 L48 32 Z" fill="${c}"/><circle cx="50" cy="55" r="31" fill="${c}"/><circle cx="50" cy="55" r="31" fill="#fff" opacity=".12"/><circle class="blink" cx="40" cy="50" r="4.5" fill="${eye}"/><circle class="blink" cx="60" cy="50" r="4.5" fill="${eye}"/><path d="M50 58 L46 63 L50 62 L54 63 Z" fill="#f78da7"/><path d="M34 66 Q30 60 34 57 M66 66 Q70 60 66 57" stroke="${white}" stroke-width="1.5" fill="none"/><path d="M45 62 Q50 65 55 62" stroke="${white}" stroke-width="2.5" fill="none" stroke-linecap="round"/></g>`,
    dog: `<g class="bob"><ellipse cx="32" cy="28" rx="12" ry="20" fill="${c2}" transform="rotate(-18 32 28)"/><ellipse cx="68" cy="28" rx="12" ry="20" fill="${c2}" transform="rotate(18 68 28)"/><circle cx="50" cy="55" r="30" fill="${c}"/><circle cx="50" cy="55" r="30" fill="#fff" opacity=".12"/><circle class="blink" cx="40" cy="51" r="4.5" fill="${eye}"/><circle class="blink" cx="60" cy="51" r="4.5" fill="${eye}"/><ellipse cx="50" cy="63" rx="8" ry="6" fill="${white}"/><circle cx="50" cy="63" r="3.5" fill="#2f2a3a"/><path d="M44 45 Q50 40 56 45" stroke="${white}" stroke-width="2" fill="none" stroke-linecap="round"/></g>`,
    panda: `<g class="bob"><circle cx="30" cy="24" r="11" fill="${eye}"/><circle cx="70" cy="24" r="11" fill="${eye}"/><circle cx="50" cy="54" r="31" fill="${white}"/><circle cx="50" cy="54" r="31" fill="${c2}" opacity=".08"/><ellipse cx="39" cy="49" rx="8" ry="10" fill="${eye}"/><ellipse cx="61" cy="49" rx="8" ry="10" fill="${eye}"/><circle class="blink" cx="40" cy="50" r="3.5" fill="${white}"/><circle class="blink" cx="60" cy="50" r="3.5" fill="${white}"/><circle cx="50" cy="62" r="5" fill="${eye}"/><path d="M46 69 Q50 72 54 69" stroke="${eye}" stroke-width="2" fill="none" stroke-linecap="round"/></g>`,
    bunny: `<g class="bob"><ellipse cx="37" cy="20" rx="9" ry="20" fill="${white}" stroke="${c2}" stroke-width="2"/><ellipse cx="63" cy="20" rx="9" ry="20" fill="${white}" stroke="${c2}" stroke-width="2"/><circle cx="50" cy="55" r="30" fill="${white}" stroke="${c2}" stroke-width="2"/><circle class="blink" cx="40" cy="50" r="4.5" fill="${eye}"/><circle class="blink" cx="60" cy="50" r="4.5" fill="${eye}"/><path d="M50 57 L47 61 L50 60 L53 61 Z" fill="#f78da7"/><path d="M45 63 Q50 66 55 63" stroke="${eye}" stroke-width="2" fill="none" stroke-linecap="round"/></g>`,
    fox: `<g class="bob"><path d="M25 38 L38 6 L45 32 Z" fill="${c}"/><path d="M75 38 L62 6 L55 32 Z" fill="${c}"/><path d="M38 40 Q50 28 62 40 L58 68 Q50 72 42 68 Z" fill="${c}"/><path d="M42 62 Q50 66 58 62 Q54 76 50 78 Q46 76 42 62" fill="${white}"/><circle class="blink" cx="41" cy="50" r="4" fill="${eye}"/><circle class="blink" cx="59" cy="50" r="4" fill="${eye}"/><path d="M50 57 L48 60 L52 60 Z" fill="${eye}"/></g>`,
    "anime-girl": `<g class="bob"><path d="M22 38 Q20 8 50 8 Q80 8 78 38 L74 34 Q70 46 66 34 Q62 50 58 34 Q54 50 50 34 Q46 50 42 34 Q38 50 34 34 Q30 46 26 34 Z" fill="${hair}"/><circle cx="50" cy="48" r="25" fill="${skin}"/><path d="M22 38 Q24 50 34 44 Q40 36 50 36 Q60 36 66 44 Q76 50 78 38 Q70 26 50 26 Q30 26 22 38 Z" fill="${hair}"/><circle class="blink" cx="41" cy="48" r="4.5" fill="${eye}"/><circle class="blink" cx="59" cy="48" r="4.5" fill="${eye}"/><circle cx="42" cy="49" r="1.5" fill="#fff"/><circle cx="60" cy="49" r="1.5" fill="#fff"/><path d="M46 57 Q50 60 54 57" stroke="#e0796f" stroke-width="2" fill="none" stroke-linecap="round"/><circle cx="35" cy="56" r="3" fill="#f9a8b0" opacity=".8"/><circle cx="65" cy="56" r="3" fill="#f9a8b0" opacity=".8"/><path d="M40 74 L34 90 M60 74 L66 90" stroke="${skin}" stroke-width="6" stroke-linecap="round"/></g>`,
    "anime-boy": `<g class="bob"><circle cx="50" cy="50" r="25" fill="${skin}"/><path d="M25 44 Q24 20 50 20 Q76 20 75 44 Q70 36 66 34 Q64 42 58 36 Q56 46 50 38 Q44 46 42 36 Q36 42 34 34 Q30 36 25 44 Z" fill="${c2}"/><circle class="blink" cx="41" cy="50" r="4" fill="${eye}"/><circle class="blink" cx="59" cy="50" r="4" fill="${eye}"/><path d="M46 58 Q50 61 54 58" stroke="#c9775a" stroke-width="2" fill="none" stroke-linecap="round"/><path d="M40 74 L36 90 M60 74 L64 90" stroke="${skin}" stroke-width="6" stroke-linecap="round"/></g>`,
    ghost: `<g class="bob"><path d="M50 12 Q22 12 22 42 L22 82 Q28 74 34 82 Q40 90 46 82 Q52 74 58 82 Q64 90 70 82 Q76 74 82 82 L82 42 Q82 12 50 12 Z" fill="${c}" opacity=".9"/><circle class="blink" cx="39" cy="42" r="5" fill="${eye}"/><circle class="blink" cx="61" cy="42" r="5" fill="${eye}"/><ellipse cx="50" cy="55" rx="6" ry="8" fill="${eye}"/></g>`,
    alien: `<g class="bob"><line x1="50" y1="10" x2="50" y2="20" stroke="${c2}" stroke-width="4"/><circle cx="50" cy="7" r="5" fill="${c2}"/><path d="M28 42 Q22 20 50 20 Q78 20 72 42 Q74 62 50 64 Q26 62 28 42 Z" fill="${c}"/><ellipse class="blink" cx="39" cy="44" rx="7" ry="9" fill="${white}"/><ellipse class="blink" cx="61" cy="44" rx="7" ry="9" fill="${white}"/><circle cx="39" cy="44" r="3.5" fill="${eye}"/><circle cx="61" cy="44" r="3.5" fill="${eye}"/><path d="M46 54 Q50 58 54 54" stroke="${white}" stroke-width="2" fill="none" stroke-linecap="round"/></g>`,
  };
  return `<svg class="bot-svg" viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg">${variants[id] || variants.robot}</svg>`;
}

const AVATARS = [
  { id: "robot", name: "小机器人" },
  { id: "cat", name: "猫咪" },
  { id: "dog", name: "小狗" },
  { id: "panda", name: "熊猫" },
  { id: "bunny", name: "兔子" },
  { id: "fox", name: "狐狸" },
  { id: "anime-girl", name: "动漫少女" },
  { id: "anime-boy", name: "动漫少年" },
  { id: "ghost", name: "小幽灵" },
  { id: "alien", name: "外星人" },
];
const DEFAULT_AVATARS = { nuan: "anime-girl", logic: "anime-boy", nova: "fox", sassy: "cat" };

function loadAvatars() {
  try { avatarMap = JSON.parse(localStorage.getItem("diary_avatar_map") || "{}"); } catch { avatarMap = {}; }
  Object.entries(DEFAULT_AVATARS).forEach(([botId, av]) => { if (!avatarMap[botId]) avatarMap[botId] = av; });
}

async function loadBots() {
  const data = await api("/api/bots");
  bots = data.bots || {};
  renderBotGallery();
  renderStage();
}

function renderBotGallery() {
  const el = $("#botGallery");
  el.innerHTML = Object.values(bots).map(b => {
    const av = avatarMap[b.id] || DEFAULT_AVATARS[b.id] || "robot";
    return `<div class="bot-gallery-item ${selectedBots.has(b.id) ? "on" : "off"}" data-id="${b.id}">
      <div class="bot-avatar-sm">${avatarSVG(av, b)}</div>
      <div class="bot-name-sm">${b.emoji} ${esc(b.name)}</div>
      <div class="bot-title-sm">${esc(b.title)}</div>
      <button class="bot-check" data-avatar-for="${b.id}" title="换形象">🎨 换形象</button>
    </div>`;
  }).join("");
  $$("#botGallery .bot-gallery-item").forEach(item => item.addEventListener("click", () => toggleBot(item.dataset.id)));
  $$("#botGallery [data-avatar-for]").forEach(btn => btn.addEventListener("click", e => {
    e.stopPropagation();
    openAvatarPicker(btn.dataset.avatarFor);
  }));
}

function renderStage() {
  const el = $("#stageCaptions");
  if (!el) return;
  const list = [...selectedBots].map(id => bots[id]).filter(Boolean);
  if (!list.length) { el.innerHTML = ""; return; }
  el.innerHTML = list.map(b => {
    const active = Live2D.activeBotId === b.id;
    // WebGL 不可用时回退到原 SVG 形象
    const avatarBlock = Live2D.supported
      ? ""
      : `<div class="bot-avatar-lg">${avatarSVG(avatarMap[b.id] || DEFAULT_AVATARS[b.id] || "robot", b)}</div>`;
    return `<div class="stage-bot ${active ? "is-active" : ""}" data-bot="${b.id}">
      ${avatarBlock}
      <div class="bot-name-lg">${b.emoji} ${esc(b.name)}</div>
      <div class="typing-bubble" data-bubble="${b.id}"><span class="typing-dots" hidden><span></span><span></span><span></span></span><span class="bubble-text">你好呀～</span></div>
    </div>`;
  }).join("");
}

function toggleBot(id) {
  if (selectedBots.has(id)) {
    if (selectedBots.size === 1) { toast("至少保留一个伙伴"); return; }
    selectedBots.delete(id);
  } else {
    selectedBots.add(id);
  }
  renderBotGallery();
  renderStage();
  // 点击画廊项 = 设为舞台主角
  if (selectedBots.has(id)) Live2D.setActiveBot(id);
}

function openAvatarPicker(botId) {
  $("#avatarTargetName").textContent = bots[botId]?.name || botId;
  $("#avatarGrid").innerHTML = AVATARS.map(a => {
    const cur = avatarMap[botId];
    return `<div class="avatar-option ${cur === a.id ? "on" : ""}" data-avatar="${a.id}">
      ${avatarSVG(a.id, bots[botId] || {})}<span>${a.name}</span>
    </div>`;
  }).join("");
  $("#avatarGrid")._botId = botId;
  $("#avatarModal").hidden = false;
}
$("#closeAvatarBtn").addEventListener("click", () => ($("#avatarModal").hidden = true));
$("#avatarModal").addEventListener("click", e => {
  if (e.target === $("#avatarModal")) $("#avatarModal").hidden = true;
  const opt = e.target.closest(".avatar-option");
  if (opt) {
    const botId = $("#avatarGrid")._botId;
    avatarMap[botId] = opt.dataset.avatar;
    localStorage.setItem("diary_avatar_map", JSON.stringify(avatarMap));
    renderBotGallery();
    renderStage();
    updateCompanionHead();
    $("#avatarModal").hidden = true;
    toast("已换上新形象");
  }
});

/* ============================================================
 * 机器人聊天
 * ============================================================ */
function addMessage(role, text, bot = null, markdown = true, ts = null) {
  const log = $("#chatLog");
  const div = document.createElement("div");
  div.className = `msg ${role}`;
  const avatar = role === "user" ? '<div class="avatar">🙋</div>' : `<div class="avatar">${avatarSVG(avatarMap[bot.id] || DEFAULT_AVATARS[bot.id] || "robot", bot)}</div>`;
  const inner = markdown ? `<div class="markdown-body">${renderMarkdown(text)}</div>` : esc(text);
  const label = role === "user" ? "我" : `${bot.emoji} ${esc(bot.name)}`;
  const timeText = ts ? new Date(ts).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" }) : new Date().toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" });
  div.innerHTML = `${avatar}<div class="bubble-wrap"><div class="bubble">${inner}</div><div class="meta"><span>${label}</span><span>${timeText}</span></div></div>`;
  log.appendChild(div);
  log.scrollTop = log.scrollHeight;
  return div;
}

function addGroupNote(text) {
  const log = $("#chatLog");
  const div = document.createElement("div");
  div.className = "group-note";
  div.textContent = text;
  log.appendChild(div);
  log.scrollTop = log.scrollHeight;
}

/* ============================================================
 * 聊天记忆（AI 记得以前聊过什么）
 * ============================================================ */
/** 追加一条消息到后端并缓存到 chatHistory */
async function persistChat(msg) {
  chatHistory.push(msg);
  try {
    await api("/api/chat/messages", { method: "POST", body: { message: msg } });
  } catch { /* 记忆保存失败不阻塞聊天 */ }
}

/** 从后端加载历史聊天记录并渲染 */
async function loadChatHistory() {
  try {
    const data = await api("/api/chat/history");
    chatHistory = data.messages || [];
    const log = $("#chatLog");
    if (log) log.innerHTML = "";
    for (const m of chatHistory) {
      const text = m.text || "";
      if (m.role === "note") {
        addGroupNote(text);
      } else if (m.role === "assistant") {
        const bot = bots[m.bot] || bots.nuan;
        addMessage("assistant", text, bot, true, m.ts);
      } else {
        addMessage("user", text, null, true, m.ts);
      }
    }
  } catch { /* 无历史也不报错 */ }
}

/** 从历史里取最近若干条，构造成给 AI 的上下文消息 */
function buildChatContext(max = 20) {
  const out = [];
  let chars = 0;
  for (let i = chatHistory.length - 1; i >= 0 && out.length < max; i--) {
    const m = chatHistory[i];
    const text = (m.text || "").trim();
    if (!text) continue;
    if (m.role === "note") continue; // 系统提示不算对话内容
    let content;
    if (m.role === "user") content = text;
    else if (m.role === "assistant") {
      const botName = (bots[m.bot] || {}).name || "伙伴";
      content = `${botName}：${text}`;
    } else continue;
    chars += content.length;
    if (chars > 6000) break; // 控制上下文长度
    out.unshift({ role: m.role === "assistant" ? "assistant" : "user", content });
  }
  return out;
}

function setBubbleText(botId, text) {
  const bubble = $(`[data-bubble="${botId}"]`);
  if (!bubble) return;
  bubble.querySelector(".typing-dots").hidden = true;
  bubble.querySelector(".bubble-text").textContent = text;
  bubble.closest(".stage-bot").classList.remove("speaking");
}

function startTyping(botId) {
  const bubble = $(`[data-bubble="${botId}"]`);
  if (!bubble) return;
  bubble.querySelector(".typing-dots").hidden = false;
  bubble.querySelector(".bubble-text").textContent = "";
  bubble.closest(".stage-bot").classList.add("speaking");
  // Live2D：谁开始说话，谁成为舞台主角并开始张嘴
  Live2D.setActiveBot(botId);
  Live2D.setTalking(true, botId);
}

async function streamSSE(url, body, handlers, signal) {
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal });
  if (!res.ok) {
    let msg = `请求失败（${res.status}）`;
    try { msg = (await res.json()).error || msg; } catch {}
    throw new Error(msg);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder("utf-8");
  let buffer = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const parts = buffer.split("\n\n");
    buffer = parts.pop() || "";
    for (const part of parts) {
      const evt = { event: "message", data: {} };
      for (const line of part.split("\n")) {
        if (line.startsWith("event:")) evt.event = line.slice(6).trim();
        else if (line.startsWith("data:")) { try { evt.data = JSON.parse(line.slice(5).trim()); } catch {} }
      }
      if (handlers[evt.event]) handlers[evt.event](evt.data);
    }
  }
}

async function sendChat() {
  const input = $("#chatInput");
  const text = input.value.trim();
  if (!text) return;
  if (!selectedBots.size) { toast("先选择至少一个伙伴"); return; }
  input.value = "";
  addMessage("user", text);
  // 先基于历史构建上下文（不含当前消息），再持久化，避免当前消息重复
  const context = [...buildChatContext(), { role: "user", content: text }];
  persistChat({ role: "user", text, ts: new Date().toISOString() }); // 记住用户的话
  chatAbort = new AbortController();
  $("#stopChatBtn").hidden = false;
  $("#sendChatBtn").disabled = true;
  const tasks = [...selectedBots].map(async botId => {
    const bot = bots[botId];
    startTyping(botId);
    const div = addMessage("assistant", "", bot, false);
    const bubbleText = div.querySelector(".bubble");
    let acc = "";
    try {
      await streamSSE("/api/chat/stream", { bot: botId, messages: context }, {
        token: d => {
          acc += d.text || "";
          setBubbleText(botId, acc);
          bubbleText.innerHTML = `<div class="markdown-body">${renderMarkdown(acc)}</div>`;
          $("#chatLog").scrollTop = $("#chatLog").scrollHeight;
        },
        error: d => { bubbleText.textContent = `⚠️ ${d.message}`; setBubbleText(botId, "出错了"); },
      }, chatAbort.signal);
    } catch (err) {
      if (err.name !== "AbortError") bubbleText.textContent = `⚠️ ${err.message}`;
    } finally {
      const stageBot = $(`.stage-bot[data-bot="${botId}"]`);
      stageBot?.classList.remove("speaking");
      const dots = $(`[data-bubble="${botId}"] .typing-dots`);
      if (dots) dots.hidden = true;
      Live2D.setTalking(false, botId); // 流结束闭嘴
      if (acc.trim()) persistChat({ role: "assistant", bot: botId, text: acc, ts: new Date().toISOString() }); // 记住机器人的回复
    }
  });
  await Promise.all(tasks);
  chatAbort = null;
  $("#stopChatBtn").hidden = true;
  $("#sendChatBtn").disabled = false;
}

async function startInterbot() {
  if (chatAbort) return;
  if (selectedBots.size < 2) { toast("至少选择两个伙伴，才能让它们互相聊天"); return; }
  const topic = $("#chatInput").value.trim() || "聊聊最近的生活、心情和一件有趣的小事";
  $("#chatInput").value = "";
  chatAbort = new AbortController();
  $("#stopChatBtn").hidden = false;
  $("#interbotBtn").disabled = true;
  $("#sendChatBtn").disabled = true;
  const botIds = [...selectedBots];
  const note = `🤝 ${botIds.map(id => bots[id].name).join("、")} 开始群聊：${topic}`;
  addGroupNote(note);
  persistChat({ role: "note", text: note, ts: new Date().toISOString() }); // 记住群聊开始
  botIds.forEach(startTyping);
  try {
    await streamSSE("/api/bots/dialogue/stream", { bots: botIds, topic, turns: 8, history: chatHistory.slice(-20) }, {
      token: d => {
        const bubble = $(`[data-bubble="${d.bot}"] .bubble-text`);
        if (bubble) {
          const dots = $(`[data-bubble="${d.bot}"] .typing-dots`);
          if (dots) dots.hidden = true;
          bubble.textContent += d.text || "";
        }
        // Live2D：群聊轮到谁说话，主角切到谁并张嘴
        if (d.bot && d.bot !== Live2D.activeBotId) Live2D.setActiveBot(d.bot);
        Live2D.setTalking(true, d.bot);
      },
      turn_end: d => {
        addMessage("assistant", d.text, bots[d.bot]);
        if ((d.text || "").trim()) persistChat({ role: "assistant", bot: d.bot, text: d.text, ts: new Date().toISOString() });
      },
      error: d => addGroupNote(`⚠️ ${d.message}`),
    }, chatAbort.signal);
    const endNote = "群聊结束。你也可以插话，和它们继续聊。";
    addGroupNote(endNote);
    persistChat({ role: "note", text: endNote, ts: new Date().toISOString() });
  } catch (err) {
    if (err.name !== "AbortError") addGroupNote(`⚠️ ${err.message}`);
  } finally {
    botIds.forEach(id => {
      $(`.stage-bot[data-bot="${id}"]`)?.classList.remove("speaking");
      const dots = $(`[data-bubble="${id}"] .typing-dots`);
      if (dots) dots.hidden = true;
    });
    Live2D.stopTalkingAll(); // 群聊结束全部闭嘴
    chatAbort = null;
    $("#stopChatBtn").hidden = true;
    $("#interbotBtn").disabled = false;
    $("#sendChatBtn").disabled = false;
  }
}

function stopChat() {
  if (chatAbort) { chatAbort.abort(); chatAbort = null; }
  $("#stopChatBtn").hidden = true;
  $("#interbotBtn").disabled = false;
  $("#sendChatBtn").disabled = false;
  Live2D.stopTalkingAll(); // 立即闭嘴
}

$("#sendChatBtn").addEventListener("click", sendChat);
$("#chatInput").addEventListener("keydown", e => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sendChat(); } });
$("#interbotBtn").addEventListener("click", startInterbot);
$("#stopChatBtn").addEventListener("click", stopChat);
$("#clearChatBtn").addEventListener("click", async () => {
  $("#chatLog").innerHTML = "";
  Live2D.stopTalkingAll();
  [...selectedBots].forEach(id => setBubbleText(id, "你好呀～"));
  chatHistory = [];
  try { await api("/api/chat/history", { method: "DELETE" }); } catch {} // 清空 AI 记忆
  toast("已清空聊天与记忆");
});

/* ============================================================
 * 游戏：五子棋 / 2048 / 扫雷
 * ============================================================ */
function switchGame(name) {
  currentGame = name;
  $$("#gameTabs .game-tab").forEach(t => t.classList.toggle("is-active", t.dataset.game === name));
  const area = $("#gameArea");
  if (name === "gomoku") buildGomoku(area);
  else if (name === "2048") build2048(area);
  else if (name === "mines") buildMines(area);
}
$$("#gameTabs .game-tab").forEach(t => t.addEventListener("click", () => switchGame(t.dataset.game)));

function buildGomoku(area) {
  area.innerHTML = `<div class="game-panel">
    <div class="game-controls">
      <span class="muted" id="gomokuStatus">黑棋先手</span>
      <select id="gomokuMode" class="select"><option value="pvp">双人对战</option><option value="ai">人机对战</option></select>
      <select id="gomokuDifficulty" class="select"><option value="easy">简单</option><option value="medium" selected>中等</option><option value="hard">困难</option></select>
      <button class="ghost-btn" id="gomokuUndo">悔棋</button>
      <button class="ghost-btn" id="gomokuRestart">重开</button>
    </div>
    <div class="board-wrap"><canvas id="gomokuBoard" width="600" height="600"></canvas></div>
    <div class="gomoku-foot"><span class="stone-legend"><i class="stone black"></i>黑棋</span><span class="stone-legend"><i class="stone white"></i>白棋</span><span class="muted" id="gomokuMoveCount">0 步</span></div>
  </div>`;
  initGomoku();
}

const GOMOKU = { size: 15, board: [], current: 1, mode: "pvp", difficulty: "medium", history: [], over: false, cell: 0, pad: 28, canvas: null, ctx: null };

function initGomoku() {
  GOMOKU.canvas = $("#gomokuBoard");
  GOMOKU.ctx = GOMOKU.canvas.getContext("2d");
  GOMOKU.pad = 28;
  GOMOKU.cell = (600 - GOMOKU.pad * 2) / (GOMOKU.size - 1);
  resetGomoku();
  $("#gomokuBoard").addEventListener("click", gomokuClick);
  $("#gomokuMode").addEventListener("change", resetGomoku);
  $("#gomokuDifficulty").addEventListener("change", () => { GOMOKU.difficulty = $("#gomokuDifficulty").value; });
  $("#gomokuUndo").addEventListener("click", gomokuUndo);
  $("#gomokuRestart").addEventListener("click", resetGomoku);
}

function resetGomoku() {
  GOMOKU.board = Array.from({ length: GOMOKU.size }, () => Array(GOMOKU.size).fill(0));
  GOMOKU.current = 1; GOMOKU.history = []; GOMOKU.over = false;
  GOMOKU.mode = $("#gomokuMode")?.value || "pvp";
  GOMOKU.difficulty = $("#gomokuDifficulty")?.value || "medium";
  updateGomokuStatus("黑棋先手");
  drawGomoku();
}
function updateGomokuStatus(text) {
  const s = $("#gomokuStatus"); if (s) s.textContent = text;
  const m = $("#gomokuMoveCount"); if (m) m.textContent = `${GOMOKU.history.length} 步`;
}
function drawGomoku() {
  if (!GOMOKU.ctx) return;
  const ctx = GOMOKU.ctx, { size, cell, pad } = GOMOKU;
  const w = GOMOKU.canvas.width, h = GOMOKU.canvas.height;
  const wood = ctx.createLinearGradient(0, 0, w, h); wood.addColorStop(0, "#f0d5a3"); wood.addColorStop(1, "#d9b878");
  ctx.fillStyle = wood; ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = "rgba(90,60,25,.55)"; ctx.lineWidth = 1;
  for (let i = 0; i < size; i++) {
    const x = pad + i * cell, y = pad + i * cell;
    ctx.beginPath(); ctx.moveTo(pad, y); ctx.lineTo(w - pad, y); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x, pad); ctx.lineTo(x, h - pad); ctx.stroke();
  }
  ctx.fillStyle = "rgba(70,45,20,.8)";
  [[3, 3], [3, 11], [11, 3], [11, 11], [7, 7]].forEach(([r, c]) => { ctx.beginPath(); ctx.arc(pad + c * cell, pad + r * cell, 4, 0, Math.PI * 2); ctx.fill(); });
  for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) if (GOMOKU.board[r][c]) drawStone(r, c, GOMOKU.board[r][c]);
}
function drawStone(r, c, player) {
  const ctx = GOMOKU.ctx, x = GOMOKU.pad + c * GOMOKU.cell, y = GOMOKU.pad + r * GOMOKU.cell, rad = GOMOKU.cell * 0.42;
  const g = ctx.createRadialGradient(x - rad * .35, y - rad * .35, rad * .2, x, y, rad);
  if (player === 1) { g.addColorStop(0, "#777"); g.addColorStop(1, "#111"); } else { g.addColorStop(0, "#fff"); g.addColorStop(1, "#c9c9c9"); }
  ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, rad, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = player === 1 ? "#000" : "#bbb"; ctx.lineWidth = 1; ctx.stroke();
}
function gomokuCellFromEvent(e) {
  const rect = GOMOKU.canvas.getBoundingClientRect();
  const px = (e.clientX - rect.left) * (GOMOKU.canvas.width / rect.width);
  const py = (e.clientY - rect.top) * (GOMOKU.canvas.height / rect.height);
  const c = Math.round((px - GOMOKU.pad) / GOMOKU.cell), r = Math.round((py - GOMOKU.pad) / GOMOKU.cell);
  if (r < 0 || r >= GOMOKU.size || c < 0 || c >= GOMOKU.size) return null;
  return { r, c };
}
function placeStone(r, c) {
  if (GOMOKU.over || GOMOKU.board[r][c]) return false;
  GOMOKU.board[r][c] = GOMOKU.current;
  GOMOKU.history.push({ r, c, player: GOMOKU.current });
  drawGomoku();
  if (checkWin(r, c, GOMOKU.current)) { GOMOKU.over = true; updateGomokuStatus(`🎉 ${GOMOKU.current === 1 ? "黑棋" : "白棋"}获胜！`); return true; }
  if (GOMOKU.history.length === GOMOKU.size * GOMOKU.size) { GOMOKU.over = true; updateGomokuStatus("平局"); return true; }
  GOMOKU.current = GOMOKU.current === 1 ? 2 : 1;
  updateGomokuStatus(`${GOMOKU.current === 1 ? "黑棋" : "白棋"}走棋`);
  return true;
}
function checkWin(r, c, player) {
  for (const [dr, dc] of [[0, 1], [1, 0], [1, 1], [1, -1]]) {
    let count = 1;
    for (const sign of [-1, 1]) {
      let nr = r + dr * sign, nc = c + dc * sign;
      while (nr >= 0 && nr < GOMOKU.size && nc >= 0 && nc < GOMOKU.size && GOMOKU.board[nr][nc] === player) { count++; nr += dr * sign; nc += dc * sign; }
    }
    if (count >= 5) return true;
  }
  return false;
}
function lineScore(cells, player) {
  let p = 0, o = 0, e = 0;
  for (const v of cells) { if (v === player) p++; else if (v === 0) e++; else o++; }
  if (o > 0 || p === 0) return 0;
  if (p === 5) return 1000000;
  if (p === 4 && e === 1) return 100000;
  if (p === 3 && e === 2) return 5000;
  if (p === 2 && e === 3) return 500;
  if (p === 1 && e === 4) return 50;
  return 0;
}
function evaluateCell(r, c, player) {
  let attack = 0, defense = 0, opp = player === 1 ? 2 : 1;
  for (const [dr, dc] of [[0, 1], [1, 0], [1, 1], [1, -1]]) {
    for (let start = -4; start <= 0; start++) {
      const cells = [];
      for (let k = 0; k < 5; k++) {
        const nr = r + dr * (start + k), nc = c + dc * (start + k);
        cells.push(nr < 0 || nr >= GOMOKU.size || nc < 0 || nc >= GOMOKU.size ? 3 : GOMOKU.board[nr][nc]);
      }
      attack += lineScore(cells, player);
      defense += lineScore(cells, opp);
    }
  }
  return attack + defense * 1.12 + Math.max(0, 10 - (Math.abs(r - 7) + Math.abs(c - 7)));
}
function findWinMove(player) {
  for (let r = 0; r < GOMOKU.size; r++) for (let c = 0; c < GOMOKU.size; c++) {
    if (GOMOKU.board[r][c]) continue;
    GOMOKU.board[r][c] = player; const win = checkWin(r, c, player); GOMOKU.board[r][c] = 0;
    if (win) return { r, c };
  }
  return null;
}
function hasNeighbor(r, c) {
  for (let dr = -2; dr <= 2; dr++) for (let dc = -2; dc <= 2; dc++) {
    const nr = r + dr, nc = c + dc;
    if (nr >= 0 && nr < GOMOKU.size && nc >= 0 && nc < GOMOKU.size && GOMOKU.board[nr][nc]) return true;
  }
  return false;
}
function aiMove() {
  const me = GOMOKU.current, opp = me === 1 ? 2 : 1;
  const win = findWinMove(me); if (win) return win;
  const block = findWinMove(opp); if (block) return block;
  if (GOMOKU.difficulty === "easy" && Math.random() < .7) {
    const empties = [];
    for (let r = 0; r < GOMOKU.size; r++) for (let c = 0; c < GOMOKU.size; c++) if (!GOMOKU.board[r][c] && hasNeighbor(r, c)) empties.push({ r, c });
    return empties.length ? empties[Math.floor(Math.random() * empties.length)] : { r: 7, c: 7 };
  }
  const cands = [];
  for (let r = 0; r < GOMOKU.size; r++) for (let c = 0; c < GOMOKU.size; c++) {
    if (GOMOKU.board[r][c] || !hasNeighbor(r, c)) continue;
    cands.push({ r, c, score: evaluateCell(r, c, me) });
  }
  cands.sort((a, b) => b.score - a.score);
  if (!cands.length) return { r: 7, c: 7 };
  const top = cands.slice(0, GOMOKU.difficulty === "hard" ? 3 : 6);
  const jitter = GOMOKU.difficulty === "easy" ? .35 : GOMOKU.difficulty === "medium" ? .1 : 0;
  if (jitter && Math.random() < jitter) return top[Math.floor(Math.random() * top.length)];
  return top[0];
}
function gomokuClick(e) {
  const pos = gomokuCellFromEvent(e);
  if (!pos || GOMOKU.over) return;
  if (GOMOKU.mode === "ai" && GOMOKU.current === 2) return;
  if (!placeStone(pos.r, pos.c)) return;
  if (GOMOKU.mode === "ai" && !GOMOKU.over && GOMOKU.current === 2) setTimeout(() => { const mv = aiMove(); placeStone(mv.r, mv.c); }, 240);
}
function gomokuUndo() {
  if (!GOMOKU.history.length) return;
  if (GOMOKU.mode === "ai" && GOMOKU.history.length >= 2) {
    GOMOKU.history.pop(); GOMOKU.history.pop();
    GOMOKU.board = Array.from({ length: GOMOKU.size }, () => Array(GOMOKU.size).fill(0));
    GOMOKU.history.forEach(m => (GOMOKU.board[m.r][m.c] = m.player));
    GOMOKU.current = 1;
  } else {
    const last = GOMOKU.history.pop(); GOMOKU.board[last.r][last.c] = 0; GOMOKU.current = last.player;
  }
  GOMOKU.over = false;
  updateGomokuStatus(`${GOMOKU.current === 1 ? "黑棋" : "白棋"}走棋`);
  drawGomoku();
}

/* 2048 */
function build2048(area) {
  area.innerHTML = `<div class="game-panel">
    <div class="game-controls"><span class="muted">方向键 / 滑动 移动方块</span><button class="ghost-btn" id="restart2048">重新开始</button><span class="muted" id="score2048">得分 0</span></div>
    <div class="tile2048" id="tile2048"></div>
  </div>`;
  const g = { grid: Array.from({ length: 4 }, () => Array(4).fill(0)), score: 0 };
  area._2048 = g;
  function addTile() {
    const empty = [];
    for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) if (!g.grid[r][c]) empty.push({ r, c });
    if (!empty.length) return;
    const p = empty[Math.floor(Math.random() * empty.length)];
    g.grid[p.r][p.c] = Math.random() < .9 ? 2 : 4;
  }
  function slide(row) {
    const arr = row.filter(v => v);
    for (let i = 0; i < arr.length - 1; i++) if (arr[i] === arr[i + 1]) { arr[i] *= 2; g.score += arr[i]; arr.splice(i + 1, 1); }
    while (arr.length < 4) arr.push(0);
    return arr;
  }
  function render() {
    const el = $("#tile2048");
    el.innerHTML = g.grid.flat().map(v => `<div class="tile-cell" data-v="${v || ""}">${v || ""}</div>`).join("");
    $("#score2048").textContent = `得分 ${g.score}`;
  }
  function move(dir) {
    const old = JSON.stringify(g.grid);
    if (dir === "left") g.grid = g.grid.map(slide);
    else if (dir === "right") g.grid = g.grid.map(r => slide(r.reverse()).reverse());
    else if (dir === "up") { for (let c = 0; c < 4; c++) { const col = slide(g.grid.map(r => r[c])); g.grid.forEach((r, i) => (r[c] = col[i])); } }
    else if (dir === "down") { for (let c = 0; c < 4; c++) { const col = slide(g.grid.map(r => r[c]).reverse()).reverse(); g.grid.forEach((r, i) => (r[c] = col[i])); } }
    if (JSON.stringify(g.grid) !== old) addTile();
    render();
  }
  $("#restart2048").addEventListener("click", () => { g.grid = Array.from({ length: 4 }, () => Array(4).fill(0)); g.score = 0; addTile(); addTile(); render(); });
  if (_2048KeyHandler) document.removeEventListener("keydown", _2048KeyHandler);
  _2048KeyHandler = function onKey(e) {
    if (currentGame !== "2048") return;
    const map = { ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down" };
    if (map[e.key]) { e.preventDefault(); move(map[e.key]); }
  };
  document.addEventListener("keydown", _2048KeyHandler);
  addTile(); addTile(); render();
}

/* 扫雷 */
function buildMines(area) {
  area.innerHTML = `<div class="game-panel">
    <div class="game-controls"><button class="ghost-btn" id="restartMines">重新开始</button><span class="muted" id="minesStatus">左键翻开 · 右键插旗</span></div>
    <div class="mines-board" id="minesBoard"></div>
  </div>`;
  const R = 9, C = 9, M = 10;
  let board, revealed, flags, over;
  function start() {
    board = Array.from({ length: R }, () => Array(C).fill(0));
    revealed = Array.from({ length: R }, () => Array(C).fill(false));
    flags = Array.from({ length: R }, () => Array(C).fill(false));
    over = false;
    let placed = 0;
    while (placed < M) {
      const r = Math.floor(Math.random() * R), c = Math.floor(Math.random() * C);
      if (board[r][c] === -1) continue;
      board[r][c] = -1; placed++;
    }
    for (let r = 0; r < R; r++) for (let c = 0; c < C; c++) {
      if (board[r][c] === -1) continue;
      let n = 0;
      for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
        const nr = r + dr, nc = c + dc;
        if (nr >= 0 && nr < R && nc >= 0 && nc < C && board[nr][nc] === -1) n++;
      }
      board[r][c] = n;
    }
    render();
  }
  function render() {
    const el = $("#minesBoard");
    el.style.gridTemplateColumns = `repeat(${C}, 30px)`;
    el.innerHTML = "";
    for (let r = 0; r < R; r++) for (let c = 0; c < C; c++) {
      const cell = document.createElement("div");
      cell.className = "mine-cell";
      if (flags[r][c] && !revealed[r][c]) { cell.classList.add("flag"); cell.textContent = "🚩"; }
      else if (revealed[r][c]) {
        cell.classList.add("revealed");
        if (board[r][c] === -1) { cell.classList.add("mine"); cell.textContent = "💣"; }
        else if (board[r][c] > 0) cell.textContent = board[r][c];
      }
      cell.addEventListener("click", () => reveal(r, c));
      cell.addEventListener("contextmenu", e => { e.preventDefault(); if (!over && !revealed[r][c]) { flags[r][c] = !flags[r][c]; render(); } });
      el.appendChild(cell);
    }
    $("#minesStatus").textContent = over ? "游戏结束" : "左键翻开 · 右键插旗";
  }
  function reveal(r, c) {
    if (over || flags[r][c] || revealed[r][c]) return;
    revealed[r][c] = true;
    if (board[r][c] === -1) { over = true; for (let i = 0; i < R; i++) for (let j = 0; j < C; j++) if (board[i][j] === -1) revealed[i][j] = true; toast("踩到地雷了"); }
    else if (board[r][c] === 0) {
      for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
        const nr = r + dr, nc = c + dc;
        if (nr >= 0 && nr < R && nc >= 0 && nc < C) reveal(nr, nc);
      }
    }
    render();
  }
  $("#restartMines").addEventListener("click", start);
  start();
}

/* ============================================================
 * 音乐
 * ============================================================ */
let musicTracks = [];
let currentTrack = null;

async function loadMusic() {
  try {
    const data = await api("/api/music");
    musicTracks = data.tracks || [];
    renderMusicList();
    if (musicTracks.length && !currentTrack) playTrack(musicTracks[0], false);
  } catch (err) {
    $("#musicSub").textContent = "读取音乐文件夹失败，请在设置中配置";
  }
}

function renderMusicList() {
  $("#musicList").innerHTML = musicTracks.map(t => `<button class="music-track ${currentTrack === t.path ? "on" : ""}" data-path="${esc(t.path)}">${esc(t.name)}</button>`).join("");
  $$("#musicList .music-track").forEach(b => b.addEventListener("click", () => playTrack({ path: b.dataset.path, name: b.textContent })));
}

function playTrack(track, autoplay = true) {
  if (!track) return;
  currentTrack = track.path;
  const audio = $("#audioPlayer");
  audio.src = `/api/music/stream?path=${encodeURIComponent(track.path)}`;
  $("#musicTitle").textContent = track.name;
  $("#musicSub").textContent = "本地音乐";
  if (autoplay) audio.play().catch(() => {});
  $("#musicToggle").textContent = "⏸";
  renderMusicList();
}

$("#musicToggle").addEventListener("click", () => {
  const audio = $("#audioPlayer");
  if (audio.paused) { audio.play().catch(() => {}); $("#musicToggle").textContent = "⏸"; }
  else { audio.pause(); $("#musicToggle").textContent = "▶"; }
});
$("#musicBtn").addEventListener("click", () => $("#musicToggle").click());

/* ============================================================
 * 设置
 * ============================================================ */
async function loadSettingsUI() {
  try {
    const data = await api("/api/settings");
    settingsState = data;
    $("#settingsBaseUrl").value = data.base_url || "";
    $("#settingsModel").value = data.model || "";
    $("#settingsTemperature").value = data.temperature ?? 0.8;
    $("#temperatureValue").textContent = data.temperature ?? 0.8;
    $("#settingsApiKey").placeholder = data.has_api_key ? "已保存（输入新值可覆盖）" : "sk-...";
    $("#settingsMusicFolder").value = data.music_folder || "";
    $("#settingsDataFolder").value = data.data_folder || "程序目录/data/";
    $("#settingsCommentsEnabled").checked = data.comments_enabled !== false;
    $("#commentsToggle").checked = data.comments_enabled !== false;
  } catch {}
}

async function saveSettings(extra = {}, toastMsg = true) {
  const body = {
    base_url: $("#settingsBaseUrl").value.trim(),
    model: $("#settingsModel").value.trim(),
    temperature: parseFloat($("#settingsTemperature").value),
    music_folder: $("#settingsMusicFolder").value.trim(),
    data_folder: $("#settingsDataFolder").value.trim(),
    comments_enabled: $("#settingsCommentsEnabled").checked,
    ...extra,
  };
  const key = $("#settingsApiKey").value.trim();
  if (key) body.api_key = key;
  try {
    settingsState = await api("/api/settings", { method: "POST", body });
    if (toastMsg) toast("设置已保存");
  } catch (err) {
    toast(err.message);
  }
}

$("#saveSettingsBtn").addEventListener("click", async () => {
  await saveSettings({}, true);
  $("#settingsModal").hidden = true;
  loadMusic();
});
$("#testApiBtn").addEventListener("click", async () => {
  $("#testResult").textContent = "连接中…";
  try {
    const res = await api("/api/chat/test", { method: "POST", body: {} });
    $("#testResult").textContent = res.ok ? "✓ 连接成功" : `✕ ${res.error}`;
  } catch (err) { $("#testResult").textContent = `✕ ${err.message}`; }
});
$("#settingsTemperature").addEventListener("input", () => { $("#temperatureValue").textContent = $("#settingsTemperature").value; });

/* ============================================================
 * 初始化
 * ============================================================ */
async function boot() {
  loadAvatars();
  $("#diaryDate").value = selectedDate;
  renderMoodPicker();
  renderWeatherPicker();
  applyMood("calm");
  updatePreview();
  try {
    await Promise.all([loadDiaryEntries(), loadBots(), loadSettingsUI()]);
    await loadCalendarMonth(calCursor.getFullYear(), calCursor.getMonth() + 1);
    await renderDayExtra(selectedDate);
  } catch (err) {
    toast(`加载失败：${err.message}`);
  }
  loadMusic();
  updateCompanionHead(); // 召唤按钮显示主角头部形象
  // 加载 AI 记忆（历史聊天记录），依赖 bots 已加载
  loadChatHistory().catch(() => {});
  // 初始化 Live2D 动漫角色（异步、不阻塞；失败自动降级）
  Live2D.bindVisibility();
  Live2D.init().catch(() => {});
}

boot();
