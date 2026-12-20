export interface RgbaColor {
  r: number;
  g: number;
  b: number;
  a: number;
}

export declare function hexToRgb(hex: string): RgbaColor;
export declare function parseColor(color: string): RgbaColor;
export declare function compositeOver(fg: RgbaColor, bg: RgbaColor): RgbaColor;
export declare function relativeLuminance(rgb: { r: number; g: number; b: number }): number;
export declare function contrastRatio(fgColor: string, bgColor: string, baseSurface?: string): number;
