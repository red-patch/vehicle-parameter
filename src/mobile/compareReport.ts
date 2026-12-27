import { BRAND_SCALE, SEMANTIC_LIGHT } from '../design-tokens';
import type { MobileAssetDetail, MobileFieldGroup } from './types';

export interface CompareVehicleEntry {
    fileName: string;
    productName: string;
    detail: MobileAssetDetail;
}

export interface CompareRow {
    key: string;
    group: string;
    name: string;
    values: string[];
    hasDiff: boolean;
    allEmpty: boolean;
}

export function formatParamValue(v: unknown): string {
    if (v === null || v === undefined) return '';
    if (typeof v === 'boolean') return v ? '是' : '否';
    return String(v).trim();
}

export const COMPARE_SUMMARY_MAX_DIFFS = 80;

/** 将多台车型参数归一化为可横向比对的行矩阵 */
export function buildCompareMatrix(entries: CompareVehicleEntry[]): CompareRow[] {
    const rowMap = new Map<string, { group: string; name: string; values: string[] }>();
    const total = entries.length;

    entries.forEach((entry, colIdx) => {
        for (const p of entry.detail.parameters || []) {
            const name = (p.name || '').trim();
            if (!name) continue;
            const group = (p.group || '基本参数').trim() || '基本参数';
            const key = `${group}:::${name}`;
            let row = rowMap.get(key);
            if (!row) {
                row = { group, name, values: Array(total).fill('') };
                rowMap.set(key, row);
            }
            const val = formatParamValue(p.value);
            if (val && !row.values[colIdx]) {
                row.values[colIdx] = val;
            }
        }
    });

    const rows: CompareRow[] = [];
    for (const [key, row] of rowMap.entries()) {
        const nonEmpty = row.values.filter((v) => v !== '');
        const allEmpty = nonEmpty.length === 0;
        const distinct = new Set(row.values.map((v) => v.toLowerCase()));
        const hasDiff = distinct.size > 1;
        rows.push({
            key,
            group: row.group,
            name: row.name,
            values: row.values,
            hasDiff,
            allEmpty,
        });
    }
    return rows;
}

function escapeHtml(text: string): string {
    return text
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

/** 生成可脱离电脑独立打开的 HTML 对比报告（曜蓝配色、差异高亮、移动与桌面双适配） */
export function generateStandaloneCompareHtml(
    entries: CompareVehicleEntry[],
    rows: CompareRow[],
    onlyDiff: boolean,
): string {
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
    const visible = rows.filter((r) => !r.allEmpty && (!onlyDiff || r.hasDiff));
    const diffCount = rows.filter((r) => !r.allEmpty && r.hasDiff).length;

    const headerCells = entries
        .map((e) => `<th>${escapeHtml(e.productName)}</th>`)
        .join('');

    let lastGroup = '';
    const bodyRows = visible
        .map((row) => {
            let groupRow = '';
            if (row.group !== lastGroup) {
                lastGroup = row.group;
                groupRow = `<tr class="grp"><td colspan="${entries.length + 1}">${escapeHtml(row.group)}</td></tr>`;
            }
            const cells = row.values
                .map((v) => `<td>${v ? escapeHtml(v) : '<span class="empty">—</span>'}</td>`)
                .join('');
            return `${groupRow}<tr class="${row.hasDiff ? 'diff' : ''}"><th>${escapeHtml(row.name)}</th>${cells}</tr>`;
        })
        .join('\n');

    return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>车型参数对比报告 · 整车产品工作台 VPW</title>
<style>
  body{margin:0;padding:16px;font:14px/1.5 -apple-system,BlinkMacSystemFont,"PingFang SC","Segoe UI",sans-serif;background:${SEMANTIC_LIGHT['--surface-1']};color:${SEMANTIC_LIGHT['--text-1']}}
  .wrap{max-width:1120px;margin:0 auto;background:${SEMANTIC_LIGHT['--surface-2']};border:1px solid ${SEMANTIC_LIGHT['--border-default']};border-radius:12px;overflow:hidden}
  .hd{padding:16px 20px;border-bottom:1px solid ${SEMANTIC_LIGHT['--border-default']};background:${SEMANTIC_LIGHT['--surface-1']}}
  h1{margin:0 0 6px;font-size:18px;color:${SEMANTIC_LIGHT['--text-1']}}
  .meta{font-size:12px;color:${SEMANTIC_LIGHT['--text-3']}}
  .tbl-wrap{overflow-x:auto}
  table{width:100%;border-collapse:collapse;font-size:13px}
  th,td{padding:9px 12px;border-bottom:1px solid ${SEMANTIC_LIGHT['--border-default']};text-align:left;vertical-align:top}
  thead th{background:${SEMANTIC_LIGHT['--surface-3']};font-weight:600;color:${SEMANTIC_LIGHT['--text-1']};white-space:nowrap}
  tbody th{font-weight:500;color:${SEMANTIC_LIGHT['--text-2']};background:${SEMANTIC_LIGHT['--table-stripe']};position:sticky;left:0;min-width:128px;border-right:1px solid ${SEMANTIC_LIGHT['--border-default']}}
  tr.grp td{background:${BRAND_SCALE[50]};color:${SEMANTIC_LIGHT['--brand']};font-weight:600;font-size:12px;padding:6px 12px}
  tr.diff td{background:${SEMANTIC_LIGHT['--surface-2']}beb}
  .empty{color:${SEMANTIC_LIGHT['--text-4']}}
  @media print{body{background:${SEMANTIC_LIGHT['--surface-2']};padding:0}.wrap{border:0}}
</style>
</head>
<body>
<div class="wrap">
  <div class="hd">
    <h1>车型参数横向对比报告（${entries.length} 台车）</h1>
    <div class="meta">生成于 ${escapeHtml(stamp)} · 整车产品工作台 VPW · ${onlyDiff ? '仅显示差异项' : '全部有效项'}（共 ${visible.length} 项，差异 ${diffCount} 项）</div>
  </div>
  <div class="tbl-wrap">
    <table>
      <thead><tr><th>参数名称</th>${headerCells}</tr></thead>
      <tbody>${bodyRows}</tbody>
    </table>
  </div>
</div>
</body>
</html>`;
}

/** 生成适合直接粘贴到微信/钉钉聊天的纯文本差异摘要 */
export function generateCompareTextSummary(entries: CompareVehicleEntry[], rows: CompareRow[]): string {
    const names = entries.map((e, i) => `${i + 1}. ${e.productName}`).join('\n');
    const allDiffs = rows.filter((r) => !r.allEmpty && r.hasDiff);
    const diffRows = allDiffs.slice(0, COMPARE_SUMMARY_MAX_DIFFS);
    const lines = diffRows.map(
        (r) => `• ${r.name}：${r.values.map((v, i) => `[${i + 1}] ${v || '—'}`).join(' ｜ ')}`,
    );
    return `【车型参数对比摘要（${entries.length} 台车）】\n${names}\n\n核心差异（共 ${allDiffs.length} 项，展示前 ${diffRows.length} 项）：\n${lines.join('\n')}`;
}

/** 优先调起移动端原生系统分享（可直接发微信），不支持时自动降级为文件下载 */
export async function shareOrDownloadHtmlReport(html: string, title: string): Promise<'shared' | 'downloaded'> {
    const safeTitle = title.replace(/[\\/:*?"<>|]/g, '_').slice(0, 48) || '车型对比报告';
    const fileName = `${safeTitle}.html`;
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });

    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
        try {
            const file = new File([blob], fileName, { type: 'text/html' });
            const canShareFile = typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] });
            if (canShareFile) {
                await navigator.share({ title: safeTitle, files: [file] });
                return 'shared';
            }
        } catch (err) {
            if (err instanceof DOMException && err.name === 'AbortError') {
                return 'shared';
            }
            // 回退普通下载
        }
    }

    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    return 'downloaded';
}

const DEFAULT_CARD_KEYWORDS = [
    '车辆型号',
    '整车生产企业',
    '公告批次',
    '外廓尺寸',
    '货厢内部尺寸',
    '货厢容积',
    '轴距',
    '总质量',
    '整备质量',
    '额定载质量',
    '动力电池包厂商',
    '动力电池包电量',
    '续航',
    '峰值功率',
    '峰值扭矩',
    '快充',
    '最高车速',
];

/** 生成单车「一页纸参数名片」独立 HTML（支持按核心字段组或默认精选卖点，适合微信分享客户） */
export function generateSingleVehicleCardHtml(
    productName: string,
    detail: MobileAssetDetail,
    fieldGroup?: MobileFieldGroup | null,
): string {
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`;

    const nonEmpty = (detail.parameters || []).filter((p) => formatParamValue(p.value) !== '');
    let picked = nonEmpty;
    if (fieldGroup && fieldGroup.fields.length > 0) {
        const allow = new Set(fieldGroup.fields);
        picked = nonEmpty.filter((p) => allow.has((p.name || '').trim()));
    } else {
        const curated = nonEmpty.filter((p) =>
            DEFAULT_CARD_KEYWORDS.some((kw) => (p.name || '').includes(kw)),
        );
        picked = curated.length >= 6 ? curated : nonEmpty.slice(0, 20);
    }

    const rowsHtml = picked
        .map(
            (p) =>
                `<tr><th>${escapeHtml((p.name || '').trim())}</th><td>${escapeHtml(formatParamValue(p.value))}</td></tr>`,
        )
        .join('\n');

    const subtitle = fieldGroup
        ? `核心字段视图：${fieldGroup.name}（共 ${picked.length} 项）`
        : `核心卖点参数速览（共 ${picked.length} 项）`;

    return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(productName)} · 车型参数名片</title>
<style>
  body{margin:0;padding:16px;font:14px/1.5 -apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif;background:${SEMANTIC_LIGHT['--surface-1']};color:${SEMANTIC_LIGHT['--text-1']}}
  .card{max-width:560px;margin:0 auto;background:${SEMANTIC_LIGHT['--surface-2']};border:1px solid ${SEMANTIC_LIGHT['--border-default']};border-radius:16px;overflow:hidden;box-shadow:${SEMANTIC_LIGHT['--elevation-2']}}
  .hero{padding:20px;background:linear-gradient(135deg,${SEMANTIC_LIGHT['--brand']},${BRAND_SCALE[700]});color:${SEMANTIC_LIGHT['--surface-2']}}
  .badge{display:inline-block;padding:2px 9px;border-radius:999px;background:${BRAND_SCALE[500]};font-size:11px;margin-bottom:8px}
  h1{margin:0 0 6px;font-size:18px;line-height:1.35}
  .sub{font-size:12px;opacity:.88}
  table{width:100%;border-collapse:collapse}
  th,td{padding:11px 16px;border-bottom:1px solid ${SEMANTIC_LIGHT['--border-default']};font-size:13.5px;vertical-align:top}
  th{text-align:left;color:${SEMANTIC_LIGHT['--text-3']};font-weight:500;width:44%}
  td{text-align:right;color:${SEMANTIC_LIGHT['--text-1']};font-weight:600;word-break:break-word}
  tr:last-child th,tr:last-child td{border-bottom:0}
  .ft{padding:12px 16px;background:${SEMANTIC_LIGHT['--surface-1']};color:${SEMANTIC_LIGHT['--text-3']};font-size:11px;text-align:center}
</style>
</head>
<body>
<div class="card">
  <div class="hero">
    <div class="badge">整车产品工作台 VPW · 参数名片</div>
    <h1>${escapeHtml(productName)}</h1>
    <div class="sub">${escapeHtml(subtitle)}</div>
  </div>
  <table><tbody>${rowsHtml}</tbody></table>
  <div class="ft">生成于 ${escapeHtml(stamp)} · 数据来源：本地整车参数资产库</div>
</div>
</body>
</html>`;
}
