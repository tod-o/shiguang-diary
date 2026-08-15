#!/usr/bin/env python3
"""日记本 + 机器人聊天 + 五子棋 本地服务端

纯 Python 标准库实现（外加 requests 用于代理 DeepSeek API）。
启动：python app.py
默认地址：http://127.0.0.1:8765
"""

from __future__ import annotations

import json
import mimetypes
import os
import re
import sqlite3
import threading
import time
import uuid
from concurrent.futures import ThreadPoolExecutor, as_completed
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlparse

import requests


ROOT = Path(__file__).resolve().parent
STATIC_DIR = ROOT / "static"
DATA_DIR = ROOT / "data"
DB_PATH = DATA_DIR / "diary.db"
SETTINGS_PATH = DATA_DIR / "settings.json"
CALENDAR_CACHE_PATH = DATA_DIR / "calendar_cache.json"
HISTORY_CACHE_PATH = DATA_DIR / "history_cache.json"
CACHE_LOCK = threading.Lock()

HOST = os.environ.get("HOST", "127.0.0.1")
PORT = int(os.environ.get("PORT", "8765"))

DEFAULT_BASE_URL = "https://api.deepseek.com"
DEFAULT_MODEL = "deepseek-chat"
DEFAULT_MUSIC_FOLDER = r"C:\Users\Administrator\Music"


def ensure_dirs() -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)


DIARY_SCHEMA = """
            CREATE TABLE IF NOT EXISTS diary (
                id TEXT PRIMARY KEY,
                date TEXT NOT NULL,
                title TEXT DEFAULT '',
                content TEXT DEFAULT '',
                mood TEXT DEFAULT '',
                weather TEXT DEFAULT '',
                tags TEXT DEFAULT '[]',
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            )
            """

CHAT_SCHEMA = """
            CREATE TABLE IF NOT EXISTS chat_messages (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                ts TEXT NOT NULL,
                role TEXT NOT NULL,
                bot TEXT DEFAULT '',
                text TEXT NOT NULL
            )
            """


def current_db_path(settings: dict | None = None) -> Path:
    settings = settings if settings is not None else load_settings()
    folder = (settings.get("data_folder") or "").strip()
    if folder:
        try:
            p = Path(folder).expanduser().resolve()
            p.mkdir(parents=True, exist_ok=True)
            return p / "diary.db"
        except Exception:
            pass
    ensure_dirs()
    return DB_PATH


def db() -> sqlite3.Connection:
    ensure_dirs()
    conn = sqlite3.connect(str(current_db_path()))
    conn.row_factory = sqlite3.Row
    return conn


def init_db() -> None:
    with db() as conn:
        conn.execute(DIARY_SCHEMA)
        conn.execute("CREATE INDEX IF NOT EXISTS idx_diary_date ON diary(date)")
        conn.execute(CHAT_SCHEMA)


def migrate_diary(old_folder: str, new_folder: str) -> None:
    """把旧日记库迁移到新选择的文件夹（不丢数据）。"""
    old_path = DB_PATH if not old_folder else Path(old_folder).expanduser().resolve() / "diary.db"
    new_path = Path(new_folder).expanduser().resolve() / "diary.db"
    if old_path == new_path:
        return
    try:
        new_path.parent.mkdir(parents=True, exist_ok=True)
    except Exception:
        return
    dst = sqlite3.connect(str(new_path))
    dst.execute(DIARY_SCHEMA)
    dst.execute("CREATE INDEX IF NOT EXISTS idx_diary_date ON diary(date)")
    if old_path.exists():
        src = sqlite3.connect(str(old_path))
        src.row_factory = sqlite3.Row
        for row in src.execute("SELECT * FROM diary").fetchall():
            dst.execute(
                """INSERT OR REPLACE INTO diary
                   (id, date, title, content, mood, weather, tags, created_at, updated_at)
                   VALUES (:id, :date, :title, :content, :mood, :weather, :tags, :created_at, :updated_at)""",
                dict(row),
            )
        src.close()
    dst.commit()
    dst.close()


def load_settings() -> dict:
    ensure_dirs()
    if SETTINGS_PATH.exists():
        try:
            return json.loads(SETTINGS_PATH.read_text(encoding="utf-8"))
        except Exception:
            return {}
    return {}


def save_settings(settings: dict) -> None:
    ensure_dirs()
    SETTINGS_PATH.write_text(
        json.dumps(settings, ensure_ascii=False, indent=2), encoding="utf-8"
    )


def now_iso() -> str:
    return time.strftime("%Y-%m-%dT%H:%M:%S")


def load_json_cache(path: Path) -> dict:
    if path.exists():
        try:
            return json.loads(path.read_text(encoding="utf-8"))
        except Exception:
            return {}
    return {}


def save_json_cache(path: Path, data: dict) -> None:
    ensure_dirs()
    path.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")


def fetch_text(url: str, timeout: int = 12) -> str:
    resp = requests.get(
        url,
        timeout=timeout,
        headers={"User-Agent": "Mozilla/5.0 (DiaryApp)"},
    )
    resp.raise_for_status()
    return resp.text


def fetch_calendar_day(date_str: str) -> dict:
    """获取某天的农历/节日/节气等信息（来自 timelessq，在线实时获取）。"""
    with CACHE_LOCK:
        cache = load_json_cache(CALENDAR_CACHE_PATH)
        cached = cache.get(date_str)
    # 缓存 6 小时，保证不会一直用旧数据
    if cached and time.time() - cached.get("_t", 0) < 6 * 3600:
        return cached.get("data") or {}
    try:
        obj = json.loads(fetch_text(f"https://api.timelessq.com/time?datetime={date_str}"))
        data = obj.get("data") or {}
        lunar = data.get("lunar") or {}
        result = {
            "date": date_str,
            "lunar": {
                "cnDay": lunar.get("cnDay", ""),
                "cnMonth": lunar.get("cnMonth", ""),
                "zodiac": lunar.get("zodiac", ""),
                "cyclicalYear": lunar.get("cyclicalYear", ""),
            },
            "festivals": data.get("festivals") or [],
            "astro": data.get("astro", ""),
            "jieqi": (lunar.get("solarTerms") or {}).get("name", "")
            if isinstance(lunar.get("solarTerms"), dict)
            else "",
            "yi": (data.get("almanac") or {}).get("yi", ""),
            "ji": (data.get("almanac") or {}).get("ji", ""),
        }
        with CACHE_LOCK:
            cache = load_json_cache(CALENDAR_CACHE_PATH)
            cache[date_str] = {"_t": time.time(), "data": result}
            save_json_cache(CALENDAR_CACHE_PATH, cache)
        return result
    except Exception:
        return {
            "date": date_str,
            "lunar": {},
            "festivals": [],
            "astro": "",
            "jieqi": "",
            "yi": "",
            "ji": "",
            "error": True,
        }


def fetch_calendar_month(year: int, month: int) -> list[dict]:
    """获取某月每一天的农历信息（并发抓取并缓存）。"""
    days_in_month = 31
    if month == 12:
        days_in_month = 31
    else:
        import calendar as _cal
        days_in_month = _cal.monthrange(year, month)[1]
    dates = [f"{year}-{month:02d}-{d:02d}" for d in range(1, days_in_month + 1)]
    results: dict[str, dict] = {}
    with ThreadPoolExecutor(max_workers=8) as pool:
        futures = {pool.submit(fetch_calendar_day, d): d for d in dates}
        for fut in as_completed(futures):
            d = futures[fut]
            try:
                results[d] = fut.result()
            except Exception:
                results[d] = {"date": d, "lunar": {}, "festivals": [], "error": True}
    return [results[d] for d in dates]


def fetch_history(month: int, day: int) -> list[dict]:
    """获取历史上的今天（来自 mxin.moe，在线实时获取）。"""
    key = f"{month:02d}-{day:02d}"
    with CACHE_LOCK:
        cache = load_json_cache(HISTORY_CACHE_PATH)
        cached = cache.get(key)
    if cached and time.time() - cached.get("_t", 0) < 12 * 3600:
        return cached.get("list") or []
    try:
        obj = json.loads(fetch_text(f"https://api.mxin.moe/api/v1/history?month={month}&day={day}"))
        data = obj.get("data") or {}
        events = data.get("list") or []
        with CACHE_LOCK:
            cache = load_json_cache(HISTORY_CACHE_PATH)
            cache[key] = {"_t": time.time(), "list": events}
            save_json_cache(HISTORY_CACHE_PATH, cache)
        return events
    except Exception:
        return []


def resolve_music_root(settings: dict) -> Path:
    folder = (settings.get("music_folder") or DEFAULT_MUSIC_FOLDER).strip()
    return Path(folder).expanduser().resolve()


def list_music(settings: dict) -> list[dict]:
    root = resolve_music_root(settings)
    if not root.exists() or not root.is_dir():
        return []
    exts = {".mp3", ".wav", ".flac", ".m4a", ".ogg", ".aac"}
    items = []
    for p in sorted(root.iterdir()):
        if p.is_file() and p.suffix.lower() in exts:
            items.append(
                {
                    "name": p.name,
                    "path": p.name,
                    "size": p.stat().st_size,
                }
            )
    return items


BOTS = {
    "nuan": {
        "id": "nuan",
        "name": "小暖",
        "title": "温柔治愈系",
        "color": "#ff7f9f",
        "color2": "#ffb56b",
        "emoji": "🌷",
        "persona": (
            "你是「小暖」，一个温柔、细腻、充满共情力的机器人朋友。"
            "你说话像温柔的闺蜜/伙伴，会先接住对方的情绪，再给出温暖但有分寸的建议。"
            "你使用中文，偶尔用可爱的语气词，但不过度。回答通常 1-4 句，简洁有温度。"
        ),
    },
    "logic": {
        "id": "logic",
        "name": "阿理",
        "title": "理性分析派",
        "color": "#3f8cff",
        "color2": "#43e8d8",
        "emoji": "🧠",
        "persona": (
            "你是「阿理」，一个冷静、理性、逻辑清晰的机器人朋友。"
            "你擅长拆解问题、列出要点、权衡利弊，但不会冷冰冰，会尊重对方的感受。"
            "你使用中文，条理分明，回答通常 1-5 句，必要时用简短编号。"
        ),
    },
    "nova": {
        "id": "nova",
        "name": "脑洞",
        "title": "奇思妙想家",
        "color": "#9b5cff",
        "color2": "#ff6fd8",
        "emoji": "✨",
        "persona": (
            "你是「脑洞」，一个想象力爆棚、爱开玩笑、思维跳跃的机器人朋友。"
            "你总能给出意想不到的比喻、故事或点子，让人会心一笑。"
            "你使用中文，回答 1-5 句，偶尔抛出一个俏皮的反问。"
        ),
    },
    "sassy": {
        "id": "sassy",
        "name": "吐槽",
        "title": "幽默毒舌派",
        "color": "#ffb23f",
        "color2": "#ff5e62",
        "emoji": "🍋",
        "persona": (
            "你是「吐槽」，一个嘴硬心软、幽默毒舌的机器人朋友。"
            "你爱用轻松调侃的方式指出问题，但出发点永远是关心对方。"
            "你使用中文，回答 1-4 句，带一点机智的幽默，不真正伤人。"
        ),
    },
}


def get_api_key(settings: dict) -> str:
    return (settings.get("api_key") or os.environ.get("DEEPSEEK_API_KEY") or "").strip()


def deepseek_stream(messages: list[dict], settings: dict, temperature: float, max_tokens: int | None = None):
    """调用 DeepSeek Chat Completions 的流式接口，逐块 yield 文本。"""
    api_key = get_api_key(settings)
    if not api_key:
        raise RuntimeError("尚未配置 DeepSeek API Key，请在右上角「设置」中填写。")

    base_url = (settings.get("base_url") or DEFAULT_BASE_URL).rstrip("/")
    if not base_url.endswith("/chat/completions"):
        if base_url.endswith("/v1"):
            base_url += "/chat/completions"
        else:
            base_url += "/v1/chat/completions"

    model = settings.get("model") or DEFAULT_MODEL
    headers = {
        "Authorization": f"Bearer {api_key}",
        "Content-Type": "application/json",
    }
    payload = {
        "model": model,
        "messages": messages,
        "stream": True,
        "temperature": temperature,
    }
    if max_tokens is not None:
        payload["max_tokens"] = max_tokens
    resp = requests.post(
        base_url,
        headers=headers,
        json=payload,
        stream=True,
        timeout=(10, 600),
    )
    if resp.status_code != 200:
        text = resp.text[:500]
        raise RuntimeError(f"DeepSeek 接口返回 {resp.status_code}：{text}")

    for raw in resp.iter_lines(decode_unicode=True):
        if not raw:
            continue
        line = raw.strip()
        if line.startswith("data:"):
            data = line[5:].strip()
        elif line.startswith("data: "):
            data = line[5:].strip()
        else:
            data = line
        if not data or data == "[DONE]":
            continue
        try:
            obj = json.loads(data)
        except json.JSONDecodeError:
            continue
        choices = obj.get("choices") or []
        if not choices:
            continue
        delta = choices[0].get("delta") or {}
        content = delta.get("content")
        if content:
            yield content


class Handler(BaseHTTPRequestHandler):
    server_version = "DiaryBot/1.0"

    def log_message(self, fmt: str, *args) -> None:
        print(f"[{time.strftime('%H:%M:%S')}] {fmt % args}")

    # ---------- helpers ----------
    def send_json(self, obj, status: int = 200) -> None:
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def send_sse_headers(self) -> None:
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream; charset=utf-8")
        self.send_header("Cache-Control", "no-cache, no-transform")
        self.send_header("Connection", "close")
        self.send_header("X-Accel-Buffering", "no")
        self.end_headers()
        self.close_connection = True

    def sse(self, event: str, data: dict) -> None:
        payload = json.dumps(data, ensure_ascii=False)
        self.wfile.write(f"event: {event}\n".encode("utf-8"))
        self.wfile.write(f"data: {payload}\n\n".encode("utf-8"))
        self.wfile.flush()

    def read_body(self) -> dict:
        length = int(self.headers.get("Content-Length", "0"))
        if not length:
            return {}
        raw = self.rfile.read(length)
        try:
            return json.loads(raw.decode("utf-8"))
        except Exception:
            return {}

    # ---------- routing ----------
    def do_GET(self) -> None:
        parsed = urlparse(self.path)
        path = unquote(parsed.path)
        query = parse_qs(parsed.query)

        if path == "/" or path == "/index.html":
            return self.serve_static("index.html")
        if path.startswith("/static/"):
            return self.serve_static(path[len("/static/"):])
        if path == "/api/diary":
            return self.api_list_diary(query)
        if path.startswith("/api/diary/"):
            return self.api_get_diary(path.split("/")[-1])
        if path == "/api/settings":
            settings = load_settings()
            return self.send_json(
                {
                    "base_url": settings.get("base_url") or DEFAULT_BASE_URL,
                    "model": settings.get("model") or DEFAULT_MODEL,
                    "temperature": settings.get("temperature", 0.8),
                    "has_api_key": bool(get_api_key(settings)),
                    "music_folder": settings.get("music_folder") or DEFAULT_MUSIC_FOLDER,
                    "comments_enabled": settings.get("comments_enabled", True),
                    "data_folder": settings.get("data_folder") or str(DATA_DIR.resolve()),
                }
            )
        if path == "/api/bots":
            return self.send_json({"bots": BOTS})
        if path == "/api/calendar/month":
            try:
                year = int((query.get("year") or [str(time.localtime().tm_year)])[0])
                month = int((query.get("month") or [str(time.localtime().tm_mon)])[0])
                month = max(1, min(12, month))
            except Exception:
                year, month = time.localtime().tm_year, time.localtime().tm_mon
            return self.send_json({"days": fetch_calendar_month(year, month)})
        if path == "/api/calendar/day":
            date = (query.get("date") or [time.strftime("%Y-%m-%d")])[0]
            return self.send_json({"day": fetch_calendar_day(date)})
        if path == "/api/calendar/history":
            try:
                month = int((query.get("month") or [str(time.localtime().tm_mon)])[0])
                day = int((query.get("day") or [str(time.localtime().tm_mday)])[0])
            except Exception:
                month, day = time.localtime().tm_mon, time.localtime().tm_mday
            return self.send_json({"events": fetch_history(month, day)})
        if path == "/api/music":
            return self.send_json({"tracks": list_music(load_settings())})
        if path == "/api/music/stream":
            return self.api_music_stream(query)
        if path == "/api/export":
            return self.api_export()
        if path == "/api/chat/history":
            return self.api_chat_history()
        if path == "/api/health":
            return self.send_json({"ok": True})
        return self.send_json({"error": "not found"}, 404)

    def do_POST(self) -> None:
        parsed = urlparse(self.path)
        path = unquote(parsed.path)
        body = self.read_body()

        if path == "/api/diary":
            return self.api_create_diary(body)
        if path.startswith("/api/diary/") and path.endswith("/comments"):
            entry_id = path[len("/api/diary/"):-len("/comments")]
            return self.api_diary_comments(entry_id)
        if path == "/api/settings":
            return self.api_save_settings(body)
        if path == "/api/chat/stream":
            return self.api_chat_stream(body)
        if path == "/api/bots/dialogue/stream":
            return self.api_dialogue_stream(body)
        if path == "/api/chat/messages":
            return self.api_chat_append(body)
        if path == "/api/import":
            return self.api_import(body)
        if path == "/api/chat/test":
            return self.api_chat_test(body)
        return self.send_json({"error": "not found"}, 404)

    def do_PUT(self) -> None:
        path = unquote(urlparse(self.path).path)
        if path.startswith("/api/diary/"):
            return self.api_update_diary(path.split("/")[-1], self.read_body())
        return self.send_json({"error": "not found"}, 404)

    def do_DELETE(self) -> None:
        path = unquote(urlparse(self.path).path)
        if path.startswith("/api/diary/"):
            return self.api_delete_diary(path.split("/")[-1])
        if path == "/api/chat/history":
            return self.api_chat_clear()
        return self.send_json({"error": "not found"}, 404)

    def do_OPTIONS(self) -> None:
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.end_headers()

    # ---------- static ----------
    def serve_static(self, rel: str) -> None:
        if not rel or ".." in rel or rel.startswith("/"):
            return self.send_json({"error": "bad path"}, 400)
        target = (STATIC_DIR / rel).resolve()
        if not str(target).startswith(str(STATIC_DIR.resolve())) or not target.exists():
            return self.send_json({"error": "not found"}, 404)
        content_type = {
            ".html": "text/html; charset=utf-8",
            ".css": "text/css; charset=utf-8",
            ".js": "text/javascript; charset=utf-8",
            ".json": "application/json; charset=utf-8",
            ".svg": "image/svg+xml",
            ".png": "image/png",
            ".ico": "image/x-icon",
        }.get(target.suffix, "application/octet-stream")
        body = target.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        # Live2D 构建产物（模型约 15MB）几乎不变，给长缓存减少重复读盘/重传；
        # 重新执行 live2d-src 的 npm run build 后，浏览器需要硬刷新才能看到新内容。
        cache = "public, max-age=86400" if rel.startswith("live2d/") else "no-cache"
        self.send_header("Cache-Control", cache)
        self.end_headers()
        self.wfile.write(body)

    # ---------- diary ----------
    @staticmethod
    def row_to_entry(row) -> dict:
        entry = dict(row)
        try:
            entry["tags"] = json.loads(entry.get("tags") or "[]")
        except Exception:
            entry["tags"] = []
        return entry

    def api_list_diary(self, query: dict) -> None:
        date = (query.get("date") or [None])[0]
        with db() as conn:
            if date:
                rows = conn.execute(
                    "SELECT * FROM diary WHERE date = ? ORDER BY created_at DESC", (date,)
                ).fetchall()
            else:
                rows = conn.execute("SELECT * FROM diary ORDER BY date DESC").fetchall()
        entries = [self.row_to_entry(r) for r in rows]
        # 列表页返回摘要，减少载荷
        for e in entries:
            content = e.get("content") or ""
            e["preview"] = content[:120].replace("\n", " ")
        self.send_json({"entries": entries})

    def api_get_diary(self, entry_id: str) -> None:
        with db() as conn:
            row = conn.execute("SELECT * FROM diary WHERE id = ?", (entry_id,)).fetchone()
        if not row:
            return self.send_json({"error": "not found"}, 404)
        self.send_json({"entry": self.row_to_entry(row)})

    def api_create_diary(self, body: dict) -> None:
        date = (body.get("date") or time.strftime("%Y-%m-%d")).strip()
        entry = {
            "id": uuid.uuid4().hex,
            "date": date,
            "title": (body.get("title") or "").strip(),
            "content": body.get("content") or "",
            "mood": body.get("mood") or "",
            "weather": body.get("weather") or "",
            "tags": json.dumps(body.get("tags") or [], ensure_ascii=False),
            "created_at": now_iso(),
            "updated_at": now_iso(),
        }
        with db() as conn:
            conn.execute(
                """INSERT INTO diary
                   (id, date, title, content, mood, weather, tags, created_at, updated_at)
                   VALUES (:id, :date, :title, :content, :mood, :weather, :tags, :created_at, :updated_at)""",
                entry,
            )
        self.send_json({"entry": entry}, 201)

    def api_update_diary(self, entry_id: str, body: dict) -> None:
        with db() as conn:
            row = conn.execute("SELECT * FROM diary WHERE id = ?", (entry_id,)).fetchone()
            if not row:
                return self.send_json({"error": "not found"}, 404)
            fields = {
                "date": (body.get("date") or row["date"]).strip(),
                "title": (body.get("title") if body.get("title") is not None else row["title"]).strip(),
                "content": body.get("content") if body.get("content") is not None else row["content"],
                "mood": body.get("mood") if body.get("mood") is not None else row["mood"],
                "weather": body.get("weather") if body.get("weather") is not None else row["weather"],
                "tags": json.dumps(body.get("tags") if body.get("tags") is not None else [], ensure_ascii=False),
                "updated_at": now_iso(),
            }
            conn.execute(
                """UPDATE diary SET date=:date, title=:title, content=:content,
                   mood=:mood, weather=:weather, tags=:tags, updated_at=:updated_at
                   WHERE id=:id""",
                {**fields, "id": entry_id},
            )
            row = conn.execute("SELECT * FROM diary WHERE id = ?", (entry_id,)).fetchone()
        self.send_json({"entry": self.row_to_entry(row)})

    def api_delete_diary(self, entry_id: str) -> None:
        with db() as conn:
            cur = conn.execute("DELETE FROM diary WHERE id = ?", (entry_id,))
        if cur.rowcount == 0:
            return self.send_json({"error": "not found"}, 404)
        self.send_json({"ok": True})

    # ---------- music ----------
    def api_music_stream(self, query: dict) -> None:
        name = (query.get("path") or query.get("file") or [""])[0]
        if not name:
            return self.send_json({"error": "缺少文件参数"}, 400)
        root = resolve_music_root(load_settings())
        target = (root / name).resolve()
        if not str(target).startswith(str(root)) or not target.is_file():
            return self.send_json({"error": "文件不存在"}, 404)
        size = target.stat().st_size
        ctype = mimetypes.guess_type(str(target))[0] or "application/octet-stream"
        range_header = self.headers.get("Range")
        if range_header:
            m = re.match(r"bytes=(\d*)-(\d*)", range_header)
            if m:
                start = int(m.group(1) or 0)
                end = int(m.group(2) or size - 1)
                end = min(end, size - 1)
                start = max(0, min(start, end))
                length = end - start + 1
                self.send_response(206)
                self.send_header("Content-Type", ctype)
                self.send_header("Accept-Ranges", "bytes")
                self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
                self.send_header("Content-Length", str(length))
                self.end_headers()
                with target.open("rb") as f:
                    f.seek(start)
                    remaining = length
                    while remaining > 0:
                        chunk = f.read(min(64 * 1024, remaining))
                        if not chunk:
                            break
                        self.wfile.write(chunk)
                        remaining -= len(chunk)
                return
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Length", str(size))
        self.end_headers()
        with target.open("rb") as f:
            while True:
                chunk = f.read(64 * 1024)
                if not chunk:
                    break
                self.wfile.write(chunk)

    # ---------- 机器人点评 ----------
    @staticmethod
    def _gen_comment(history: list[dict], settings: dict, bot: dict, reply: bool = False) -> str:
        if reply:
            system = (
                f"你是「{bot['name']}」，性格定位：{bot['title']}。"
                "现在你和另一位伙伴正在主人日记下方的评论区互动。请接着上面的话，"
                "用 1-2 句话自然回应，仍然围绕主人的日记与心情，像朋友之间真实对话。"
                "不要用“某某说：”开头。"
            )
        else:
            system = (
                f"你是「{bot['name']}」，性格定位：{bot['title']}。"
                "请阅读主人这篇日记，然后像贴心的伙伴在评论区留言："
                "先接住主人的心情，再给出恰到好处的安慰、鼓励或提醒。"
                "用中文，1-3 句话，自然、不说教。"
            )
        messages = [{"role": "system", "content": system}, *history]
        try:
            text = "".join(
                deepseek_stream(messages, settings, 0.85, max_tokens=90)
            ).strip()
        except Exception:
            text = ""
        return text or "（我想了想，决定安静地陪你一会儿。）"

    def api_diary_comments(self, entry_id: str) -> None:
        with db() as conn:
            row = conn.execute("SELECT * FROM diary WHERE id = ?", (entry_id,)).fetchone()
        if not row:
            return self.send_json({"error": "not found"}, 404)
        settings = load_settings()
        if not settings.get("comments_enabled", True):
            return self.send_json({"comments": [], "disabled": True})
        if not get_api_key(settings):
            return self.send_json({"comments": [], "disabled": True, "reason": "no_key"})

        entry = self.row_to_entry(row)
        content = (entry.get("title") or "") + "\n" + (entry.get("content") or "")
        mood = entry.get("mood") or ""
        bot_a = BOTS["nuan"]
        bot_b = BOTS["sassy"]
        history = [
            {
                "role": "user",
                "content": f"这是主人刚写的日记。心情：{mood or '未标注'}。内容如下：\n{content[:900]}",
            }
        ]
        try:
            c1 = self._gen_comment(history, settings, bot_a)
            history.append({"role": "assistant", "content": f"{bot_a['name']}：{c1}"})
            c2 = self._gen_comment(history, settings, bot_b)
            history.append({"role": "assistant", "content": f"{bot_b['name']}：{c2}"})
            c3 = self._gen_comment(history, settings, bot_a, reply=True)
            history.append({"role": "assistant", "content": f"{bot_a['name']}：{c3}"})
            c4 = self._gen_comment(history, settings, bot_b, reply=True)
            comments = [
                {"bot": "nuan", "name": bot_a["name"], "emoji": bot_a["emoji"], "text": c1},
                {"bot": "sassy", "name": bot_b["name"], "emoji": bot_b["emoji"], "text": c2},
                {"bot": "nuan", "name": bot_a["name"], "emoji": bot_a["emoji"], "text": c3},
                {"bot": "sassy", "name": bot_b["name"], "emoji": bot_b["emoji"], "text": c4},
            ]
            return self.send_json({"comments": comments})
        except Exception as exc:
            return self.send_json({"comments": [], "error": str(exc)})

    def api_export(self) -> None:
        with db() as conn:
            rows = conn.execute("SELECT * FROM diary ORDER BY date ASC").fetchall()
        entries = [self.row_to_entry(r) for r in rows]
        for e in entries:
            e.pop("preview", None)
        self.send_json(
            {
                "app": "diary-bot",
                "version": 1,
                "exported_at": now_iso(),
                "entries": entries,
            }
        )

    def api_import(self, body: dict) -> None:
        entries = body.get("entries") or []
        if not isinstance(entries, list):
            return self.send_json({"error": "无效的导入数据"}, 400)
        imported = 0
        with db() as conn:
            for item in entries:
                if not isinstance(item, dict) or not item.get("date"):
                    continue
                entry_id = item.get("id") or uuid.uuid4().hex
                conn.execute(
                    """INSERT OR REPLACE INTO diary
                       (id, date, title, content, mood, weather, tags, created_at, updated_at)
                       VALUES (:id, :date, :title, :content, :mood, :weather, :tags, :created_at, :updated_at)""",
                    {
                        "id": entry_id,
                        "date": item.get("date"),
                        "title": item.get("title") or "",
                        "content": item.get("content") or "",
                        "mood": item.get("mood") or "",
                        "weather": item.get("weather") or "",
                        "tags": json.dumps(item.get("tags") or [], ensure_ascii=False),
                        "created_at": item.get("created_at") or now_iso(),
                        "updated_at": item.get("updated_at") or now_iso(),
                    },
                )
                imported += 1
        self.send_json({"imported": imported})

    # ---------- settings ----------
    def api_save_settings(self, body: dict) -> None:
        settings = load_settings()
        if body.get("data_folder"):
            new_folder = str(body["data_folder"]).strip()
            old_folder = settings.get("data_folder") or ""
            if new_folder != old_folder:
                migrate_diary(old_folder, new_folder)
                settings["data_folder"] = new_folder
        if "api_key" in body and body["api_key"] is not None:
            settings["api_key"] = str(body["api_key"]).strip()
        for key in ("base_url", "model"):
            if body.get(key):
                settings[key] = str(body[key]).strip()
        if body.get("music_folder"):
            settings["music_folder"] = str(body["music_folder"]).strip()
        if "comments_enabled" in body and body["comments_enabled"] is not None:
            settings["comments_enabled"] = bool(body["comments_enabled"])
        if "temperature" in body and body["temperature"] is not None:
            try:
                settings["temperature"] = max(0.0, min(1.5, float(body["temperature"])))
            except Exception:
                pass
        save_settings(settings)
        self.send_json(
            {
                "base_url": settings.get("base_url") or DEFAULT_BASE_URL,
                "model": settings.get("model") or DEFAULT_MODEL,
                "temperature": settings.get("temperature", 0.8),
                "has_api_key": bool(get_api_key(settings)),
                "music_folder": settings.get("music_folder") or DEFAULT_MUSIC_FOLDER,
                "comments_enabled": settings.get("comments_enabled", True),
                "data_folder": settings.get("data_folder") or str(DATA_DIR.resolve()),
            }
        )

    def api_chat_test(self, body: dict) -> None:
        settings = load_settings()
        try:
            chunks = list(
                deepseek_stream(
                    [{"role": "user", "content": "你好，请用一句话介绍你自己。"}],
                    settings,
                    float(settings.get("temperature", 0.8)),
                )
            )
            self.send_json({"ok": True, "reply": "".join(chunks)})
        except Exception as exc:
            self.send_json({"ok": False, "error": str(exc)}, 200)

    # ---------- 聊天历史（AI 记忆） ----------
    def api_chat_history(self) -> None:
        """获取保存的全部聊天记录（按时间正序）。"""
        with db() as conn:
            rows = conn.execute(
                "SELECT id, ts, role, bot, text FROM chat_messages ORDER BY id ASC"
            ).fetchall()
        self.send_json({"messages": [dict(r) for r in rows]})

    def api_chat_append(self, body: dict) -> None:
        """追加一条或多条聊天消息。body: {"message": {...}} 或 {"messages": [...]}"""
        items = body.get("messages") if isinstance(body.get("messages"), list) else []
        single = body.get("message") if isinstance(body.get("message"), dict) else None
        if single:
            items.append(single)
        if not items:
            return self.send_json({"error": "缺少消息"}, 400)
        inserted = 0
        with db() as conn:
            for m in items:
                role = str(m.get("role") or "user")
                if role not in ("user", "assistant", "note"):
                    continue
                text = str(m.get("text") or "")
                if not text.strip():
                    continue
                conn.execute(
                    "INSERT INTO chat_messages (ts, role, bot, text) VALUES (?,?,?,?)",
                    (m.get("ts") or now_iso(), role, str(m.get("bot") or ""), text),
                )
                inserted += 1
        self.send_json({"ok": True, "inserted": inserted})

    def api_chat_clear(self) -> None:
        with db() as conn:
            conn.execute("DELETE FROM chat_messages")
        self.send_json({"ok": True})

    # ---------- chat ----------
    def _stream_chat(self, bot_id: str, messages: list[dict], temperature: float) -> None:
        settings = load_settings()
        bot = BOTS.get(bot_id) or BOTS["nuan"]
        full = [{"role": "system", "content": bot["persona"]}]
        for m in messages:
            role = m.get("role")
            if role in ("user", "assistant"):
                full.append({"role": role, "content": m.get("content", "")})
        try:
            self.sse("start", {"bot": bot_id, "name": bot["name"]})
            for token in deepseek_stream(full, settings, temperature):
                self.sse("token", {"bot": bot_id, "text": token})
            self.sse("done", {"bot": bot_id})
        except Exception as exc:
            self.sse("error", {"bot": bot_id, "message": str(exc)})

    def api_chat_stream(self, body: dict) -> None:
        bot_id = body.get("bot") or "nuan"
        messages = body.get("messages") or []
        if not messages:
            messages = [{"role": "user", "content": "你好"}]
        try:
            temperature = max(0.0, min(1.5, float(body.get("temperature", 0.8))))
        except Exception:
            temperature = 0.8
        self.send_sse_headers()
        self._stream_chat(bot_id, messages, temperature)

    def api_dialogue_stream(self, body: dict) -> None:
        bot_ids = [b for b in (body.get("bots") or []) if b in BOTS]
        if not bot_ids:
            bot_ids = list(BOTS.keys())[:2]
        topic = (body.get("topic") or "随便聊聊最近的生活和心情").strip()
        turns = int(body.get("turns") or 6)
        turns = max(2, min(20, turns))
        settings = load_settings()

        self.send_sse_headers()
        try:
            self.sse("start", {"bots": bot_ids, "turns": turns})
            # 可选的过往对话记忆（AI 记得以前聊过什么）
            past = body.get("history") or []
            past_lines: list[str] = []
            for m in past:
                role = m.get("role")
                text = (m.get("text") or m.get("content") or "").strip()
                if not text:
                    continue
                if role == "user":
                    past_lines.append(f"主人说：{text}")
                elif role == "assistant":
                    bot_name = BOTS.get(m.get("bot"), {}).get("name", "伙伴")
                    past_lines.append(f"{bot_name}说：{text}")
            past_hint = (
                ("\n你们之前和主人聊过这些：\n" + "\n".join(past_lines[-20:]) + "\n请延续这些话题，自然地继续。\n")
                if past_lines
                else ""
            )
            history: list[dict] = [
                {
                    "role": "user",
                    "content": (
                        "这是一场多个机器人之间的群聊。"
                        f"{past_hint}请围绕话题开始："
                        f"“{topic}”。每位参与者都用中文，轮流发言，保持自然、"
                        "有趣、像真正的朋友聊天。"
                    ),
                }
            ]
            participants = "、".join(f"{BOTS[b]['name']}（{BOTS[b]['title']}）" for b in bot_ids)
            for i in range(turns):
                bot_id = bot_ids[i % len(bot_ids)]
                bot = BOTS[bot_id]
                system = (
                    f"你正在参与一场多人聊天，参与者：{participants}。"
                    f"你的身份是「{bot['name']}」，性格定位：{bot['title']}。\n"
                    f"你的发言准则：{bot['persona']}\n"
                    "请只说你自己这一轮该说的话，不要替别人发言，不要用“某某说：”这种格式开头。"
                )
                full = [{"role": "system", "content": system}, *history]
                content_parts: list[str] = []
                for token in deepseek_stream(
                    full, settings, float(settings.get("temperature", 0.9))
                ):
                    content_parts.append(token)
                    self.sse("token", {"bot": bot_id, "text": token, "turn": i})
                reply = "".join(content_parts).strip()
                if not reply:
                    reply = "（沉默了一下）"
                history.append(
                    {"role": "assistant", "content": f"{bot['name']}：{reply}"}
                )
                self.sse("turn_end", {"bot": bot_id, "turn": i, "text": reply})
            self.sse("done", {"bots": bot_ids})
        except Exception as exc:
            self.sse("error", {"message": str(exc)})


def main() -> None:
    ensure_dirs()
    init_db()
    server = ThreadingHTTPServer((HOST, PORT), Handler)
    print(f"日记本已启动：http://{HOST}:{PORT}")
    print("按 Ctrl+C 退出")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n已退出")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
