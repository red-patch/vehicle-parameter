/**
 * WCAG 2.1 相对亮度、Alpha 合成与对比度纯函数（零外部依赖）
 */

/**
 * @param {string} hex
 * @returns {{ r: number, g: number, b: number, a: number }}
 */
export function hexToRgb(hex) {
  const clean = hex.trim().replace(/^#/, '');
  if (clean.length === 3) {
    return {
      r: parseInt(clean[0] + clean[0], 16),
      g: parseInt(clean[1] + clean[1], 16),
      b: parseInt(clean[2] + clean[2], 16),
      a: 1,
    };
  }
  if (clean.length === 6) {
    return {
      r: parseInt(clean.slice(0, 2), 16),
      g: parseInt(clean.slice(2, 4), 16),
      b: parseInt(clean.slice(4, 6), 16),
      a: 1,
    };
  }
  throw new Error(`Invalid hex color: ${hex}`);
}

/**
 * 解析 #Hex 或 rgb()/rgba() 颜色字符串
 * @param {string} color
 * @returns {{ r: number, g: number, b: number, a: number }}
 */
export function parseColor(color) {
  const trimmed = color.trim();
  if (trimmed.startsWith('#')) {
    return hexToRgb(trimmed);
  }
  const rgbaMatch = trimmed.match(
    /^rgba?\(\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)(?:\s*,\s*(\d*(?:\.\d+)?))?\s*\)$/i,
  );
  if (rgbaMatch) {
    return {
      r: Number(rgbaMatch[1]),
      g: Number(rgbaMatch[2]),
      b: Number(rgbaMatch[3]),
      a: rgbaMatch[4] === undefined ? 1 : Number(rgbaMatch[4]),
    };
  }
  throw new Error(`Unsupported color format: ${color}`);
}

/**
 * 将半透明前景合成到不透明背景上
 * @param {{ r: number, g: number, b: number, a: number }} fg
 * @param {{ r: number, g: number, b: number, a: number }} bg
 * @returns {{ r: number, g: number, b: number, a: number }}
 */
export function compositeOver(fg, bg) {
  const alpha = fg.a;
  return {
    r: fg.r * alpha + bg.r * (1 - alpha),
    g: fg.g * alpha + bg.g * (1 - alpha),
    b: fg.b * alpha + bg.b * (1 - alpha),
    a: 1,
  };
}

/**
 * 计算 WCAG 2.1 相对亮度
 * @param {{ r: number, g: number, b: number }} rgb
 * @returns {number}
 */
export function relativeLuminance({ r, g, b }) {
  const toLinear = (channel) => {
    const s = channel / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

/**
 * 计算前景色与背景色的 WCAG 2.1 对比度（支持半透明前/背景叠加到基底层）
 * @param {string} fgColor
 * @param {string} bgColor
 * @param {string} [baseSurface='#FFFFFF']
 * @returns {number}
 */
export function contrastRatio(fgColor, bgColor, baseSurface = '#FFFFFF') {
  const base = parseColor(baseSurface);
  const bgRaw = parseColor(bgColor);
  const bg = bgRaw.a < 1 ? compositeOver(bgRaw, base) : bgRaw;
  const fgRaw = parseColor(fgColor);
  const fg = fgRaw.a < 1 ? compositeOver(fgRaw, bg) : fgRaw;
  const l1 = relativeLuminance(fg);
  const l2 = relativeLuminance(bg);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}
