export type FontScale = 'small' | 'medium' | 'large';
export type DensityScale = FontScale;

export interface FontLadderSpec {
  readonly micro: number;
  readonly caption: number;
  readonly aux: number;
  readonly body: number;
  readonly title: number;
  readonly section: number;
  readonly page: number;
  readonly stat: number;
  readonly hero: number;
}

export interface DensitySpec {
  readonly headH: number;
  readonly headPy: number;
  readonly rowH: number;
  readonly controlH: number;
  readonly controlSmH: number;
  readonly cellPy: number;
  readonly cellPx: number;
  readonly cardPad: number;
}

export interface ScalePreset {
  readonly scale: FontScale;
  readonly label: string;
  readonly fontSize: number;
  readonly fs: FontLadderSpec;
  readonly density: DensitySpec;
}

export declare const FONT_SCALE_PX: Readonly<Record<FontScale, number>>;
export declare const DENSITY_SCALES: Readonly<Record<FontScale, ScalePreset>>;
export declare function resolveFontScale(fontSizeOrScale?: number | FontScale): ScalePreset;
export declare function getScaleRowHeight(fontSizeOrScale?: number | FontScale): number;
