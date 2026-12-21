"""
HUMAN MESH — Persistent Live Generation Counter & Static Studio Server
Uses Python standard library (ThreadingHTTPServer + sqlite3) with:
- Atomic SQLite transactions & idempotent generation_id deduplication
- Server-Side Events (SSE) for real-time cross-visitor counter updates
- Static file serving for the Human Mesh studio
"""

import json
import os
import queue
import sqlite3
import threading
import time
from datetime import datetime, timezone
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse

PORT = int(os.environ.get("PORT", "8123"))
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DB_PATH = os.path.join(BASE_DIR, "generations.db")
VALID_MODES = {"dark", "lightPaper", "dissolve"}

db_lock = threading.Lock()
sse_clients = set()
sse_lock = threading.Lock()


def init_db():
    with sqlite3.connect(DB_PATH) as conn:
        conn.execute("PRAGMA journal_mode=WAL;")
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS generations (
                generation_id TEXT PRIMARY KEY,
                mode TEXT NOT NULL,
                created_at INTEGER NOT NULL
            )
            """
        )
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_generations_created_at ON generations(created_at)"
        )
        conn.commit()


def get_stats():
    now_ts = int(time.time())
    hour_ago = now_ts - 3600
    utc_today_start = int(
        datetime.now(timezone.utc)
        .replace(hour=0, minute=0, second=0, microsecond=0)
        .timestamp()
    )

    with db_lock:
        with sqlite3.connect(DB_PATH) as conn:
            total = conn.execute("SELECT COUNT(*) FROM generations").fetchone()[0]
            today = conn.execute(
                "SELECT COUNT(*) FROM generations WHERE created_at >= ?",
                (utc_today_start,),
            ).fetchone()[0]
            last_hour = conn.execute(
                "SELECT COUNT(*) FROM generations WHERE created_at >= ?",
                (hour_ago,),
            ).fetchone()[0]
            rows = conn.execute(
                "SELECT mode, COUNT(*) FROM generations GROUP BY mode"
            ).fetchall()

    by_mode = {"dark": 0, "lightPaper": 0, "dissolve": 0}
    for mode, cnt in rows:
        if mode in by_mode:
            by_mode[mode] = cnt

    return {
        "total": total,
        "today": today,
        "lastHour": last_hour,
        "byMode": by_mode,
        "updatedAt": now_ts,
    }


def record_generation(generation_id: str, mode: str) -> tuple[bool, dict]:
    now_ts = int(time.time())
    inserted = False
    with db_lock:
        with sqlite3.connect(DB_PATH) as conn:
            conn.execute("BEGIN IMMEDIATE")
            cur = conn.execute(
                "INSERT OR IGNORE INTO generations (generation_id, mode, created_at) VALUES (?, ?, ?)",
                (generation_id, mode, now_ts),
            )
            inserted = cur.rowcount > 0
            conn.commit()
    return inserted, get_stats()


def broadcast_stats(stats: dict):
    payload = f"data: {json.dumps(stats)}\n\n".encode("utf-8")
    with sse_lock:
        dead = []
        for q in sse_clients:
            try:
                q.put_nowait(payload)
            except queue.Full:
                dead.append(q)
        for q in dead:
            sse_clients.discard(q)


class StudioHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=BASE_DIR, **kwargs)

    def log_message(self, format, *args):
        # Keep server logs quiet and clean
        pass

    def send_json(self, status: int, data: dict):
        body = json.dumps(data).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        parsed = urlparse(self.path)
        if parsed.path == "/api/stats":
            self.send_json(200, get_stats())
            return

        if parsed.path == "/api/events":
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.send_header("Cache-Control", "no-cache")
            self.send_header("Connection", "keep-alive")
            self.end_headers()

            client_q = queue.Queue(maxsize=32)
            with sse_lock:
                sse_clients.add(client_q)

            try:
                # Send initial stats immediately
                init_payload = f"data: {json.dumps(get_stats())}\n\n".encode("utf-8")
                self.wfile.write(init_payload)
                self.wfile.flush()

                while True:
                    try:
                        msg = client_q.get(timeout=20)
                        self.wfile.write(msg)
                        self.wfile.flush()
                    except queue.Empty:
                        # Keep-alive heartbeat
                        self.wfile.write(b": ping\n\n")
                        self.wfile.flush()
            except (BrokenPipeError, ConnectionResetError, OSError):
                pass
            finally:
                with sse_lock:
                    sse_clients.discard(client_q)
            return

        super().do_GET()

    def do_POST(self):
        parsed = urlparse(self.path)
        if parsed.path != "/api/generations":
            self.send_json(404, {"error": "Not found"})
            return

        try:
            length = int(self.headers.get("Content-Length", "0"))
            if length <= 0 or length > 2048:
                self.send_json(400, {"error": "Invalid payload size"})
                return
            raw = self.rfile.read(length)
            data = json.loads(raw.decode("utf-8"))
        except Exception:
            self.send_json(400, {"error": "Invalid JSON"})
            return

        gen_id = str(data.get("generationId", "")).strip()
        mode = str(data.get("mode", "")).strip()

        if not gen_id or len(gen_id) < 8 or len(gen_id) > 80:
            self.send_json(400, {"error": "Invalid generationId"})
            return
        if mode not in VALID_MODES:
            self.send_json(400, {"error": "Invalid mode"})
            return

        inserted, stats = record_generation(gen_id, mode)
        if inserted:
            broadcast_stats(stats)

        self.send_json(200, {"recorded": inserted, "stats": stats})


if __name__ == "__main__":
    init_db()
    server = ThreadingHTTPServer(("0.0.0.0", PORT), StudioHandler)
    print(f"HUMAN MESH Studio server running on http://localhost:{PORT}")
    server.serve_forever()
