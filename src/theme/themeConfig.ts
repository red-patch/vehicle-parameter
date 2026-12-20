import type { ThemeConfig } from 'antd';
import {
  buildAntdThemeConfig,
  DENSITY_SCALES,
  DEFAULT_ACCENT_ID,
  FONT_SANS,
  type AccentId,
  type FontScale,
} from '../design-tokens';

/**
 * 精工曜蓝 Pro（v5）— Ant Design v6 主题配置
 * 单一真源：src/design-tokens/（本文件仅做薄封装与历史常量向后兼容导出）
 */

export { FONT_SANS };

/** 字号阶梯与 scales.js 三档同源（供 themeConfig.test.ts 等消费） */
export const FONT_LADDER: Record<number, { aux: number; title: number }> = {
  12: { aux: DENSITY_SCALES.small.fs.aux, title: DENSITY_SCALES.small.fs.title },
  13: { aux: DENSITY_SCALES.medium.fs.aux, title: DENSITY_SCALES.medium.fs.title },
  15: { aux: DENSITY_SCALES.large.fs.aux, title: DENSITY_SCALES.large.fs.title },
};

/** 标准档表格密度常量（默认 medium：cellPaddingBlock=7, cellPaddingInline=8） */
export const TABLE_DENSITY = {
  cellPaddingBlock: DENSITY_SCALES.medium.density.cellPy,
  cellPaddingInline: DENSITY_SCALES.medium.density.cellPx,
} as const;

export const getThemeConfig = (
  isDark: boolean,
  fontSizeOrScale: number | FontScale = 13,
  accentPreset: AccentId = DEFAULT_ACCENT_ID,
): ThemeConfig => buildAntdThemeConfig(isDark, fontSizeOrScale, accentPreset);

export default getThemeConfig;
