/**
 * AccentPreset 强类型强调色槽位（一期精磨 obsidian-blue，预留多主题扩展）
 *
 * 每个注册预设都必须完整提供明暗两套字段，并由 tokens.test.ts 执行全表面 WCAG 2.1 断言。
 */

export const DEFAULT_ACCENT_ID = 'obsidian-blue';

export const ACCENT_PRESETS = Object.freeze({
  'obsidian-blue': Object.freeze({
    id: 'obsidian-blue',
    label: '精工曜蓝 Pro',
    light: Object.freeze({
      brand: '#2B42D6',
      brandStrong: '#2235B5',
      brandFill: '#2B42D6',
      brandFillHover: '#2235B5',
      brandOnFill: '#FFFFFF',
      brandWeak: 'rgba(43, 66, 214, 0.08)',
      brandBorder: '#C7D1FB',
      brandRing: '#5C72EC',
      brandGlow: 'rgba(75, 99, 232, 0.10)',
      selectedBg: 'rgba(43, 66, 214, 0.08)',
      selectedHoverBg: 'rgba(43, 66, 214, 0.13)',
      rgb: '43 66 214',
    }),
    dark: Object.freeze({
      brand: '#94A8FA',
      brandStrong: '#B0C0FC',
      brandFill: '#4B63E8',
      brandFillHover: '#5367EA',
      brandOnFill: '#FFFFFF',
      brandWeak: 'rgba(148, 168, 250, 0.14)',
      brandBorder: 'rgba(148, 168, 250, 0.30)',
      brandRing: '#A2B3FA',
      brandGlow: 'rgba(148, 168, 250, 0.12)',
      selectedBg: 'rgba(148, 168, 250, 0.14)',
      selectedHoverBg: 'rgba(148, 168, 250, 0.20)',
      rgb: '148 168 250',
    }),
  }),
});

/**
 * 解析 Accent 预设；未知值安全回退至 obsidian-blue。
 * @param {string} [accentId]
 */
export function getAccentPreset(accentId = DEFAULT_ACCENT_ID) {
  if (accentId && Object.prototype.hasOwnProperty.call(ACCENT_PRESETS, accentId)) {
    return ACCENT_PRESETS[accentId];
  }
  return ACCENT_PRESETS[DEFAULT_ACCENT_ID];
}
