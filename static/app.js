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
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function pad2(n) {
  return String(n).padStart(2, "0");
}

function fmtDate(d) {
  const x = new Date(d);
  return `${x.getFullYear()}-${pad2(x.getMonth() + 1)}-${pad2(x.getDate())}`;
}

function todayStr() {
  return fmtDate(new Date());
}

function fmtCN(d) {
  const x = new Date(d);
  return `${x.getMonth() + 1}月${x.getDate()}日 周${"日一二三四五六"[x.getDay()]}`;
}

async function api(url, options = {}) {
  const opts = { headers: { "Content-Type": "application/json" }, ...options };
  if (opts.body && typeof opts.body !== "string") {
    opts.body = JSON.stringify(opts.body);
  }
  const res = await fetch(url, opts);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `请求失败（${res.status}）`);
  return data;
}

function debounce(fn, wait = 250) {
  let t;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), wait);
  };
}

/* 极简 Markdown（安全转义后渲染） */
function renderMarkdown(src) {
  const text = String(src ?? "");
  if (!text.trim()) return '<p class="empty-hint">写下的内容会在这里实时预览。</p>';
  const lines = text.split("\n");
  const out = [];
  let listBuf = null; // {type, items}
  let codeBuf = [];
  let quoteBuf = [];

  const flushList = () => {
    if (!listBuf) return;
    out.push(`<${listBuf.type}>${listBuf.items.map((i) => `<li>${i}</li>`).join("")}</${listBuf.type}>`);
    listBuf = null;
  };
  const flushCode = () => {
    if (!codeBuf.length) return;
    out.push(`<pre><code>${codeBuf.map(esc).join("\n")}</code></pre>`);
    codeBuf = [];
  };
  const flushQuote = () => {
    if (!quoteBuf.length) return;
    out.push(`<blockquote>${quoteBuf.map(inline).join("<br>")}</blockquote>`);
    quoteBuf = [];
  };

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
    if (line.trim().startsWith("```")) {
      flushList(); flushQuote();
      if (codeBuf.length) flushCode();
      continue;
    }
    if (codeBuf.length) {
      codeBuf.push(line);
      continue;
    }
    if (/^>\s?/.test(line)) {
      flushList();
      quoteBuf.push(line.replace(/^>\s?/, ""));
      continue;
    }
    if (/^\s*[-*]\s+/.test(line)) {
      flushQuote();
      listBuf = listBuf || { type: "ul", items: [] };
      listBuf.items.push(inline(line.replace(/^\s*[-*]\s+/, "")));
      continue;
    }
    if (/^\s*\d+[.、]\s+/.test(line)) {
      flushQuote();
      listBuf = listBuf || { type: "ol", items: [] };
      listBuf.items.push(inline(line.replace(/^\s*\d+[.、]\s+/, "")));
      continue;
    }
    flushList(); flushQuote();
    if (!line.trim()) continue;
    let m = line.match(/^(#{1,3})\s+(.*)$/);
    if (m) {
      const lvl = m[1].length;
      out.push(`<h${lvl}>${inline(m[2])}</h${lvl}>`);
    } else {
      out.push(`<p>${inline(line)}</p>`);
    }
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
  const mood = MOODS.find((m) => m.id === moodId) || MOODS.find((m) => m.id === "calm");
  document.body.dataset.mood = mood.id;
  $("#moodIndicator").textContent = `${mood.emoji} ${mood.label}`;
}

/* ============================================================
 * 导航
 * ============================================================ */
const PAGE_TITLES = { diary: "日记本", robots: "机器人伙伴", gomoku: "五子棋" };
function switchPage(name) {
  $$(".nav-item").forEach((b) => b.classList.toggle("is-active", b.dataset.page === name));
  $$(".page").forEach((p) => p.classList.toggle("is-active", p.id === `page-${name}`));
  $("#pageTitle").textContent = PAGE_TITLES[name];
  $("#sidebar").classList.remove("open");
  if (name === "gomoku") drawGomoku();
  if (name === "robots") renderStage();
}
$$(".nav-item").forEach((b) => b.addEventListener("click", () => switchPage(b.dataset.page)));
$("#mobileMenuBtn").addEventListener("click", () => $("#sidebar").classList.toggle("open"));
$("#todayChip").textContent = fmtCN(new Date());

/* ============================================================
 * 日记
 * ============================================================ */
let diaryEntries = [];
let calCursor = new Date(); // 当前显示的月份
let selectedDate = todayStr();
let editingEntry = null;
let currentTags = [];
let currentMood = "calm";
let currentWeather = "☀️";

async function loadDiaryEntries() {
  const data = await api("/api/diary");
  diaryEntries = data.entries || [];
  renderCalendar();
  renderMonthList();
}

function renderCalendar() {
  const year = calCursor.getFullYear();
  const month = calCursor.getMonth();
  $("#calTitle").textContent = `${year}年${month + 1}月`;
  const first = new Date(year, month, 1);
  const startWeekday = first.getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const daysInPrev = new Date(year, month, 0).getDate();

  const byDate = new Map();
  diaryEntries.forEach((e) => {
    byDate.set(e.date, e);
  });

  const html = ['<div class="weekdays">'];
  "日一二三四五六".split("").forEach((w) => html.push(`<div class="weekday">${w}</div>`));
  html.push("</div><div class='days'>");

  const totalCells = Math.ceil((startWeekday + daysInMonth) / 7) * 7;
  for (let i = 0; i < totalCells; i++) {
    const dayNum = i - startWeekday + 1;
    let dateStr;
    let cls = "day-cell";
    if (dayNum < 1) {
      const d = daysInPrev + dayNum;
      dateStr = fmtDate(new Date(year, month - 1, d));
      cls += " out";
    } else if (dayNum > daysInMonth) {
      const d = dayNum - daysInMonth;
      dateStr = fmtDate(new Date(year, month + 1, d));
      cls += " out";
    } else {
      dateStr = fmtDate(new Date(year, month, dayNum));
    }
    if (dateStr === todayStr()) cls += " today";
    if (dateStr === selectedDate) cls += " selected";
    const entry = byDate.get(dateStr);
    const moodEmoji = entry && entry.mood ? MOODS.find((m) => m.id === entry.mood)?.emoji : "";
    const dot = entry ? `<span class="mood-dot">${moodEmoji || "·"}</span>` : "";
    html.push(
      `<div class="${cls}" data-date="${dateStr}">${dayNum < 1 ? daysInPrev + dayNum : dayNum > daysInMonth ? dayNum - daysInMonth : dayNum}${dot}</div>`
    );
  }
  html.push("</div>");
  $("#calendar").innerHTML = html.join("");
  $$("#calendar .day-cell").forEach((cell) =>
    cell.addEventListener("click", () => selectDate(cell.dataset.date, true))
  );
}

function renderMonthList() {
  const year = calCursor.getFullYear();
  const month = calCursor.getMonth();
  const list = diaryEntries
    .filter((e) => {
      const d = new Date(e.date);
      return d.getFullYear() === year && d.getMonth() === month;
    })
    .sort((a, b) => a.date.localeCompare(b.date));
  const el = $("#monthList");
  if (!list.length) {
    el.innerHTML = '<p class="muted" style="padding:14px">这个月还没有日记。</p>';
    return;
  }
  el.innerHTML = list
    .map((e) => {
      const mood = MOODS.find((m) => m.id === e.mood);
      const title = e.title || e.preview || "（无标题）";
      return `<div class="month-entry" data-id="${e.id}" data-date="${e.date}">
        <span class="date-badge">${e.date.slice(5)}</span>
        <span class="entry-mood">${mood?.emoji || "📄"}</span>
        <span class="entry-title">${esc(title)}</span>
      </div>`;
    })
    .join("");
  $$("#monthList .month-entry").forEach((row) =>
    row.addEventListener("click", () => selectDate(row.dataset.date, true))
  );
}

async function selectDate(dateStr, fromCalendar = false) {
  selectedDate = dateStr;
  const parts = dateStr.split("-").map(Number);
  if (fromCalendar) {
    calCursor = new Date(parts[0], parts[1] - 1, 1);
    renderCalendar();
    renderMonthList();
  }
  $("#diaryDate").value = dateStr;
  const entry = diaryEntries.find((e) => e.date === dateStr);
  if (entry) {
    await openEntry(entry);
  } else {
    resetEditor(dateStr);
  }
}

async function openEntry(entry) {
  const full = await api(`/api/diary/${entry.id}`);
  editingEntry = full.entry;
  $("#diaryDate").value = editingEntry.date;
  $("#diaryTitle").value = editingEntry.title || "";
  $("#diaryContent").value = editingEntry.content || "";
  currentTags = Array.isArray(editingEntry.tags) ? editingEntry.tags.slice() : [];
  currentMood = editingEntry.mood || "calm";
  currentWeather = editingEntry.weather || "☀️";
  renderTags();
  renderMoodPicker();
  renderWeatherPicker();
  applyMood(currentMood);
  updatePreview();
  setSaveState("已载入");
}

function resetEditor(dateStr) {
  editingEntry = null;
  $("#diaryDate").value = dateStr;
  $("#diaryTitle").value = "";
  $("#diaryContent").value = "";
  currentTags = [];
  currentMood = "calm";
  currentWeather = "☀️";
  renderTags();
  renderMoodPicker();
  renderWeatherPicker();
  applyMood(currentMood);
  updatePreview();
  setSaveState("");
}

function renderMoodPicker() {
  $("#moodPicker").innerHTML = MOODS.map(
    (m) =>
      `<button class="mood-btn ${m.id === currentMood ? "on" : ""}" data-mood="${m.id}" title="${m.label}">${m.emoji}</button>`
  ).join("");
  $$("#moodPicker .mood-btn").forEach((b) =>
    b.addEventListener("click", () => {
      currentMood = b.dataset.mood;
      applyMood(currentMood);
      renderMoodPicker();
      markDirty();
    })
  );
}

function renderWeatherPicker() {
  $("#weatherPicker").innerHTML = WEATHERS.map(
    (w) => `<button class="weather-btn ${w === currentWeather ? "on" : ""}" data-weather="${w}">${w}</button>`
  ).join("");
  $$("#weatherPicker .weather-btn").forEach((b) =>
    b.addEventListener("click", () => {
      currentWeather = b.dataset.weather;
      renderWeatherPicker();
      markDirty();
    })
  );
}

function renderTags() {
  $("#tagList").innerHTML = currentTags
    .map((t) => `<span class="tag-chip">#${esc(t)}<span class="x" data-tag="${esc(t)}">×</span></span>`)
    .join("");
  $$("#tagList .x").forEach((x) =>
    x.addEventListener("click", () => {
      currentTags = currentTags.filter((t) => t !== x.dataset.tag);
      renderTags();
      markDirty();
    })
  );
}

function updatePreview() {
  const title = $("#diaryTitle").value.trim();
  const content = $("#diaryContent").value;
  const count = content.replace(/\s/g, "").length;
  $("#wordCount").textContent = `${count} 字`;
  $("#previewDate").textContent = `${$("#diaryDate").value} · ${currentMood ? MOODS.find((m) => m.id === currentMood)?.emoji : ""} ${currentWeather}`;
  let html = "";
  if (title) html += `<h1>${esc(title)}</h1>`;
  html += renderMarkdown(content);
  $("#diaryPreview").innerHTML = html;
}

function setSaveState(text) {
  $("#saveState").textContent = text;
}

function markDirty() {
  setSaveState("未保存");
}

async function saveEntry() {
  const date = $("#diaryDate").value || todayStr();
  const body = {
    date,
    title: $("#diaryTitle").value,
    content: $("#diaryContent").value,
    mood: currentMood,
    weather: currentWeather,
    tags: currentTags,
  };
  if (!body.content.trim() && !body.title.trim()) {
    toast("先写点什么再保存吧～");
    return;
  }
  try {
    if (editingEntry) {
      const data = await api(`/api/diary/${editingEntry.id}`, { method: "PUT", body });
      editingEntry = data.entry;
    } else {
      const data = await api("/api/diary", { method: "POST", body });
      editingEntry = data.entry;
    }
    setSaveState("已保存 ✓");
    toast("日记已保存");
    await loadDiaryEntries();
    selectDate(date);
    renderCalendar();
    renderMonthList();
  } catch (err) {
    toast(err.message);
  }
}

async function deleteEntry() {
  if (!editingEntry) {
    toast("这篇日记还没有保存内容");
    return;
  }
  if (!confirm("确定要删除这篇日记吗？删除后无法恢复。")) return;
  await api(`/api/diary/${editingEntry.id}`, { method: "DELETE" });
  toast("已删除");
  await loadDiaryEntries();
  resetEditor(selectedDate);
  renderCalendar();
  renderMonthList();
}

function renderSearchResults() {
  const q = $("#searchInput").value.trim().toLowerCase();
  const box = $("#searchResults");
  if (!q) {
    box.innerHTML = "";
    return;
  }
  const results = diaryEntries.filter((e) => {
    const moodLabel = MOODS.find((m) => m.id === e.mood)?.label || "";
    const hay = `${e.date} ${e.title || ""} ${e.content || ""} ${e.preview || ""} ${(e.tags || []).join(" ")} ${moodLabel}`.toLowerCase();
    return hay.includes(q);
  });
  if (!results.length) {
    box.innerHTML = '<p class="muted" style="padding:12px">没有找到相关内容。</p>';
    return;
  }
  box.innerHTML = results
    .slice(0, 50)
    .map((e) => {
      const mood = MOODS.find((m) => m.id === e.mood)?.emoji || "📄";
      return `<div class="search-result" data-date="${e.date}">
        <span class="res-date">${e.date}</span>
        <span class="res-mood">${mood}</span>
        <span class="res-title">${esc(e.title || "（无标题）")}</span>
        <span class="res-preview">${esc(e.preview || "")}</span>
      </div>`;
    })
    .join("");
  $$("#searchResults .search-result").forEach((row) =>
    row.addEventListener("click", () => selectDate(row.dataset.date, true))
  );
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
    const text = await file.text();
    const data = JSON.parse(text);
    const res = await api("/api/import", { method: "POST", body: data });
    toast(`成功导入 ${res.imported} 篇日记`);
    await loadDiaryEntries();
    renderCalendar();
    renderMonthList();
  } catch (err) {
    toast(`导入失败：${err.message}`);
  }
}

/* 日记事件绑定 */
$("#prevMonth").addEventListener("click", () => {
  calCursor.setMonth(calCursor.getMonth() - 1);
  renderCalendar();
  renderMonthList();
});
$("#nextMonth").addEventListener("click", () => {
  calCursor.setMonth(calCursor.getMonth() + 1);
  renderCalendar();
  renderMonthList();
});
$("#todayBtn").addEventListener("click", () => {
  calCursor = new Date();
  selectDate(todayStr());
  renderCalendar();
  renderMonthList();
});
$("#saveEntryBtn").addEventListener("click", saveEntry);
$("#deleteEntryBtn").addEventListener("click", deleteEntry);
$("#diaryTitle").addEventListener("input", () => { updatePreview(); markDirty(); });
$("#diaryContent").addEventListener("input", () => { updatePreview(); markDirty(); });
$("#diaryDate").addEventListener("change", () => {
  selectedDate = $("#diaryDate").value;
  markDirty();
});
$("#tagInput").addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    const v = $("#tagInput").value.trim();
    if (v && !currentTags.includes(v)) {
      currentTags.push(v);
      renderTags();
      markDirty();
    }
    $("#tagInput").value = "";
  }
});
$("#searchInput").addEventListener("input", debounce(renderSearchResults, 180));
$("#exportBtn").addEventListener("click", exportDiary);
$("#importBtn").addEventListener("click", () => $("#importFile").click());
$("#importFile").addEventListener("change", (e) => {
  importDiary(e.target.files[0]);
  e.target.value = "";
});

/* ============================================================
 * 机器人
 * ============================================================ */
let bots = {};
let selectedBots = new Set(["nuan"]);
let chatAbort = null;

function botSVG(bot) {
  const c = bot.color;
  const c2 = bot.color2;
  const g1 = `g1-${bot.id}`;
  const g2 = `g2-${bot.id}`;
  const variants = {
    nuan: `
      <g class="bob">
        <line x1="50" y1="18" x2="50" y2="34" stroke="${c}" stroke-width="4" stroke-linecap="round"/>
        <circle cx="50" cy="15" r="6" fill="${c2}"/>
        <rect x="24" y="30" width="52" height="44" rx="20" fill="${c}" opacity=".18"/>
        <rect x="24" y="30" width="52" height="44" rx="20" fill="url(#g1)" />
        <rect x="20" y="26" width="60" height="50" rx="22" fill="${c}"/>
        <rect x="20" y="26" width="60" height="50" rx="22" fill="url(#g2)"/>
        <circle class="blink" cx="38" cy="46" r="4.5" fill="#fff"/>
        <circle class="blink" cx="62" cy="46" r="4.5" fill="#fff"/>
        <circle cx="38" cy="46" r="2" fill="#333"/>
        <circle cx="62" cy="46" r="2" fill="#333"/>
        <path d="M43 55 Q50 59 57 55" stroke="#fff" stroke-width="2.5" fill="none" stroke-linecap="round"/>
        <circle cx="34" cy="55" r="3" fill="#ff9db0" opacity=".9"/>
        <circle cx="66" cy="55" r="3" fill="#ff9db0" opacity=".9"/>
      </g>
      <rect x="34" y="74" width="32" height="24" rx="9" fill="${c}"/>
      <g class="arm-l"><rect x="16" y="76" width="8" height="20" rx="4" fill="${c}"/></g>
      <g class="arm-r"><rect x="76" y="76" width="8" height="20" rx="4" fill="${c}"/></g>
      <rect x="38" y="96" width="10" height="8" rx="3" fill="${c2}"/>
      <rect x="52" y="96" width="10" height="8" rx="3" fill="${c2}"/>`,
    logic: `
      <g class="bob">
        <line x1="50" y1="18" x2="50" y2="30" stroke="${c}" stroke-width="4" stroke-linecap="round"/>
        <circle cx="50" cy="14" r="5" fill="${c2}"/>
        <rect x="22" y="28" width="56" height="50" rx="12" fill="${c}"/>
        <rect x="22" y="28" width="56" height="50" rx="12" fill="url(#g2)"/>
        <rect x="30" y="36" width="40" height="18" rx="5" fill="#eaf4ff" stroke="${c2}" stroke-width="2"/>
        <circle class="blink" cx="41" cy="45" r="4" fill="#234"/>
        <circle class="blink" cx="59" cy="45" r="4" fill="#234"/>
        <line x1="30" y1="45" x2="34" y2="45" stroke="${c2}" stroke-width="2"/>
        <line x1="66" y1="45" x2="70" y2="45" stroke="${c2}" stroke-width="2"/>
        <line x1="44" y1="54" x2="56" y2="54" stroke="#eaf4ff" stroke-width="3" stroke-linecap="round"/>
      </g>
      <rect x="34" y="76" width="32" height="24" rx="6" fill="${c}"/>
      <g class="arm-l"><rect x="17" y="78" width="8" height="18" rx="4" fill="${c}"/></g>
      <g class="arm-r"><rect x="75" y="78" width="8" height="18" rx="4" fill="${c}"/></g>
      <rect x="39" y="96" width="22" height="7" rx="3" fill="${c2}"/>`,
    nova: `
      <g class="bob">
        <line x1="50" y1="16" x2="50" y2="26" stroke="${c}" stroke-width="4" stroke-linecap="round"/>
        <path d="M50 6 l2.5 5 5 2.5 -5 2.5 -2.5 5 -2.5 -5 -5 -2.5 5 -2.5 z" fill="${c2}"/>
        <circle cx="50" cy="48" r="26" fill="${c}"/>
        <circle cx="50" cy="48" r="26" fill="url(#g2)"/>
        <path d="M38 45 l2 4 5 0 -4 3 1.5 5 -4.5 -3 -4.5 3 1.5 -5 -4 -3 5 0 z" fill="#fff"/>
        <path d="M62 45 l2 4 5 0 -4 3 1.5 5 -4.5 -3 -4.5 3 1.5 -5 -4 -3 5 0 z" fill="#fff"/>
        <path d="M44 58 Q50 62 56 58" stroke="#fff" stroke-width="2.5" fill="none" stroke-linecap="round"/>
      </g>
      <rect x="34" y="72" width="32" height="26" rx="14" fill="${c}"/>
      <g class="arm-l"><rect x="16" y="75" width="9" height="20" rx="4.5" fill="${c}"/></g>
      <g class="arm-r"><rect x="75" y="75" width="9" height="20" rx="4.5" fill="${c}"/></g>
      <circle cx="42" cy="96" r="5" fill="${c2}"/>
      <circle cx="58" cy="96" r="5" fill="${c2}"/>`,
    sassy: `
      <g class="bob">
        <line x1="50" y1="16" x2="50" y2="24" stroke="${c}" stroke-width="4" stroke-linecap="round"/>
        <circle cx="50" cy="12" r="5" fill="${c2}"/>
        <rect x="20" y="24" width="60" height="50" rx="16" fill="${c}"/>
        <rect x="20" y="24" width="60" height="50" rx="16" fill="url(#g2)"/>
        <path d="M34 43 l10 3 -10 3 z" fill="#fff"/>
        <path d="M66 43 l-10 3 10 3 z" fill="#fff"/>
        <path d="M36 44 q4 -3 8 0 M56 44 q4 -3 8 0" stroke="#fff" stroke-width="2" fill="none" stroke-linecap="round"/>
        <path d="M42 57 Q50 52 58 57" stroke="#fff" stroke-width="3" fill="none" stroke-linecap="round"/>
      </g>
      <rect x="34" y="74" width="32" height="24" rx="10" fill="${c}"/>
      <g class="arm-l"><rect x="16" y="76" width="8" height="20" rx="4" fill="${c}"/></g>
      <g class="arm-r"><rect x="76" y="76" width="8" height="20" rx="4" fill="${c}"/></g>
      <rect x="38" y="96" width="24" height="7" rx="3" fill="${c2}"/>`,
  };
  const body = (variants[bot.id] || variants.nuan)
    .replaceAll("url(#g1)", `url(#${g1})`)
    .replaceAll("url(#g2)", `url(#${g2})`);
  return `
    <svg class="bot-svg" viewBox="0 0 100 106" xmlns="http://www.w3.org/2000/svg" aria-label="${esc(bot.name)}">
      <defs>
        <linearGradient id="${g1}" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stop-color="${c2}" stop-opacity=".9"/><stop offset="1" stop-color="${c}"/>
        </linearGradient>
        <linearGradient id="${g2}" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stop-color="#ffffff" stop-opacity=".35"/><stop offset="1" stop-color="#000000" stop-opacity=".08"/>
        </linearGradient>
      </defs>
      ${body}
    </svg>`;
}

async function loadBots() {
  const data = await api("/api/bots");
  bots = data.bots || {};
  renderBotGallery();
  renderStage();
}

function renderBotGallery() {
  const el = $("#botGallery");
  el.innerHTML = Object.values(bots)
    .map(
      (b) => `<div class="bot-gallery-item ${selectedBots.has(b.id) ? "on" : "off"}" data-id="${b.id}">
        <div class="bot-avatar-sm">${botSVG(b)}</div>
        <div class="bot-name-sm">${b.emoji} ${esc(b.name)}</div>
        <div class="bot-title-sm">${esc(b.title)}</div>
        <div class="bot-check">${selectedBots.has(b.id) ? "✓ 已出现" : "点击出现"}</div>
      </div>`
    )
    .join("");
  $$("#botGallery .bot-gallery-item").forEach((item) =>
    item.addEventListener("click", () => toggleBot(item.dataset.id))
  );
}

function toggleBot(id) {
  if (selectedBots.has(id)) {
    if (selectedBots.size === 1) {
      toast("至少保留一个机器人伙伴");
      return;
    }
    selectedBots.delete(id);
  } else {
    selectedBots.add(id);
  }
  renderBotGallery();
  renderStage();
  updateChatHint();
}

function renderStage() {
  const el = $("#botStage");
  const list = [...selectedBots].map((id) => bots[id]).filter(Boolean);
  if (!list.length) {
    el.innerHTML = '<div class="stage-empty">点上面的头像，让机器人伙伴们出现吧</div>';
    return;
  }
  el.innerHTML = list
    .map(
      (b) => `<div class="stage-bot" data-bot="${b.id}">
        <div class="bot-avatar-lg">${botSVG(b)}</div>
        <div class="bot-name-lg">${b.emoji} ${esc(b.name)}</div>
        <div class="typing-bubble" data-bubble="${b.id}"><span class="typing-dots" hidden><span></span><span></span><span></span></span><span class="bubble-text">你好呀～</span></div>
      </div>`
    )
    .join("");
}

function updateChatHint() {
  const names = [...selectedBots].map((id) => bots[id]?.name).filter(Boolean);
  $("#chatModeHint").textContent =
    selectedBots.size > 1 ? `和 ${names.join("、")} 一起聊天，也可以让它们互相聊天` : `和 ${names[0]} 单独聊天`;
}

function addMessage(role, text, bot = null, markdown = true) {
  const log = $("#chatLog");
  const div = document.createElement("div");
  div.className = `msg ${role}`;
  const avatar = role === "user" ? '<div class="avatar">🙋</div>' : `<div class="avatar">${botSVG(bot)}</div>`;
  const inner = markdown ? `<div class="markdown-body">${renderMarkdown(text)}</div>` : esc(text);
  const label = role === "user" ? "我" : `${bot.emoji} ${esc(bot.name)}`;
  div.innerHTML = `${avatar}<div class="bubble-wrap"><div class="bubble">${inner}</div><div class="meta"><span>${label}</span><span>${new Date().toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })}</span></div></div>`;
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

function setBubbleText(botId, text) {
  const bubble = $(`[data-bubble="${botId}"]`);
  if (!bubble) return;
  const dots = bubble.querySelector(".typing-dots");
  const txt = bubble.querySelector(".bubble-text");
  dots.hidden = true;
  txt.textContent = text;
  bubble.closest(".stage-bot").classList.remove("speaking");
}

function startTyping(botId) {
  const bubble = $(`[data-bubble="${botId}"]`);
  if (!bubble) return;
  const dots = bubble.querySelector(".typing-dots");
  const txt = bubble.querySelector(".bubble-text");
  dots.hidden = false;
  txt.textContent = "";
  bubble.closest(".stage-bot").classList.add("speaking");
}

async function streamSSE(url, body, handlers, signal) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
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
        else if (line.startsWith("data:")) {
          try { evt.data = JSON.parse(line.slice(5).trim()); } catch {}
        }
      }
      if (handlers[evt.event]) handlers[evt.event](evt.data);
    }
  }
}

async function sendChat() {
  const input = $("#chatInput");
  const text = input.value.trim();
  if (!text) return;
  if (!selectedBots.size) {
    toast("先选择至少一个机器人");
    return;
  }
  input.value = "";
  addMessage("user", text);
  chatAbort = new AbortController();
  $("#stopChatBtn").hidden = false;
  $("#sendChatBtn").disabled = true;
  const tasks = [...selectedBots].map(async (botId) => {
    const bot = bots[botId];
    startTyping(botId);
    const div = addMessage("assistant", "", bot, false);
    const bubbleText = div.querySelector(".bubble");
    let acc = "";
    try {
      await streamSSE(
        "/api/chat/stream",
        { bot: botId, messages: [{ role: "user", content: text }] },
        {
          token: (d) => {
            acc += d.text || "";
            setBubbleText(botId, acc);
            bubbleText.innerHTML = `<div class="markdown-body">${renderMarkdown(acc)}</div>`;
            $("#chatLog").scrollTop = $("#chatLog").scrollHeight;
          },
          error: (d) => {
            bubbleText.textContent = `⚠️ ${d.message}`;
            setBubbleText(botId, "出错了");
          },
        },
        chatAbort.signal
      );
    } catch (err) {
      if (err.name !== "AbortError") {
        bubbleText.textContent = `⚠️ ${err.message}`;
      }
    } finally {
      const stageBot = $(`.stage-bot[data-bot="${botId}"]`);
      stageBot?.classList.remove("speaking");
      const dots = $(`[data-bubble="${botId}"] .typing-dots`);
      if (dots) dots.hidden = true;
    }
  });
  await Promise.all(tasks);
  chatAbort = null;
  $("#stopChatBtn").hidden = true;
  $("#sendChatBtn").disabled = false;
}

async function startInterbot() {
  if (chatAbort) return;
  if (selectedBots.size < 2) {
    toast("至少选择两个机器人，才能让它们互相聊天");
    return;
  }
  const topic = $("#chatInput").value.trim() || "聊聊最近的生活、心情和一件有趣的小事";
  $("#chatInput").value = "";
  chatAbort = new AbortController();
  $("#stopChatBtn").hidden = false;
  $("#interbotBtn").disabled = true;
  $("#sendChatBtn").disabled = true;
  const botIds = [...selectedBots];
  addGroupNote(`🤝 ${botIds.map((id) => bots[id].name).join("、")} 开始群聊：${topic}`);
  botIds.forEach(startTyping);
  try {
    await streamSSE(
      "/api/bots/dialogue/stream",
      { bots: botIds, topic, turns: 8 },
      {
        token: (d) => {
          const bot = bots[d.bot];
          const bubble = $(`[data-bubble="${d.bot}"] .bubble-text`);
          if (bubble) {
            const dots = $(`[data-bubble="${d.bot}"] .typing-dots`);
            if (dots) dots.hidden = true;
            bubble.textContent += d.text || "";
          }
        },
        turn_end: (d) => {
          const bot = bots[d.bot];
          const div = addMessage("assistant", d.text, bot);
          div.classList.add("interbot");
        },
        error: (d) => addGroupNote(`⚠️ ${d.message}`),
      },
      chatAbort.signal
    );
    addGroupNote("群聊结束。你也可以插话，和它们继续聊。");
  } catch (err) {
    if (err.name !== "AbortError") addGroupNote(`⚠️ ${err.message}`);
  } finally {
    botIds.forEach((id) => {
      $(`.stage-bot[data-bot="${id}"]`)?.classList.remove("speaking");
      const dots = $(`[data-bubble="${id}"] .typing-dots`);
      if (dots) dots.hidden = true;
    });
    chatAbort = null;
    $("#stopChatBtn").hidden = true;
    $("#interbotBtn").disabled = false;
    $("#sendChatBtn").disabled = false;
  }
}

function stopChat() {
  if (chatAbort) {
    chatAbort.abort();
    chatAbort = null;
  }
  $("#stopChatBtn").hidden = true;
  $("#interbotBtn").disabled = false;
  $("#sendChatBtn").disabled = false;
}

$("#sendChatBtn").addEventListener("click", sendChat);
$("#chatInput").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    sendChat();
  }
});
$("#interbotBtn").addEventListener("click", startInterbot);
$("#stopChatBtn").addEventListener("click", stopChat);
$("#clearChatBtn").addEventListener("click", () => {
  $("#chatLog").innerHTML = "";
  [...selectedBots].forEach((id) => setBubbleText(id, "你好呀～"));
});
$("#selectAllBots").addEventListener("click", () => {
  selectedBots = new Set(Object.keys(bots));
  renderBotGallery();
  renderStage();
  updateChatHint();
});
$("#clearBots").addEventListener("click", () => {
  selectedBots = new Set(["nuan"]);
  renderBotGallery();
  renderStage();
  updateChatHint();
});

/* ============================================================
 * 五子棋
 * ============================================================ */
const GOMOKU = {
  size: 15,
  board: [],
  current: 1, // 1 黑，2 白
  mode: "pvp",
  difficulty: "medium",
  history: [],
  over: false,
  cell: 0,
  pad: 28,
  canvas: null,
  ctx: null,
};

function initGomoku() {
  GOMOKU.canvas = $("#gomokuBoard");
  GOMOKU.ctx = GOMOKU.canvas.getContext("2d");
  GOMOKU.size = 15;
  GOMOKU.pad = 28;
  GOMOKU.cell = (600 - GOMOKU.pad * 2) / (GOMOKU.size - 1);
  resetGomoku();
}

function resetGomoku() {
  GOMOKU.board = Array.from({ length: GOMOKU.size }, () => Array(GOMOKU.size).fill(0));
  GOMOKU.current = 1;
  GOMOKU.history = [];
  GOMOKU.over = false;
  GOMOKU.mode = $("#gomokuMode").value;
  GOMOKU.difficulty = $("#gomokuDifficulty").value;
  updateGomokuStatus("黑棋先手");
  drawGomoku();
}

function updateGomokuStatus(text) {
  $("#gomokuStatus").textContent = text;
  $("#gomokuMoveCount").textContent = `${GOMOKU.history.length} 步`;
}

function drawGomoku() {
  if (!GOMOKU.ctx) return;
  const ctx = GOMOKU.ctx;
  const { size, cell, pad } = GOMOKU;
  const w = GOMOKU.canvas.width;
  const h = GOMOKU.canvas.height;
  const wood = ctx.createLinearGradient(0, 0, w, h);
  wood.addColorStop(0, "#f0d5a3");
  wood.addColorStop(1, "#d9b878");
  ctx.fillStyle = wood;
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = "rgba(90,60,25,.55)";
  ctx.lineWidth = 1;
  for (let i = 0; i < size; i++) {
    const x = pad + i * cell;
    const y = pad + i * cell;
    ctx.beginPath(); ctx.moveTo(pad, y); ctx.lineTo(w - pad, y); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x, pad); ctx.lineTo(x, h - pad); ctx.stroke();
  }
  const stars = [[3, 3], [3, 11], [11, 3], [11, 11], [7, 7]];
  ctx.fillStyle = "rgba(70,45,20,.8)";
  stars.forEach(([r, c]) => {
    ctx.beginPath();
    ctx.arc(pad + c * cell, pad + r * cell, 4, 0, Math.PI * 2);
    ctx.fill();
  });
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (!GOMOKU.board[r][c]) continue;
      drawStone(r, c, GOMOKU.board[r][c]);
    }
  }
}

function drawStone(r, c, player) {
  const ctx = GOMOKU.ctx;
  const x = GOMOKU.pad + c * GOMOKU.cell;
  const y = GOMOKU.pad + r * GOMOKU.cell;
  const rad = GOMOKU.cell * 0.42;
  const g = ctx.createRadialGradient(x - rad * 0.35, y - rad * 0.35, rad * 0.2, x, y, rad);
  if (player === 1) {
    g.addColorStop(0, "#777");
    g.addColorStop(1, "#111");
  } else {
    g.addColorStop(0, "#ffffff");
    g.addColorStop(1, "#c9c9c9");
  }
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(x, y, rad, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = player === 1 ? "#000" : "#bbb";
  ctx.lineWidth = 1;
  ctx.stroke();
}

function cellFromEvent(e) {
  const rect = GOMOKU.canvas.getBoundingClientRect();
  const scaleX = GOMOKU.canvas.width / rect.width;
  const scaleY = GOMOKU.canvas.height / rect.height;
  const px = (e.clientX - rect.left) * scaleX;
  const py = (e.clientY - rect.top) * scaleY;
  const c = Math.round((px - GOMOKU.pad) / GOMOKU.cell);
  const r = Math.round((py - GOMOKU.pad) / GOMOKU.cell);
  if (r < 0 || r >= GOMOKU.size || c < 0 || c >= GOMOKU.size) return null;
  return { r, c };
}

function placeStone(r, c) {
  if (GOMOKU.over || GOMOKU.board[r][c]) return false;
  GOMOKU.board[r][c] = GOMOKU.current;
  GOMOKU.history.push({ r, c, player: GOMOKU.current });
  drawGomoku();
  if (checkWin(r, c, GOMOKU.current)) {
    GOMOKU.over = true;
    const name = GOMOKU.current === 1 ? "黑棋" : "白棋";
    updateGomokuStatus(`🎉 ${name}获胜！`);
    toast(`${name}获胜！`);
    return true;
  }
  if (GOMOKU.history.length === GOMOKU.size * GOMOKU.size) {
    GOMOKU.over = true;
    updateGomokuStatus("平局");
    return true;
  }
  GOMOKU.current = GOMOKU.current === 1 ? 2 : 1;
  updateGomokuStatus(`${GOMOKU.current === 1 ? "黑棋" : "白棋"}走棋`);
  return true;
}

function checkWin(r, c, player) {
  const dirs = [[0, 1], [1, 0], [1, 1], [1, -1]];
  for (const [dr, dc] of dirs) {
    let count = 1;
    for (let sign of [-1, 1]) {
      let nr = r + dr * sign;
      let nc = c + dc * sign;
      while (nr >= 0 && nr < GOMOKU.size && nc >= 0 && nc < GOMOKU.size && GOMOKU.board[nr][nc] === player) {
        count++;
        nr += dr * sign;
        nc += dc * sign;
      }
    }
    if (count >= 5) return true;
  }
  return false;
}

function lineScore(cells, player) {
  let p = 0, o = 0, e = 0;
  for (const v of cells) {
    if (v === player) p++;
    else if (v === 0) e++;
    else o++;
  }
  if (o > 0) return 0;
  if (p === 0) return 0;
  if (p === 5) return 1000000;
  if (p === 4 && e === 1) return 100000;
  if (p === 3 && e === 2) return 5000;
  if (p === 2 && e === 3) return 500;
  if (p === 1 && e === 4) return 50;
  return 0;
}

function evaluateCell(r, c, player) {
  let attack = 0;
  let defense = 0;
  const opp = player === 1 ? 2 : 1;
  const dirs = [[0, 1], [1, 0], [1, 1], [1, -1]];
  for (const [dr, dc] of dirs) {
    for (let start = -4; start <= 0; start++) {
      const cells = [];
      for (let k = 0; k < 5; k++) {
        const nr = r + dr * (start + k);
        const nc = c + dc * (start + k);
        if (nr < 0 || nr >= GOMOKU.size || nc < 0 || nc >= GOMOKU.size) {
          cells.push(3);
        } else {
          cells.push(GOMOKU.board[nr][nc]);
        }
      }
      attack += lineScore(cells, player);
      defense += lineScore(cells, opp);
    }
  }
  const center = Math.abs(r - 7) + Math.abs(c - 7);
  return attack + defense * 1.12 + Math.max(0, 10 - center);
}

function findWinMove(player) {
  const moves = [];
  for (let r = 0; r < GOMOKU.size; r++) {
    for (let c = 0; c < GOMOKU.size; c++) {
      if (GOMOKU.board[r][c]) continue;
      GOMOKU.board[r][c] = player;
      const win = checkWin(r, c, player);
      GOMOKU.board[r][c] = 0;
      if (win) moves.push({ r, c });
    }
  }
  return moves.length ? moves[0] : null;
}

function aiMove() {
  const me = GOMOKU.current;
  const opp = me === 1 ? 2 : 1;
  const win = findWinMove(me);
  if (win) return win;
  const block = findWinMove(opp);
  if (block) return block;
  if (GOMOKU.difficulty === "easy" && Math.random() < 0.7) {
    return randomNeighbor();
  }
  const cands = [];
  for (let r = 0; r < GOMOKU.size; r++) {
    for (let c = 0; c < GOMOKU.size; c++) {
      if (GOMOKU.board[r][c]) continue;
      if (!hasNeighbor(r, c)) continue;
      cands.push({ r, c, score: evaluateCell(r, c, me) });
    }
  }
  cands.sort((a, b) => b.score - a.score);
  if (!cands.length) return { r: 7, c: 7 };
  const top = cands.slice(0, GOMOKU.difficulty === "hard" ? 3 : 6);
  const jitter = GOMOKU.difficulty === "easy" ? 0.35 : GOMOKU.difficulty === "medium" ? 0.1 : 0;
  if (jitter && Math.random() < jitter) return top[Math.floor(Math.random() * top.length)];
  return top[0];
}

function randomNeighbor() {
  const empties = [];
  for (let r = 0; r < GOMOKU.size; r++) {
    for (let c = 0; c < GOMOKU.size; c++) {
      if (!GOMOKU.board[r][c] && hasNeighbor(r, c)) empties.push({ r, c });
    }
  }
  return empties.length ? empties[Math.floor(Math.random() * empties.length)] : { r: 7, c: 7 };
}

function hasNeighbor(r, c) {
  for (let dr = -2; dr <= 2; dr++) {
    for (let dc = -2; dc <= 2; dc++) {
      const nr = r + dr, nc = c + dc;
      if (nr >= 0 && nr < GOMOKU.size && nc >= 0 && nc < GOMOKU.size && GOMOKU.board[nr][nc]) return true;
    }
  }
  return false;
}

$("#gomokuBoard").addEventListener("click", (e) => {
  const pos = cellFromEvent(e);
  if (!pos || GOMOKU.over) return;
  if (GOMOKU.mode === "ai" && GOMOKU.current === 2) return;
  const ok = placeStone(pos.r, pos.c);
  if (!ok) return;
  if (GOMOKU.mode === "ai" && !GOMOKU.over && GOMOKU.current === 2) {
    setTimeout(() => {
      const mv = aiMove();
      placeStone(mv.r, mv.c);
    }, 260);
  }
});
$("#gomokuUndo").addEventListener("click", () => {
  if (!GOMOKU.history.length) return;
  if (GOMOKU.mode === "ai" && GOMOKU.history.length >= 2) {
    GOMOKU.history.pop();
    GOMOKU.history.pop();
    GOMOKU.board = Array.from({ length: GOMOKU.size }, () => Array(GOMOKU.size).fill(0));
    GOMOKU.history.forEach((m) => (GOMOKU.board[m.r][m.c] = m.player));
    GOMOKU.current = 1;
  } else {
    const last = GOMOKU.history.pop();
    GOMOKU.board[last.r][last.c] = 0;
    GOMOKU.current = last.player;
  }
  GOMOKU.over = false;
  updateGomokuStatus(`${GOMOKU.current === 1 ? "黑棋" : "白棋"}走棋`);
  drawGomoku();
});
$("#gomokuRestart").addEventListener("click", resetGomoku);
$("#gomokuMode").addEventListener("change", resetGomoku);
$("#gomokuDifficulty").addEventListener("change", () => {
  GOMOKU.difficulty = $("#gomokuDifficulty").value;
});

/* ============================================================
 * 设置
 * ============================================================ */
async function loadSettingsUI() {
  try {
    const data = await api("/api/settings");
    $("#settingsBaseUrl").value = data.base_url || "";
    $("#settingsModel").value = data.model || "";
    $("#settingsTemperature").value = data.temperature ?? 0.8;
    $("#temperatureValue").textContent = data.temperature ?? 0.8;
    $("#settingsApiKey").placeholder = data.has_api_key ? "已保存（输入新值可覆盖）" : "sk-...";
  } catch {}
}

$("#openSettingsBtn").addEventListener("click", () => {
  loadSettingsUI();
  $("#settingsModal").hidden = false;
});
$("#closeSettingsBtn").addEventListener("click", () => ($("#settingsModal").hidden = true));
$("#settingsModal").addEventListener("click", (e) => {
  if (e.target === $("#settingsModal")) $("#settingsModal").hidden = true;
});
$("#settingsTemperature").addEventListener("input", () => {
  $("#temperatureValue").textContent = $("#settingsTemperature").value;
});
$("#saveSettingsBtn").addEventListener("click", async () => {
  const body = {
    base_url: $("#settingsBaseUrl").value.trim(),
    model: $("#settingsModel").value.trim(),
    temperature: parseFloat($("#settingsTemperature").value),
  };
  const key = $("#settingsApiKey").value.trim();
  if (key) body.api_key = key;
  try {
    await api("/api/settings", { method: "POST", body });
    toast("设置已保存");
    $("#settingsModal").hidden = true;
  } catch (err) {
    toast(err.message);
  }
});
$("#testApiBtn").addEventListener("click", async () => {
  $("#testResult").textContent = "连接中…";
  try {
    const res = await api("/api/chat/test", { method: "POST", body: {} });
    $("#testResult").textContent = res.ok ? "✓ 连接成功" : `✕ ${res.error}`;
  } catch (err) {
    $("#testResult").textContent = `✕ ${err.message}`;
  }
});

/* ============================================================
 * 初始化
 * ============================================================ */
async function boot() {
  renderMoodPicker();
  renderWeatherPicker();
  applyMood("calm");
  updatePreview();
  initGomoku();
  try {
    await Promise.all([loadDiaryEntries(), loadBots()]);
  } catch (err) {
    toast(`加载失败：${err.message}`);
  }
  updateChatHint();
}

boot();
