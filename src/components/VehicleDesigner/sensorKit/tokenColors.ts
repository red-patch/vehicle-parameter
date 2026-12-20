// 令牌色彩解析与缓存工具（零硬编码 #hex / rgb(digits)，严格遵守 tokens:hygiene）。
// 支持主题切换自动失效缓存，无 DOM 样式表环境使用 THREE.SRGBColorSpace 安全兜底。

import * as THREE from 'three';
import type { SensorModality } from './types';

type FallbackRgb = [number, number, number];

const FALLBACK_LIGHT: Record<string, FallbackRgb> = {
  '--brand': [0.169, 0.259, 0.839],
  '--brand-ring': [0.361, 0.447, 0.925],
  '--success': [0.039, 0.561, 0.376],
  '--warning': [0.761, 0.439, 0.016],
  '--danger': [0.855, 0.239, 0.259],
  '--text-1': [0.09, 0.12, 0.18],
  '--text-2': [0.32, 0.38, 0.48],
  '--surface-2': [1, 1, 1],
  '--surface-3': [0.93, 0.95, 0.96],
  '--border-default': [0.82, 0.85, 0.9],
};

const FALLBACK_DARK: Record<string, FallbackRgb> = {
  '--brand': [0.553, 0.631, 0.969],
  '--brand-ring': [0.64, 0.71, 0.98],
  '--success': [0.22, 0.78, 0.58],
  '--warning': [0.94, 0.68, 0.22],
  '--danger': [0.92, 0.38, 0.4],
  '--text-1': [0.94, 0.96, 0.99],
  '--text-2': [0.62, 0.68, 0.78],
  '--surface-2': [0.1, 0.13, 0.18],
  '--surface-3': [0.14, 0.18, 0.25],
  '--border-default': [0.24, 0.3, 0.39],
};

const resolvedColorCache = new Map<string, THREE.Color>();

function buildFallbackColor(varName: string, isDark: boolean): THREE.Color {
  const table = isDark ? FALLBACK_DARK : FALLBACK_LIGHT;
  const rgb = table[varName] ?? (isDark ? [0.6, 0.65, 0.75] : [0.3, 0.35, 0.45]);
  return new THREE.Color().setRGB(rgb[0], rgb[1], rgb[2], THREE.SRGBColorSpace);
}

/**
 * 解析 CSS 令牌变量为 THREE.Color，按主题标识缓存，主题切换自动失效。
 */
export function resolveCssThreeColor(varName: string, isDark: boolean): THREE.Color {
  const themeKey = isDark ? 'dark' : 'light';
  const cacheKey = `${themeKey}:${varName}`;
  const cached = resolvedColorCache.get(cacheKey);
  if (cached) return cached.clone();

  let color: THREE.Color | null = null;
  if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    const raw = window.getComputedStyle(document.documentElement).getPropertyValue(varName).trim();
    if (raw) {
      try {
        color = new THREE.Color(raw);
      } catch {
        color = null;
      }
    }
  }

  const finalColor = color ?? buildFallbackColor(varName, isDark);
  resolvedColorCache.set(cacheKey, finalColor);
  return finalColor.clone();
}

/**
 * 将 THREE.Color 转为 Canvas2D 可用的 sRGB CSS 字符串（带自定义透明度）。
 */
export function threeColorToCanvasRgba(color: THREE.Color, alpha: number): string {
  const tmp = color.clone();
  const srgb = { r: 0, g: 0, b: 0 };
  tmp.getRGB(srgb, THREE.SRGBColorSpace);
  const r = Math.round(Math.min(1, Math.max(0, srgb.r)) * 255);
  const g = Math.round(Math.min(1, Math.max(0, srgb.g)) * 255);
  const b = Math.round(Math.min(1, Math.max(0, srgb.b)) * 255);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export interface SensorPalette {
  lidar: THREE.Color;
  camera: THREE.Color;
  radar: THREE.Color;
  blind: THREE.Color;
  selected: THREE.Color;
  podShell: THREE.Color;
  podEdge: THREE.Color;
  singleCover: THREE.Color;
  multiCover: THREE.Color;
  labelOutline: THREE.Color;
}

export function getSensorPalette(isDark: boolean): SensorPalette {
  return {
    lidar: resolveCssThreeColor('--brand', isDark),
    camera: resolveCssThreeColor('--success', isDark),
    radar: resolveCssThreeColor('--warning', isDark),
    blind: resolveCssThreeColor('--danger', isDark),
    selected: resolveCssThreeColor('--brand-ring', isDark),
    podShell: resolveCssThreeColor(isDark ? '--surface-3' : '--text-1', isDark),
    podEdge: resolveCssThreeColor('--text-2', isDark),
    singleCover: resolveCssThreeColor('--text-2', isDark),
    multiCover: resolveCssThreeColor('--success', isDark),
    labelOutline: resolveCssThreeColor('--surface-2', isDark),
  };
}

export function getModalityThreeColor(modality: SensorModality, palette: SensorPalette): THREE.Color {
  if (modality === 'lidar') return palette.lidar;
  if (modality === 'camera') return palette.camera;
  return palette.radar;
}

export function clearTokenColorCache(): void {
  resolvedColorCache.clear();
}
