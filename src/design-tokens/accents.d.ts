export interface AccentModePalette {
  readonly brand: string;
  readonly brandStrong: string;
  readonly brandFill: string;
  readonly brandFillHover: string;
  readonly brandOnFill: string;
  readonly brandWeak: string;
  readonly brandBorder: string;
  readonly brandRing: string;
  readonly brandGlow: string;
  readonly selectedBg: string;
  readonly selectedHoverBg: string;
  readonly rgb: string;
}

export interface AccentPreset {
  readonly id: AccentId;
  readonly label: string;
  readonly light: AccentModePalette;
  readonly dark: AccentModePalette;
}

export type AccentId = 'obsidian-blue';

export declare const DEFAULT_ACCENT_ID: AccentId;
export declare const ACCENT_PRESETS: Readonly<Record<AccentId, AccentPreset>>;
export declare function getAccentPreset(accentId?: AccentId | string): AccentPreset;
