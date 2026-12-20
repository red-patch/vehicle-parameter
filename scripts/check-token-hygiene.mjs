#!/usr/bin/env node
/**
 * 门禁 3 — 硬编码色值 / fontSize 卫生棘轮基线校验脚本
 *
 * 扫描范围：src 目录下的 .ts / .tsx / .css
 * 显式豁免：
 *   - src/design-tokens/
 *   - src/styles/*.generated.*
 *   - __tests__/ 与 *.test.*
 *   - src/components/VehicleDesigner/Scene3D/（Three.js 物理材质与灯光色）
 *
 * 用法：
 *   node scripts/check-token-hygiene.mjs                    # 棘轮基线校验（拦截新增与单文件回潮）
 *   node scripts/check-token-hygiene.mjs --update-baseline  # 更新棘轮基线快照
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const SRC_ROOT = path.join(REPO_ROOT, 'src');
const BASELINE_PATH = path.join(REPO_ROOT, 'scripts/token-hygiene-baseline.json');

const SCAN_EXTS = new Set(['.ts', '.tsx', '.css']);

function isExempt(relPath) {
  const p = relPath.replace(/\\/g, '/');
  if (p.startsWith('src/design-tokens/')) return true;
  if (/^src\/styles\/[^/]+\.generated\./.test(p)) return true;
  if (p.includes('/__tests__/') || /\.test\.[a-z]+$/i.test(p)) return true;
  if (p.startsWith('src/components/VehicleDesigner/Scene3D/') || p === 'src/components/VehicleDesigner/Vehicle3D.tsx') return true;
  return false;
}

function walkFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, out);
    } else if (SCAN_EXTS.has(path.extname(entry.name))) {
      const rel = path.relative(REPO_ROOT, full).replace(/\\/g, '/');
      if (!isExempt(rel)) {
        out.push({ rel, full });
      }
    }
  }
  return out;
}

/** 剥离块注释与单行注释，避免注释里的色值示例触发误报 */
function stripComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:\\])\/\/[^\n]*/g, '$1');
}

function countViolations(source, ext) {
  const code = stripComments(source);
  // 1. 裸写 #RGB / #RRGGBB（排除 URL hash / SVG id 如 url(#...)）
  const hexMatches = code.match(/(?<![A-Za-z0-9_(&-])#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})\b/g) ?? [];
  // 2. 裸写 rgb( / rgba(（排除 rgb(var(--*-rgb) / ...)）
  const rgbMatches = code.match(/\brgba?\(\s*\d+/g) ?? [];
  // 3. TS/TSX 内联 fontSize: <number>
  const fontSizeMatches = ext === '.css' ? [] : (code.match(/\bfontSize\s*:\s*\d+/g) ?? []);

  return {
    hex: hexMatches.length,
    rgb: rgbMatches.length,
    fontSize: fontSizeMatches.length,
    total: hexMatches.length + rgbMatches.length + fontSizeMatches.length,
  };
}

function scanAll() {
  const files = walkFiles(SRC_ROOT).sort((a, b) => a.rel.localeCompare(b.rel));
  const perFile = {};
  let total = 0;

  for (const { rel, full } of files) {
    const src = fs.readFileSync(full, 'utf8');
    const counts = countViolations(src, path.extname(rel));
    if (counts.total > 0) {
      perFile[rel] = counts.total;
      total += counts.total;
    }
  }

  return { total, files: perFile };
}

function main() {
  const updateMode = process.argv.includes('--update-baseline');
  const current = scanAll();

  if (updateMode) {
    const payload = {
      version: 1,
      updatedAt: new Date().toISOString().slice(0, 10),
      total: current.total,
      files: current.files,
    };
    fs.writeFileSync(BASELINE_PATH, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
    console.log(
      `✅ Updated ${path.relative(REPO_ROOT, BASELINE_PATH)} (total=${current.total}, files=${Object.keys(current.files).length})`,
    );
    return;
  }

  if (!fs.existsSync(BASELINE_PATH)) {
    console.error('❌ Missing scripts/token-hygiene-baseline.json. Run with --update-baseline first.');
    process.exit(1);
  }

  const baseline = JSON.parse(fs.readFileSync(BASELINE_PATH, 'utf8'));
  const regressions = [];

  for (const [file, count] of Object.entries(current.files)) {
    const allowed = baseline.files?.[file] ?? 0;
    if (count > allowed) {
      regressions.push(`  - ${file}: ${count} > baseline ${allowed} (+${count - allowed})`);
    }
  }

  if (regressions.length > 0 || current.total > baseline.total) {
    console.error('❌ Token 卫生门禁未通过（检测到新增硬编码色值或内联 fontSize）：');
    for (const line of regressions) console.error(line);
    console.error(`   总计: current=${current.total} vs baseline=${baseline.total}`);
    console.error('   请改用 src/design-tokens/ 语义变量或 CSS Token（禁止新增裸写色值/字号）。');
    process.exit(1);
  }

  const reduced = baseline.total - current.total;
  const note = reduced > 0 ? `（较基线下降 ${reduced} 处，可运行 --update-baseline 收紧棘轮）` : '';
  console.log(`✅ Token 卫生门禁通过（current=${current.total} <= baseline=${baseline.total}）${note}`);
}

main();
