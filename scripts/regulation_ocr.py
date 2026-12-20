#!/usr/bin/env python3
"""
法规标准库 · 扫描件 OCR 入库（百度 文档解析 / Unlimited-OCR）

用途：把 {资产库}/法规标准/ 下无文字层的 PDF 批量 OCR，产物落到 _ocr/ 目录。
产物：
  _ocr/<标准号>-<年份>.json   解析结果全文（含 pages/layouts/tables）
  _ocr/<标准号>-<年份>.md     整份 Markdown
  _ocr/index.json             索引：哪个文件、用什么引擎、什么时候跑、花了几页

原则：
- 原 PDF 是事实源，绝不改写；OCR 产物独立存放
- 增量：已有产物且文件 size+mtime 未变 → 跳过
- 凭证读 ~/.config/vehicle-parameter/baidu-ocr.json，不入仓库

用法：
  python3 scripts/regulation_ocr.py --list                 # 列出待处理
  python3 scripts/regulation_ocr.py --standard-no "GB 4785" # 跑指定
  python3 scripts/regulation_ocr.py --all                  # 跑全部待处理
  python3 scripts/regulation_ocr.py --all --dry-run        # 只看会跑什么
  python3 scripts/regulation_ocr.py --all --engine paddle  # 换引擎对比
"""

from __future__ import annotations

import argparse
import base64
import json
import os
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path

CRED_PATH = Path.home() / ".config/vehicle-parameter/baidu-ocr.json"
LIB_ROOT = Path("/Users/ethan/车型数据库/法规标准")
OCR_DIR = LIB_ROOT / "_ocr"
SIDECAR = LIB_ROOT / "_regulations.json"

ENGINES = {
    "unlimited": {
        "submit": "https://aip.baidubce.com/rest/2.0/brain/online/v2/unlimited-ocr-parser/task",
        "query": "https://aip.baidubce.com/rest/2.0/brain/online/v2/unlimited-ocr-parser/task/query",
    },
    "paddle": {
        "submit": "https://aip.baidubce.com/rest/2.0/brain/online/v2/paddle-vl-parser/task",
        "query": "https://aip.baidubce.com/rest/2.0/brain/online/v2/paddle-vl-parser/task/query",
    },
}

SPLIT_THRESHOLD_MB = 40  # 超过此大小（MB）改走拆单页提交


def log(msg: str) -> None:
    print(f"[{time.strftime('%H:%M:%S')}] {msg}", flush=True)


def make_auth(api_key: str, secret_key: str) -> str:
    """百度新版 IAM 密钥：整个 bce-v3/AK/SK 串直接作为 Bearer 令牌。

    注意：不是老式 OAuth client_credentials（那会报 unknown client id）。
    """
    return f"Bearer bce-v3/{api_key}/{secret_key}"


def post_form(url: str, fields: dict, auth: str, timeout: int = 180) -> dict:
    body = urllib.parse.urlencode(fields).encode()
    req = urllib.request.Request(url, data=body)
    req.add_header("Content-Type", "application/x-www-form-urlencoded")
    req.add_header("Authorization", auth)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read())


def post_form_retry(url: str, fields: dict, auth: str, retries: int = 5) -> dict:
    """QPS 限流（error_code 18）等可重试错误做指数退避。"""
    delay = 5.0
    last = None
    for _ in range(retries):
        resp = post_form(url, fields, auth)
        code = resp.get("error_code")
        if not code:
            return resp
        last = resp
        if code == 18:  # QPS limit
            time.sleep(delay)
            delay = min(delay * 1.6, 40)
            continue
        raise RuntimeError(f"error_code={code}: {resp.get('error_msg')}")
    raise RuntimeError(f"重试耗尽: {last}")


def download(url: str, timeout: int = 300) -> bytes:
    with urllib.request.urlopen(url, timeout=timeout) as r:
        return r.read()


def load_records() -> list[dict]:
    with SIDECAR.open(encoding="utf-8") as f:
        return json.load(f)["records"]


def has_text_layer(path: Path) -> bool:
    """快速判断：有文字层就不需要 OCR。复用 pypdf。"""
    try:
        from pypdf import PdfReader

        reader = PdfReader(str(path))
        text = "".join((p.extract_text() or "") for p in reader.pages[:3])
        return len(text) > 100
    except Exception:
        return False


def page_count(path: Path) -> int:
    try:
        from pypdf import PdfReader

        return len(PdfReader(str(path)).pages)
    except Exception:
        return 0


def slug(rec: dict) -> str:
    no = rec.get("standardNo") or "UNKNOWN"
    year = rec.get("year") or ""
    return f"{no.replace('/', '-').replace(' ', '-')}-{year}".strip("-")


def ocr_one(path: Path, auth: str, engine: str, pages: list[int] | None = None) -> dict:
    """提交 → 轮询 → 下载结果。返回 parse_result dict。"""
    cfg = ENGINES[engine]
    size_mb = path.stat().st_size / 1024 / 1024
    if size_mb > SPLIT_THRESHOLD_MB:
        return ocr_split(path, auth, engine, pages)

    with path.open("rb") as f:
        payload = base64.b64encode(f.read()).decode()

    fields = {"file_data": payload, "file_name": path.name}
    if pages:
        fields["page_filter"] = json.dumps(pages)

    log(f"  提交 {path.name} ({size_mb:.1f}MB)")
    resp = post_form_retry(cfg["submit"], fields, auth)
    if resp.get("error_code"):
        raise RuntimeError(f"提交失败 {resp.get('error_code')}: {resp.get('error_msg')}")
    task_id = resp["result"]["task_id"]

    # 轮询
    for attempt in range(90):
        time.sleep(6 if attempt < 10 else 12)
        q = post_form_retry(cfg["query"], {"task_id": task_id}, auth)
        if q.get("error_code"):
            raise RuntimeError(f"查询失败 {q.get('error_code')}: {q.get('error_msg')}")
        status = q["result"].get("status")
        if status == "success":
            log(f"  完成 {path.name}")
            return {
                "result": json.loads(download(q["result"]["parse_result_url"])),
                "markdown": download(q["result"]["markdown_url"]).decode("utf-8", "replace"),
                "cost_page_num": q["result"].get("cost_page_num"),
            }
        if status == "failed":
            raise RuntimeError(f"解析失败: {q['result'].get('task_error')}")
        log(f"  轮询 {status} ({attempt+1})")

    raise TimeoutError(f"{path.name} 轮询超时，task_id={task_id}")


def ocr_split(path: Path, auth: str, engine: str, pages: list[int] | None = None) -> dict:
    """大文件（>50MB）file_data 直传会断流：拆成单页 PDF 分别提交，再合并。

    官方限制：file_data 路径下 PDF ≤50MB；超限须走 file_url（需公网可访问 URL）。
    拆单页是最省事且不外泄文件的做法。
    """
    import tempfile

    from pypdf import PdfReader, PdfWriter

    log(f"  {path.name} 超过 {SPLIT_THRESHOLD_MB}MB，拆单页提交")
    reader = PdfReader(str(path))
    total = len(reader.pages)
    merged_pages: list[dict] = []
    merged_md: list[str] = []
    cost = 0

    with tempfile.TemporaryDirectory() as td:
        for i in range(total):
            pno = i + 1
            if pages and pno not in pages:
                continue
            writer = PdfWriter()
            writer.add_page(reader.pages[i])
            one = Path(td) / f"p{pno}.pdf"
            with one.open("wb") as fh:
                writer.write(fh)

            data = base64.b64encode(one.read_bytes()).decode()
            resp = post_form_retry(
                ENGINES[engine]["submit"],
                {"file_data": data, "file_name": f"{path.stem}-p{pno}.pdf"},
                auth,
            )
            if resp.get("error_code"):
                raise RuntimeError(f"第{pno}页提交失败: {resp.get('error_msg')}")
            task_id = resp["result"]["task_id"]

            done = None
            for attempt in range(90):
                time.sleep(5 if attempt < 8 else 10)
                q = post_form_retry(ENGINES[engine]["query"], {"task_id": task_id}, auth)
                if q.get("error_code"):
                    raise RuntimeError(f"第{pno}页查询失败: {q.get('error_msg')}")
                st = q["result"].get("status")
                if st == "success":
                    done = q["result"]
                    break
                if st == "failed":
                    raise RuntimeError(f"第{pno}页解析失败: {q['result'].get('task_error')}")

            if done is None:
                raise TimeoutError(f"第{pno}页轮询超时")
            pr = json.loads(download(done["parse_result_url"]))
            cost += done.get("cost_page_num") or 1
            for pg in pr.get("pages") or []:
                pg["page_num"] = pno - 1  # 保持百度的 0-based 约定，由索引层统一 +1
                merged_pages.append(pg)
            merged_md.append(f"\n<!-- page {pno} -->\n" + (done.get("markdown_url") and download(done["markdown_url"]).decode("utf-8", "replace") or ""))
            log(f"    页 {pno}/{total} ✓")
            time.sleep(1)

    return {
        "result": {"file_name": path.name, "file_id": "split", "pages": merged_pages},
        "markdown": "\n".join(merged_md),
        "cost_page_num": cost,
    }


def probe(auth: str, engine: str) -> int:
    """用 1x1 PNG 探一下鉴权与额度是否已生效。"""
    png = base64.b64encode(
        bytes.fromhex(
            "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c489"
            "0000000a49444154789c6360000002000100ffff03000006000557bfabd40000000049454e44ae426082"
        )
    ).decode()
    fields = {"file_data": png, "file_name": "probe.png"}
    resp = post_form(ENGINES[engine]["submit"], fields, auth)
    code = resp.get("error_code")
    if not code:
        log(f"✅ 额度可用，任务已创建：{resp['result'].get('task_id')}")
        return 0
    msg = resp.get("error_msg", "")
    log(f"❌ error_code={code} {msg}")
    hints = {
        18: "账号/密钥在 AI 开放能力上 QPS=0 → 进「文字识别控制台」概览页触发免费资源发放（约10分钟），并确认该 API Key 权限范围含 OCR 接口",
        23: "API Key 不正确 → 检查 bce-v3/AK/SK 是否完整",
        100: "参数问题",
    }
    if code in hints:
        log("→ " + hints[code])
    return 1


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--all", action="store_true")
    ap.add_argument("--standard-no", default=None)
    ap.add_argument("--engine", default="unlimited", choices=list(ENGINES))
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--force", action="store_true")
    ap.add_argument("--probe", action="store_true", help="只测鉴权与额度，不跑文件")
    ap.add_argument("--pages", default=None, help="只跑指定页，如 1,3,5-7")
    args = ap.parse_args()

    if not CRED_PATH.exists():
        log(f"缺凭证: {CRED_PATH}")
        return 1
    cred = json.loads(CRED_PATH.read_text())
    auth = make_auth(cred["apiKey"], cred["secretKey"])
    log("凭证就绪（Bearer bce-v3）")

    if args.probe:
        return probe(auth, args.engine)

    records = load_records()
    index_path = OCR_DIR / "index.json"
    index = json.loads(index_path.read_text()) if index_path.exists() else {}

    targets = []
    for rec in records:
        fn = rec.get("fileName")
        if not fn:
            continue
        p = LIB_ROOT / fn
        if not p.exists() or p.stat().st_size == 0:
            continue
        if args.standard_no and rec.get("standardNo") != args.standard_no:
            continue
        if not args.force and has_text_layer(p):
            continue
        key = slug(rec)
        if not args.force and key in index:
            old = index[key]
            if old.get("size") == p.stat().st_size and old.get("engine") == args.engine:
                log(f"跳过（已有产物）{rec.get('standardNo')} {rec.get('title','')[:30]}")
                continue
        targets.append((rec, p, key))

    log(f"待处理 {len(targets)} 份（引擎={args.engine}）")
    for rec, p, key in targets:
        n = page_count(p)
        log(f"  {rec.get('standardNo')} {n}页 {rec.get('title','')[:40]}")

    if args.dry_run or not args.all:
        if not args.all and args.standard_no:
            pass
        else:
            return 0

    OCR_DIR.mkdir(parents=True, exist_ok=True)
    page_filter = None
    if args.pages:
        page_filter = []
        for part in args.pages.split(","):
            if "-" in part:
                a, b = part.split("-")
                page_filter.extend(range(int(a), int(b) + 1))
            else:
                page_filter.append(int(part))

    ok = 0
    for rec, p, key in targets:
        try:
            out = ocr_one(p, auth, args.engine, page_filter)
        except Exception as e:
            log(f"  ✗ 失败 {rec.get('standardNo')}: {e}")
            continue
        suffix = "baidu" if args.engine == "unlimited" else "paddle"
        (OCR_DIR / f"{key}.{suffix}.json").write_text(
            json.dumps(out["result"], ensure_ascii=False, indent=1), encoding="utf-8"
        )
        (OCR_DIR / f"{key}.{suffix}.md").write_text(out["markdown"], encoding="utf-8")
        index[key] = {
            "standardNo": rec.get("standardNo"),
            "year": rec.get("year"),
            "title": rec.get("title"),
            "fileName": rec.get("fileName"),
            "size": p.stat().st_size,
            "mtime": int(p.stat().st_mtime),
            "engine": args.engine,
            "at": time.strftime("%Y-%m-%dT%H:%M:%S"),
            "cost_page_num": out.get("cost_page_num"),
        }
        index_path.write_text(json.dumps(index, ensure_ascii=False, indent=1), encoding="utf-8")
        ok += 1
        time.sleep(3)  # 尊重 QPS=2

    log(f"完成 {ok}/{len(targets)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
