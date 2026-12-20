/**
 * 桌面三档「字号 + 密度联动」契约（small / medium / large）
 *
 * 作用域：仅作用于桌面端（移动端触控热区独立锁定 >= 44px）。
 * 数学不变量：controlSmH + 2 * cellPy + 1 <= rowH
 *   - small:  22 + 2*6 + 1 = 35 <= 36
 *   - medium: 24 + 2*7 + 1 = 39 <= 40
 *   - large:  28 + 2*7 + 1 = 43 <= 44
 */

export const FONT_SCALE_PX = Object.freeze({
  small: 12,
  medium: 13,
  large: 15,
});

export const DENSITY_SCALES = Object.freeze({
  small: Object.freeze({
    scale: 'small',
    label: '紧凑',
    fontSize: 12,
    fs: Object.freeze({
      micro: 10,
      caption: 11,
      aux: 11,
      body: 12,
      title: 13,
      section: 15,
      page: 18,
      stat: 24,
      hero: 30,
    }),
    density: Object.freeze({
      headH: 32,
      headPy: 5,
      rowH: 36,
      controlH: 28,
      controlSmH: 22,
      cellPy: 6,
      cellPx: 8,
      cardPad: 12,
    }),
  }),
  medium: Object.freeze({
    scale: 'medium',
    label: '标准',
    fontSize: 13,
    fs: Object.freeze({
      micro: 10,
      caption: 11,
      aux: 12,
      body: 13,
      title: 14,
      section: 16,
      page: 20,
      stat: 26,
      hero: 32,
    }),
    density: Object.freeze({
      headH: 36,
      headPy: 7,
      rowH: 40,
      controlH: 32,
      controlSmH: 24,
      cellPy: 7,
      cellPx: 8,
      cardPad: 16,
    }),
  }),
  large: Object.freeze({
    scale: 'large',
    label: '舒展',
    fontSize: 15,
    fs: Object.freeze({
      micro: 11,
      caption: 12,
      aux: 14,
      body: 15,
      title: 16,
      section: 18,
      page: 23,
      stat: 30,
      hero: 36,
    }),
    density: Object.freeze({
      headH: 40,
      headPy: 8,
      rowH: 44,
      controlH: 36,
      controlSmH: 28,
      cellPy: 7,
      cellPx: 10,
      cardPad: 20,
    }),
  }),
});

/**
 * 将字号像素（12/13/15）或档位名（small/medium/large）解析为标准档位配置。
 * 非法或越界输入统一兜底至 'medium'。
 * @param {number | 'small' | 'medium' | 'large'} [fontSizeOrScale=13]
 */
export function resolveFontScale(fontSizeOrScale = 13) {
  if (typeof fontSizeOrScale === 'string') {
    if (Object.prototype.hasOwnProperty.call(DENSITY_SCALES, fontSizeOrScale)) {
      return DENSITY_SCALES[fontSizeOrScale];
    }
    return DENSITY_SCALES.medium;
  }
  if (fontSizeOrScale === 12) return DENSITY_SCALES.small;
  if (fontSizeOrScale === 13) return DENSITY_SCALES.medium;
  if (fontSizeOrScale === 15) return DENSITY_SCALES.large;
  return DENSITY_SCALES.medium;
}

/**
 * 供虚拟滚动表格直读当前档位标准行高（禁止叠加 size="small"）。
 * @param {number | 'small' | 'medium' | 'large'} [fontSizeOrScale='medium']
 * @returns {number}
 */
export function getScaleRowHeight(fontSizeOrScale = 'medium') {
  return resolveFontScale(fontSizeOrScale).density.rowH;
}
