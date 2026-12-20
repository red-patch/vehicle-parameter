import {
  TURNING_PRESETS,
  computeLTurnMinWidth,
  type EnvelopeMode,
} from '../../utils/turningGeometry';
import { countEstimatedFields } from '../../utils/assetGeometryBridge';
import { SCENARIO_META, type EvaluatedTurningSlot, type TurningScenario } from './types';

const fmtM = (v: number | null | undefined, digits = 3): string =>
  v === null || v === undefined || !Number.isFinite(v) ? 'N/A' : `${v.toFixed(digits)} m`;

const getDateTag = (): string => {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}${m}${day}`;
};

const sanitizeFileName = (name: string): string =>
  name.replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 40) || 'vehicle';

/** 生成结构化 Markdown 评审简报（保留 [估] 标注与估算来源声明） */
export function buildTurningMarkdownReport(params: {
  evaluatedSlots: EvaluatedTurningSlot[];
  envelopeMode: EnvelopeMode;
  scenario: TurningScenario;
  roadWidthM: number;
  filletRadiusM: number;
}): string {
  const { evaluatedSlots, envelopeMode, scenario, roadWidthM, filletRadiusM } = params;
  const primary = evaluatedSlots[0];
  const pIn = primary.slot.input;
  const pRes = primary.result;
  const pEnv = envelopeMode === 'safety' ? pRes.safetyEnvelope : pRes.regulationEnvelope;
  const envLabel = envelopeMode === 'safety' ? '实车安全包络' : '法规车身外廓';
  const presetSpec = TURNING_PRESETS[pIn.presetId] ?? TURNING_PRESETS.generic;

  const estTag = (key: keyof typeof pIn): string =>
    primary.slot.fieldSources[key] === 'estimated'
      ? ' [估]'
      : primary.slot.fieldSources[key] === 'derived'
        ? ' [推]'
        : '';

  const lines: string[] = [
    `# 转弯半径评审简报：${pIn.name}`,
    '',
    `- **生成日期**：${new Date().toLocaleString('zh-CN')}`,
    `- **当前包络口径**：${envLabel}（单侧突出物 ${(pIn.sideProtrusionM * 1000).toFixed(0)} mm，单侧安全余量 ${(pIn.safetyMarginM * 1000).toFixed(0)} mm）`,
    `- **当前校核场景**：${SCENARIO_META[scenario].label}${scenario === 'u_turn_180' || scenario === 'l_turn_90' ? `（路宽 ${roadWidthM.toFixed(1)} m${scenario === 'l_turn_90' ? `，内倒圆 ${filletRadiusM.toFixed(1)} m` : ''}）` : ''}`,
    '',
    '## 1. 主车输入参数摘要',
    '',
    '| 参数项 | 数值 | 来源说明 |',
    '| :--- | :--- | :--- |',
    `| 车型族群 | ${presetSpec.label} | 预设映射 |`,
    `| 轴距 L | ${pIn.wheelbaseM.toFixed(3)} m${estTag('wheelbaseM')} | ${primary.slot.fieldSources.wheelbaseM ?? 'manual'} |`,
    `| 前 / 后轮距 | ${pIn.frontTrackM.toFixed(3)} m${estTag('frontTrackM')} / ${pIn.rearTrackM.toFixed(3)} m${estTag('rearTrackM')} | ${primary.slot.fieldSources.frontTrackM ?? 'manual'} |`,
    `| 前悬 / 后悬（总长） | ${pIn.frontOverhangM.toFixed(3)} m${estTag('frontOverhangM')} / ${pIn.rearOverhangM.toFixed(3)} m${estTag('rearOverhangM')}（${pRes.overallLengthM.toFixed(2)} m） | ${primary.slot.fieldSources.frontOverhangM ?? 'manual'} |`,
    `| 车身主体宽 W | ${pIn.bodyWidthM.toFixed(3)} m${estTag('bodyWidthM')} | ${primary.slot.fieldSources.bodyWidthM ?? 'manual'} |`,
    `| 轮胎宽度 | ${(pIn.tireWidthM * 1000).toFixed(0)} mm${estTag('tireWidthM')} | ${primary.slot.fieldSources.tireWidthM ?? 'manual'} |`,
    `| 转向架构与等效转角 | ${pIn.steeringArch} · 前 ${pRes.effectiveFrontDeg.toFixed(2)}°${estTag('frontSteerDeg')} / 后 ${pRes.effectiveRearDeg.toFixed(2)}° | ${pIn.inputMode === 'engineering' ? '工程四轮实测' : 'PM 估算'} |`,
    '',
    '## 2. 主车三层口径指标',
    '',
    '| 指标分层 | 指标名称 | 数值 |',
    '| :--- | :--- | :--- |',
    `| 第一层（轮心/路缘） | 外前轮心 R_fo / 内前轮心 R_fi | ${fmtM(pRes.wheelOuterRadiusM)} / ${fmtM(pRes.wheelInnerRadiusM)} |`,
    `| 第一层（轮心/路缘） | 几何中心 R_c / 路缘半径 R_curb | ${fmtM(pRes.centerRadiusM)} / ${fmtM(pRes.curbRadiusM)} |`,
    `| 第二层（${envLabel}） | 最大外扫掠半径 R_out | **${fmtM(pEnv?.outerRadiusM)}** |`,
    `| 第二层（${envLabel}） | 最小内扫掠半径 R_in / 稳态通道宽 | ${fmtM(pEnv?.innerRadiusM)} / **${fmtM(pEnv?.corridorWidthM)}** |`,
    `| 第三层（法规/风险） | 最大转角实车外摆 Δ_tail / 内轮差 Δ_wheel | ${fmtM(pEnv?.tailSwingM)} / ${fmtM(pRes.innerWheelDiffM)} |`,
    `| 第三层（法规/风险） | GB 1589 通道圆二步校核 | **${pRes.gb1589.applicable ? (pRes.gb1589.overallPass ? 'PASS' : 'FAIL') : 'N/A'}**（12.5m 内圆 ${fmtM(pRes.gb1589.innerRadiusAt12_5M, 2)}，外摆 ${fmtM(pRes.gb1589.tailSwingAt12_5M, 3)} ≤ ${pRes.gb1589.tailSwingLimitM} m） |`,
    '',
  ];

  if (evaluatedSlots.length > 1) {
    lines.push('## 3. 1+N 车型横向对比与场景矩阵', '');
    const headers = ['指标', ...evaluatedSlots.map(({ slot }) => {
      const est = countEstimatedFields(slot.fieldSources);
      return `${slot.role === 'primary' ? '【主】' : ''}${slot.input.name}${est > 0 ? ` [估${est}]` : ''}`;
    })];
    lines.push(`| ${headers.join(' | ')} |`);
    lines.push(`| ${headers.map(() => ':---').join(' | ')} |`);

    const addRow = (label: string, getter: (item: EvaluatedTurningSlot) => string) => {
      lines.push(`| ${label} | ${evaluatedSlots.map(getter).join(' | ')} |`);
    };

    addRow('外前轮心 R_fo', (s) => fmtM(s.result.wheelOuterRadiusM, 2));
    addRow(`${envLabel} R_out`, (s) =>
      fmtM((envelopeMode === 'safety' ? s.result.safetyEnvelope : s.result.regulationEnvelope)?.outerRadiusM, 2),
    );
    addRow('稳态通道宽 W', (s) =>
      fmtM((envelopeMode === 'safety' ? s.result.safetyEnvelope : s.result.regulationEnvelope)?.corridorWidthM, 2),
    );
    addRow('180° 掉头最小路宽', (s) =>
      fmtM((envelopeMode === 'safety' ? s.result.safetyEnvelope : s.result.regulationEnvelope)?.uTurnMinWidthM, 2),
    );
    addRow(`90° 直角弯最小路宽 (r_f=${filletRadiusM.toFixed(1)}m)`, (s) => {
      const env = envelopeMode === 'safety' ? s.result.safetyEnvelope : s.result.regulationEnvelope;
      if (!env) return 'N/A';
      const w =
        envelopeMode === 'safety'
          ? s.slot.input.bodyWidthM + 2 * (s.slot.input.sideProtrusionM + s.slot.input.safetyMarginM)
          : s.slot.input.bodyWidthM;
      return fmtM(computeLTurnMinWidth(env.outerRadiusM, env.innerRadiusM, w, filletRadiusM), 2);
    });
    addRow('GB 1589 综合判定', (s) => (s.result.gb1589.applicable ? (s.result.gb1589.overallPass ? 'PASS' : 'FAIL') : 'N/A'));
    lines.push('');
  }

  const anyEstimated = evaluatedSlots.some((s) => countEstimatedFields(s.slot.fieldSources) > 0);
  if (anyEstimated) {
    lines.push(
      '> **估算来源声明**：标注 `[估]` 的字段系资产库原表缺失时按 VPW 车型族群默认规则估算，标注 `[推]` 的字段由整车长/轴距或标称转弯半径反算得出；工程冻结前请以底盘实测数据复核。',
      '',
    );
  }

  return lines.join('\n');
}

/** 触发下载 Markdown 评审简报 */
export function downloadTurningMarkdown(markdown: string, primaryName: string): string {
  const filename = `turning-report-${sanitizeFileName(primaryName)}-${getDateTag()}.md`;
  const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
  return filename;
}

/**
 * 将当前几何画板 SVG 导出为 2x 高清不透明白底（#FFFFFF）PNG，
 * 自动叠加标题、当前场景/包络元信息与多车图例，确保亮暗双主题文档宿主均可清晰阅读。
 */
export async function exportTurningCanvasPng(params: {
  svgElement: SVGSVGElement;
  primaryName: string;
  scenario: TurningScenario;
  envelopeMode: EnvelopeMode;
  roadWidthM: number;
  legendItems: Array<{ label: string; color: string }>;
}): Promise<string> {
  const { svgElement, primaryName, scenario, envelopeMode, roadWidthM, legendItems } = params;
  const scale = 2;
  const svgW = 960;
  const svgH = 580;
  const headerH = 44;
  const footerH = 40;
  const totalW = svgW;
  const totalH = svgH + headerH + footerH;

  const cloned = svgElement.cloneNode(true) as SVGSVGElement;
  cloned.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  cloned.setAttribute('width', String(svgW));
  cloned.setAttribute('height', String(svgH));
  const rootStyle = getComputedStyle(document.documentElement);
  const rawSerialized = new XMLSerializer().serializeToString(cloned);
  // 解析 SVG 中的 CSS Token 变量为实际色值，保证离线 PNG 导出清晰渲染
  const serialized = rawSerialized.replace(/var\((--[a-zA-Z0-9_-]+)\)/g, (match, tokenName: string) => {
    const resolved = rootStyle.getPropertyValue(tokenName).trim();
    return resolved || match;
  });
  const svgBlob = new Blob([serialized], { type: 'image/svg+xml;charset=utf-8' });
  const svgUrl = URL.createObjectURL(svgBlob);

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = reject;
      image.src = svgUrl;
    });

    const canvas = document.createElement('canvas');
    canvas.width = totalW * scale;
    canvas.height = totalH * scale;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('无法创建 2D Canvas 上下文');

    ctx.scale(scale, scale);

    // 显式填充不透明浅色背景（严禁透明底）
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, totalW, totalH);

    // 顶部元信息栏
    ctx.fillStyle = '#F8FAFC';
    ctx.fillRect(0, 0, totalW, headerH);
    ctx.strokeStyle = '#E2E8F0';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, headerH);
    ctx.lineTo(totalW, headerH);
    ctx.stroke();

    ctx.fillStyle = '#0F172A';
    ctx.font = 'bold 14px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
    ctx.fillText(`VPW 转弯半径研究 · ${primaryName}`, 16, 27);

    const metaText = `${SCENARIO_META[scenario].label} | ${
      envelopeMode === 'safety' ? '实车安全包络' : '法规车身外廓'
    }${scenario === 'u_turn_180' || scenario === 'l_turn_90' ? ` | 路宽 ${roadWidthM.toFixed(1)}m` : ''}`;
    ctx.fillStyle = '#475569';
    ctx.font = '12px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText(metaText, totalW - 16, 27);
    ctx.textAlign = 'left';

    // 主 SVG 图像
    ctx.drawImage(img, 0, headerH, svgW, svgH);

    // 底部图例栏
    const footerY = headerH + svgH;
    ctx.fillStyle = '#F8FAFC';
    ctx.fillRect(0, footerY, totalW, footerH);
    ctx.strokeStyle = '#E2E8F0';
    ctx.beginPath();
    ctx.moveTo(0, footerY);
    ctx.lineTo(totalW, footerY);
    ctx.stroke();

    let cursorX = 16;
    ctx.font = '11px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
    for (const item of legendItems) {
      ctx.fillStyle = item.color;
      ctx.beginPath();
      ctx.arc(cursorX + 4, footerY + 20, 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#334155';
      ctx.fillText(item.label, cursorX + 13, footerY + 24);
      cursorX += Math.min(180, ctx.measureText(item.label).width + 28);
    }

    const filename = `turning-canvas-${sanitizeFileName(primaryName)}-${getDateTag()}.png`;
    const pngUrl = canvas.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = pngUrl;
    a.download = filename;
    a.click();
    return filename;
  } finally {
    URL.revokeObjectURL(svgUrl);
  }
}
