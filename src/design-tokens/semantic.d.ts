import type { AccentId } from './accents.js';

export type SemanticTokenMap = Readonly<Record<string, string>>;

export interface SemanticModes {
  readonly light: SemanticTokenMap;
  readonly dark: SemanticTokenMap;
}

export declare function createSemanticModes(accentId?: AccentId | string): SemanticModes;
export declare const SEMANTIC_LIGHT: SemanticTokenMap;
export declare const SEMANTIC_DARK: SemanticTokenMap;
