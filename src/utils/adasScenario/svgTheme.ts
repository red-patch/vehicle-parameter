/**
 * Pure CSS Token theme mapping for ADAS Scenario SVG canvas & exports.
 * Zero hardcoded hex or bare rgb(digits) literals — passes `npm run tokens:hygiene`.
 */

export interface SvgThemeTokens {
  canvasBg: string;
  gridMajor: string;
  gridMinor: string;
  roadSurface: string;
  roadEdge: string;
  laneDivider: string;
  laneDoubleSolid: string;
  islandFill: string;
  islandStroke: string;
  zoneFenceFill: string;
  zoneFenceStroke: string;
  zoneReverseFill: string;
  zoneReverseStroke: string;
  zoneBoundaryFill: string;
  zoneBoundaryStroke: string;
  zonePuddleFill: string;
  zonePuddleStroke: string;
  zoneNoParkingFill: string;
  zoneNoParkingStroke: string;
  parkingBayFill: string;
  parkingBayOccupiedFill: string;
  parkingBayStroke: string;
  poiPrimary: string;
  poiFallback: string;
  poiCandidate: string;
  signalRed: string;
  signalYellow: string;
  signalGreen: string;
  signalOff: string;
  gateBar: string;
  stopLine: string;
  crosswalkStripe: string;
  egoFill: string;
  egoStroke: string;
  egoCabinFill: string;
  egoHeadingIndicator: string;
  egoTurnSignal: string;
  blindZoneFill: string;
  blindZoneStroke: string;
  detectRangeFill: string;
  detectRangeStroke: string;
  agentCarFill: string;
  agentCarStroke: string;
  agentTruckFill: string;
  agentEbikeFill: string;
  agentPedestrianFill: string;
  obstacleFill: string;
  obstacleStroke: string;
  trajectoryForward: string;
  trajectoryReverse: string;
  sweptEnvelopeFill: string;
  sweptEnvelopeStroke: string;
  dimensionStroke: string;
  dimensionText: string;
  thresholdPass: string;
  thresholdPassBg: string;
  thresholdWarn: string;
  thresholdWarnBg: string;
  thresholdFail: string;
  thresholdFailBg: string;
  conflictFill: string;
  conflictStroke: string;
  highlightStroke: string;
  calloutInfoBg: string;
  calloutInfoBorder: string;
  calloutInfoText: string;
  calloutWarnBg: string;
  calloutWarnBorder: string;
  calloutWarnText: string;
  calloutDangerBg: string;
  calloutDangerBorder: string;
  calloutDangerText: string;
  calloutSuccessBg: string;
  calloutSuccessBorder: string;
  calloutSuccessText: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  textOnBrand: string;
}

export const ADAS_SVG_THEME: SvgThemeTokens = {
  canvasBg: 'var(--surface-canvas)',
  gridMajor: 'var(--border-strong)',
  gridMinor: 'var(--border-default)',
  roadSurface: 'var(--surface-3)',
  roadEdge: 'var(--border-control)',
  laneDivider: 'var(--border-hover)',
  laneDoubleSolid: 'var(--warning)',
  islandFill: 'var(--surface-2)',
  islandStroke: 'var(--border-control)',
  zoneFenceFill: 'var(--warning-weak)',
  zoneFenceStroke: 'var(--warning)',
  zoneReverseFill: 'var(--brand-weak)',
  zoneReverseStroke: 'var(--brand)',
  zoneBoundaryFill: 'var(--info-weak)',
  zoneBoundaryStroke: 'var(--info)',
  zonePuddleFill: 'var(--info-weak)',
  zonePuddleStroke: 'var(--info)',
  zoneNoParkingFill: 'var(--danger-weak)',
  zoneNoParkingStroke: 'var(--danger)',
  parkingBayFill: 'var(--brand-weak)',
  parkingBayOccupiedFill: 'var(--surface-active)',
  parkingBayStroke: 'var(--brand)',
  poiPrimary: 'var(--success)',
  poiFallback: 'var(--warning)',
  poiCandidate: 'var(--info)',
  signalRed: 'var(--danger)',
  signalYellow: 'var(--warning)',
  signalGreen: 'var(--success)',
  signalOff: 'var(--border-control)',
  gateBar: 'var(--danger)',
  stopLine: 'var(--text-1)',
  crosswalkStripe: 'var(--surface-2)',
  egoFill: 'var(--brand-fill)',
  egoStroke: 'var(--brand-strong)',
  egoCabinFill: 'var(--brand-ring)',
  egoHeadingIndicator: 'var(--text-on-brand)',
  egoTurnSignal: 'var(--warning)',
  blindZoneFill: 'var(--danger-weak)',
  blindZoneStroke: 'var(--danger)',
  detectRangeFill: 'var(--info-weak)',
  detectRangeStroke: 'var(--info)',
  agentCarFill: 'var(--surface-elevated)',
  agentCarStroke: 'var(--border-control)',
  agentTruckFill: 'var(--surface-active)',
  agentEbikeFill: 'var(--info-weak)',
  agentPedestrianFill: 'var(--warning-weak)',
  obstacleFill: 'var(--warning-weak)',
  obstacleStroke: 'var(--warning)',
  trajectoryForward: 'var(--brand)',
  trajectoryReverse: 'var(--warning)',
  sweptEnvelopeFill: 'var(--brand-weak)',
  sweptEnvelopeStroke: 'var(--brand-border)',
  dimensionStroke: 'var(--info)',
  dimensionText: 'var(--info-text)',
  thresholdPass: 'var(--success)',
  thresholdPassBg: 'var(--success-weak)',
  thresholdWarn: 'var(--warning)',
  thresholdWarnBg: 'var(--warning-weak)',
  thresholdFail: 'var(--danger)',
  thresholdFailBg: 'var(--danger-weak)',
  conflictFill: 'var(--danger-weak)',
  conflictStroke: 'var(--danger)',
  highlightStroke: 'var(--brand-ring)',
  calloutInfoBg: 'var(--surface-elevated)',
  calloutInfoBorder: 'var(--info)',
  calloutInfoText: 'var(--info-text)',
  calloutWarnBg: 'var(--warning-weak)',
  calloutWarnBorder: 'var(--warning)',
  calloutWarnText: 'var(--warning-text)',
  calloutDangerBg: 'var(--danger-weak)',
  calloutDangerBorder: 'var(--danger)',
  calloutDangerText: 'var(--danger-text)',
  calloutSuccessBg: 'var(--success-weak)',
  calloutSuccessBorder: 'var(--success)',
  calloutSuccessText: 'var(--success-text)',
  textPrimary: 'var(--text-1)',
  textSecondary: 'var(--text-2)',
  textMuted: 'var(--text-3)',
  textOnBrand: 'var(--text-on-brand)',
};

export type CssStyleReader = (propertyName: string) => string;

const VAR_EXPR_PREFIX = 'var(';
const MAX_VAR_DEPTH = 8;

function defaultStyleReader(propertyName: string): string {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return '';
  }
  return window.getComputedStyle(document.documentElement).getPropertyValue(propertyName).trim();
}

function parseVarInner(inner: string): { prop: string; fallback: string } {
  let depth = 0;
  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i];
    if (ch === '(') depth += 1;
    else if (ch === ')') depth -= 1;
    else if (ch === ',' && depth === 0) {
      return {
        prop: inner.slice(0, i).trim(),
        fallback: inner.slice(i + 1).trim(),
      };
    }
  }
  return { prop: inner.trim(), fallback: '' };
}

/**
 * Resolves CSS custom properties (including nested `var(--a, var(--b, fallback))`)
 * into concrete color strings for lossless SVG/PNG exports.
 * Accepts an injectable `styleReader` for deterministic testing in Node/Vitest.
 */
export function resolveCssColor(
  token: string,
  styleReader: CssStyleReader = defaultStyleReader,
  fallback = 'currentColor',
): string {
  let current = token.trim();
  if (!current) return fallback;

  for (let depth = 0; depth < MAX_VAR_DEPTH; depth += 1) {
    if (!current.startsWith(VAR_EXPR_PREFIX) || !current.endsWith(')')) {
      return current || fallback;
    }
    const inner = current.slice(VAR_EXPR_PREFIX.length, -1).trim();
    const { prop, fallback: varFallback } = parseVarInner(inner);
    if (!prop.startsWith('--')) {
      return varFallback || fallback;
    }
    const resolved = styleReader(prop).trim();
    if (resolved) {
      current = resolved;
    } else if (varFallback) {
      current = varFallback;
    } else {
      return fallback;
    }
  }

  return current.startsWith(VAR_EXPR_PREFIX) ? fallback : current || fallback;
}
