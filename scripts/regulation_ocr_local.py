#!/usr/bin/env python3
"""
法规标准库 · 本地 OCR 入库（macOS Vision，零外部依赖、不需任何云账号）

与 regulation_ocr.py（百度云）产物格式一致，落在同一个 _ocr/ 目录，
index.json 里用 engine 字段区分（macos-vision / baidu-unlimited-ocr）。

用法：
  python3 scripts/regulation_ocr_local.py --list
  python3 scripts/regulation_ocr_local.py --all [--dpi 200] [--workers 4]
  python3 scripts/regulation_ocr_local.py --standard-no "GB 4785"
"""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BIN = ROOT / "scripts/.bin/pdf_ocr"
SRC = ROOT / "scripts/pdf_ocr.swift"
LIB_ROOT = Path("/Users/ethan/车型数据库/法规标准")
OCR_DIR = LIB_ROOT / "_ocr"
SIDECAR = LIB_ROOT / "_regulations.json"


def log(msg: str) -> None:
    print(f"[{time.strftime('%H:%M:%S')}] {msg}", flush=True)


def ensure_bin() -> Path:
    if not BIN.exists() or BIN.stat().st_mtime < SRC.stat().st_mtime:
        BIN.parent.mkdir(parents=True, exist_ok=True)
        log("编译 pdf_ocr.swift …")
        subprocess.run(
            ["swiftc", "-O", str(SRC), "-o", str(BIN)],
            check=True,
            capture_output=True,
        )
    return BIN


def has_text_layer(path: Path) -> bool:
    try:
        from pypdf import PdfReader

        r = PdfReader(str(path))
        return len("".join((p.extract_text() or "") for p in r.pages[:3])) > 100
    except Exception:
        return False


def slug(rec: dict) -> str:
    no = rec.get("standardNo") or "UNKNOWN"
    year = rec.get("year") or ""
    return f"{no.replace('/', '-').replace(' ', '-')}-{year}".strip("-")


def ocr_file(bin_path: Path, pdf: Path, dpi: int) -> list[dict]:
    out = subprocess.run(
        [str(bin_path), str(pdf), str(dpi)],
        capture_output=True,
        timeout=3600,
    )
    if out.returncode != 0:
        raise RuntimeError(out.stderr.decode("utf-8", "replace")[:300])
    return json.loads(out.stdout.decode("utf-8"))


def to_markdown(pages: list[dict], meta: dict) -> str:
    out = [f"# {meta.get('standardNo', '')} {meta.get('year') or ''} {meta.get('title', '')}", ""]
    for p in pages:
        out.append(f"\n<!-- page {p['page']} -->\n")
        out.append(p["text"])
    return "\n".join(out)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--all", action="store_true")
    ap.add_argument("--standard-no", default=None)
    ap.add_argument("--dpi", type=int, default=200)
    ap.add_argument("--workers", type=int, default=4)
    ap.add_argument("--list", action="store_true")
    args = ap.parse_args()

    records = json.loads(SIDECAR.read_text(encoding="utf-8"))["records"]
    index_path = OCR_DIR / "index.json"
    index = json.loads(index_path.read_text(encoding="utf-8")) if index_path.exists() else {}

    targets = []
    for rec in records:
        fn = rec.get("fileName")
        if not fn:
            continue
        pdf = LIB_ROOT / fn
        if not pdf.exists() or pdf.stat().st_size == 0:
            continue
        if args.standard_no and rec.get("standardNo") != args.standard_no:
            continue
        if has_text_layer(pdf):
            continue
        key = slug(rec)
        if key in index and index[key].get("engine") == "macos-vision" and not args.all:
            log(f"跳过（已有产物）{rec.get('standardNo')}")
            continue
        targets.append((rec, pdf, key))

    log(f"待处理 {len(targets)} 份（本地 Vision，dpi={args.dpi}）")
    for rec, pdf, key in targets:
        log(f"  {rec.get('standardNo')} {rec.get('title', '')[:40]}")
    if args.list or not args.all:
        return 0

    bin_path = ensure_bin()
    OCR_DIR.mkdir(parents=True, exist_ok=True)
    lock = __import__("threading").Lock()

    def work(item):
        rec, pdf, key = item
        t0 = time.time()
        try:
            pages = ocr_file(bin_path, pdf, args.dpi)
        except Exception as e:
            return key, None, f"{rec.get('standardNo')}: {e}"
        meta = {
            "standardNo": rec.get("standardNo"),
            "year": rec.get("year"),
            "title": rec.get("title"),
            "fileName": rec.get("fileName"),
        }
        with lock:
            (OCR_DIR / f"{key}.json").write_text(
                json.dumps({"pages": pages}, ensure_ascii=False, indent=1), encoding="utf-8"
            )
            (OCR_DIR / f"{key}.md").write_text(to_markdown(pages, meta), encoding="utf-8")
            index[key] = {
                **meta,
                "size": pdf.stat().st_size,
                "mtime": int(pdf.stat().st_mtime),
                "engine": "macos-vision",
                "dpi": args.dpi,
                "at": time.strftime("%Y-%m-%dT%H:%M:%S"),
                "pages": len(pages),
            }
            index_path.write_text(
                json.dumps(index, ensure_ascii=False, indent=1), encoding="utf-8"
            )
        chars = sum(len(p["text"]) for p in pages)
        return key, (rec.get("standardNo"), len(pages), chars, time.time() - t0), None

    with ThreadPoolExecutor(max_workers=args.workers) as ex:
        for key, ok, err in ex.map(work, targets):
            if err:
                log(f"  ✗ {err}")
            else:
                no, np_, chars, dt = ok
                log(f"  ✓ {no} {np_}页 {chars}字 {dt:.0f}s")

    log(f"完成。索引：{index_path}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
