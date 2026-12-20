#!/usr/bin/env python3
"""
法规标准库 · 正文检索索引（SQLite FTS5 + 中文 bigram 分词）

数据来源三条腿：
  1. 有文字层的 PDF → pypdf 直接抽（原文，准确）
  2. 本地 Vision OCR 产物 → _ocr/<slug>.json（scripts/pdf_ocr.swift 生成）
  3. 百度 Unlimited-OCR 产物 → _ocr/<slug>.json（结构化，含 tables）

中文分词：自研 bigram（重叠 2-gram）+ 拉丁词。
  - 不用 jieba（无依赖）
  - 不用 FTS5 trigram（要求 ≥3 字符，"灯光"这种 2 字词查不了）
  - bigram 查询天然等价于子串匹配："信息安全" → AND(信息, 息安, 安全)

用法：
  python3 scripts/regulation_index.py --build          # 建/重建索引
  python3 scripts/regulation_index.py --search "信息安全"
  python3 scripts/regulation_index.py --search "外廓尺寸" --limit 20 --json
"""

from __future__ import annotations

import argparse
import json
import re
import sqlite3
import sys
import time
import unicodedata
from pathlib import Path

LIB_ROOT = Path("/Users/ethan/车型数据库/法规标准")
OCR_DIR = LIB_ROOT / "_ocr"
SIDECAR = LIB_ROOT / "_regulations.json"
DB_PATH = LIB_ROOT / "_index.db"

CJK = re.compile(r"[㐀-䶿一-鿿豈-﫿]")
CLAUSE_RE = re.compile(r"^\s*(\d+(?:\.\d+){0,4})\s+(?=\S)")
LATIN_RE = re.compile(r"[A-Za-z0-9][A-Za-z0-9._\-/]*")

MAX_CHUNK = 900
OVERLAP = 120


# ---------------- 分词 ----------------

def tokenize(text: str) -> list[str]:
    """中文 bigram + 拉丁词 → FTS5 索引词表。"""
    toks: list[str] = []
    i = 0
    n = len(text)
    while i < n:
        ch = text[i]
        if CJK.match(ch):
            j = i
            while j < n and CJK.match(text[j]):
                j += 1
            run = text[i:j]
            if len(run) == 1:
                toks.append(run)
            else:
                for k in range(len(run) - 1):
                    toks.append(run[k : k + 2])
            i = j
        elif ch.isalnum() or ch in "._-/":
            m = LATIN_RE.match(text, i)
            if m and m.group():
                toks.append(m.group().lower())
                i = m.end()
            else:
                i += 1
        else:
            i += 1
    return toks


def match_expr(query: str) -> str | None:
    """把查询转成 FTS5 MATCH 表达式（AND 串联 bigram）。"""
    toks = tokenize(query)
    toks = [t for t in toks if t]
    if not toks:
        return None
    seen: list[str] = []
    for t in toks:
        if t not in seen:
            seen.append(t)
    return " AND ".join('"' + t.replace('"', '""') + '"' for t in seen)


# ---------------- 切块 ----------------

def split_clauses(lines: list[str]) -> list[tuple[str | None, str]]:
    """按条款号切块；返回 [(条款号, 文本)]。切不出就按段落合并。"""
    chunks: list[tuple[str | None, list[str]]] = []
    cur_clause: str | None = None
    cur: list[str] = []
    for ln in lines:
        m = CLAUSE_RE.match(ln)
        if m:
            if cur:
                chunks.append((cur_clause, cur))
            cur_clause = m.group(1)
            cur = [ln]
        else:
            cur.append(ln)
    if cur:
        chunks.append((cur_clause, cur))

    out: list[tuple[str | None, str]] = []
    for clause, ls in chunks:
        body = "\n".join(ls).strip()
        if not body:
            continue
        if len(body) <= MAX_CHUNK:
            out.append((clause, body))
        else:
            # 超长块再切窗（条款正文通常不长，偶尔整章没编号会很长）
            paras = re.split(r"\n(?=\S)", body)
            buf = ""
            for p in paras:
                if len(buf) + len(p) > MAX_CHUNK and buf:
                    out.append((clause, buf))
                    buf = buf[-OVERLAP:] + "\n" + p
                else:
                    buf = (buf + "\n" + p) if buf else p
            if buf:
                out.append((clause, buf))
    return out


def text_layer_pages(pdf: Path) -> list[tuple[int, str]]:
    from pypdf import PdfReader

    r = PdfReader(str(pdf))
    pages = []
    for i, p in enumerate(r.pages):
        try:
            pages.append((i + 1, p.extract_text() or ""))
        except Exception:
            pages.append((i + 1, ""))
    return pages


def ocr_pages(slug: str) -> tuple[list[tuple[int, str]], str] | None:
    """按优先级取 OCR 产物：百度(带表格结构) > 本地 Vision。"""
    for suffix, engine in (("baidu", "baidu-unlimited-ocr"), ("macos", "macos-vision")):
        f = OCR_DIR / f"{slug}.{suffix}.json"
        if not f.exists():
            continue
        try:
            d = json.loads(f.read_text(encoding="utf-8"))
        except Exception:
            continue
        pages = d.get("pages")
        if not pages:
            continue
        out = []
        for p in pages:
            if suffix == "baidu":
                # 百度：page_num 是 0-based；text 里混了表格 HTML，优先用干净的 markdown
                pno = int(p.get("page_num") or 0) + 1
                body = (p.get("markdown") or p.get("text") or "").strip()
                for t in p.get("tables") or []:
                    tm = (t.get("markdown") or "").strip()
                    if tm:
                        body += "\n" + tm
            else:
                # 本地 Vision：page 是 1-based
                pno = int(p.get("page") or 0)
                body = (p.get("text") or "").strip()
            out.append((pno, body))
        return out, engine
    return None


# ---------------- 建库 ----------------

SCHEMA = """
PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS docs (
  id INTEGER PRIMARY KEY,
  standard_no TEXT, year TEXT, title TEXT, level TEXT,
  domains TEXT, file_name TEXT, source TEXT, page_count INTEGER
);
CREATE TABLE IF NOT EXISTS chunks (
  id INTEGER PRIMARY KEY,
  doc_id INTEGER REFERENCES docs(id),
  page INTEGER, clause TEXT, text TEXT, tokens TEXT
);
CREATE INDEX IF NOT EXISTS idx_chunks_doc ON chunks(doc_id);
CREATE VIRTUAL TABLE IF NOT EXISTS chunks_fts
  USING fts5(tokens, content='chunks', content_rowid='id');
"""


def build() -> int:
    if DB_PATH.exists():
        DB_PATH.unlink()
    for ext in ("-wal", "-shm"):
        p = Path(str(DB_PATH) + ext)
        if p.exists():
            p.unlink()

    con = sqlite3.connect(str(DB_PATH))
    con.executescript(SCHEMA)

    records = json.loads(SIDECAR.read_text(encoding="utf-8"))["records"]
    t0 = time.time()
    ndoc = nchunk = 0

    for rec in records:
        fn = rec.get("fileName")
        if not fn:
            continue
        pdf = LIB_ROOT / fn
        if not pdf.exists() or pdf.stat().st_size == 0:
            continue
        no = rec.get("standardNo") or ""
        year = rec.get("year") or ""
        slug = f"{no.replace('/', '-').replace(' ', '-')}-{year}".strip("-")

        got = ocr_pages(slug)
        if got is not None:
            pages, source = got
        else:
            try:
                pages = text_layer_pages(pdf)
                source = "text"
            except Exception:
                continue

        cur = con.execute(
            "INSERT INTO docs (standard_no, year, title, level, domains, file_name, source, page_count)"
            " VALUES (?,?,?,?,?,?,?,?)",
            (
                no,
                year,
                rec.get("title"),
                rec.get("level"),
                ",".join(rec.get("domains") or []),
                fn,
                source,
                len(pages),
            ),
        )
        doc_id = cur.lastrowid
        ndoc += 1

        for page_no, text in pages:
            if not text or not text.strip():
                continue
            for clause, body in split_clauses(text.split("\n")):
                toks = " ".join(tokenize(body))
                if not toks:
                    continue
                c = con.execute(
                    "INSERT INTO chunks (doc_id, page, clause, text, tokens) VALUES (?,?,?,?,?)",
                    (doc_id, page_no, clause, body, toks),
                )
                con.execute(
                    "INSERT INTO chunks_fts (rowid, tokens) VALUES (?,?)", (c.lastrowid, toks)
                )
                nchunk += 1

    con.commit()
    con.execute("INSERT INTO chunks_fts(chunks_fts) VALUES('optimize')")
    con.commit()
    con.close()
    print(f"✅ 建库完成 {ndoc} 文档 / {nchunk} 块 / {time.time()-t0:.1f}s → {DB_PATH}")
    return 0


# ---------------- 检索 ----------------

def snippet(text: str, keyword: str, width: int = 90) -> str:
    kw = keyword.strip()
    low = text.lower()
    idx = low.find(kw.lower())
    if idx < 0:
        # 退化：用分词后的第一个 bigram 找
        for t in tokenize(kw):
            j = low.find(t)
            if j >= 0:
                idx = j
                break
    if idx < 0:
        return text[:width].replace("\n", " ")
    s = max(0, idx - width // 2)
    e = min(len(text), idx + len(kw) + width // 2)
    frag = text[s:e].replace("\n", " ")
    return ("…" if s > 0 else "") + frag + ("…" if e < len(text) else "")


def search(keyword: str, limit: int = 20, json_out: bool = False) -> int:
    if not DB_PATH.exists():
        print(f"索引不存在，请先 --build")
        return 1
    expr = match_expr(keyword)
    if not expr:
        print("查询为空")
        return 1
    con = sqlite3.connect(str(DB_PATH))
    rows = con.execute(
        """
        SELECT d.standard_no, d.year, d.title, d.level, d.file_name, d.source,
               c.page, c.clause, c.text,
               bm25(chunks_fts) AS score
        FROM chunks_fts
        JOIN chunks c ON c.id = chunks_fts.rowid
        JOIN docs   d ON d.id = c.doc_id
        WHERE chunks_fts MATCH ?
        ORDER BY score
        LIMIT ?
        """,
        (expr, limit),
    ).fetchall()
    con.close()

    if json_out:
        out = [
            {
                "standardNo": r[0], "year": r[1], "title": r[2], "level": r[3],
                "fileName": r[4], "source": r[5], "page": r[6], "clause": r[7],
                "snippet": snippet(r[8], keyword),
            }
            for r in rows
        ]
        print(json.dumps(out, ensure_ascii=False, indent=1))
        return 0

    if not rows:
        print(f"未命中「{keyword}」")
        return 0

    print(f"「{keyword}」命中 {len(rows)} 条（按相关度）\n")
    cur_std = None
    for r in rows:
        if r[0] != cur_std:
            cur_std = r[0]
            print(f"\n=== {r[0]} {r[1] or ''} {r[2]}  [{r[5]}]")
        loc = f"p{r[6]}" + (f" 条款{r[7]}" if r[7] else "")
        print(f"  · {loc}: {snippet(r[8], keyword)}")
    return 0


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--build", action="store_true")
    ap.add_argument("--search", default=None)
    ap.add_argument("--limit", type=int, default=20)
    ap.add_argument("--json", action="store_true")
    args = ap.parse_args()
    if args.build:
        return build()
    if args.search:
        return search(args.search, args.limit, args.json)
    ap.print_help()
    return 0


if __name__ == "__main__":
    sys.exit(main())
