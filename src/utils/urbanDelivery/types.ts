export type EvidenceLevel = '案头估算' | '访谈校准' | '现场实测';

export type RobovanStatus =
  | '待评估'
  | '直接可切'
  | '需路权突破'
  | '需模式突破'
  | '需装卸接驳突破'
  | '需核实卸货责任';

export type TimeBlockType = 'drive' | 'wait' | 'load' | 'charge';

export type ReturnModeId = 'loaded' | 'cage' | 'empty' | 'loop' | 'unknown';

export type RouteModeId = 'direct' | 'multi_drop' | 'multi_pickup' | 'loop';

export interface NodeCatalogItem {
  id: string;
  name: string;
  aliases: string[];
  icon: string;
}

export interface RouteModeItem {
  id: string;
  name: string;
  aliases: string[];
}

export interface ReturnModeItem {
  id: ReturnModeId;
  name: string;
}

export interface TimeTypeItem {
  id: TimeBlockType;
  name: string;
}

export interface VehicleTemplateItem {
  id: string;
  name: string;
  body: string;
  lengthM: number | null;
  lengthType: string;
  displayWidth?: number;
  defaultParts: string[];
  aliases: string[];
}

export interface VehiclePartItem {
  id: string;
  name: string;
  keyword: string;
  anchor: 'rear' | 'roof' | 'center' | 'front' | 'chassis';
  aliases: string[];
}

export interface CatalogOpsItem {
  id: string;
  name: string;
  icon?: string;
  aliases: string[];
}

export interface UrbanDeliveryCatalog {
  version: string;
  nodes: NodeCatalogItem[];
  routeModes: RouteModeItem[];
  vehicles: VehicleTemplateItem[];
  parts: VehiclePartItem[];
  cargoTypes: CatalogOpsItem[];
  packages: CatalogOpsItem[];
  handlingTools: CatalogOpsItem[];
}

export interface NodeGlyphPrimitive {
  tag: 'rect' | 'circle' | 'polygon' | 'path';
  dx?: number;
  dy?: number;
  w?: number;
  h?: number;
  rx?: number;
  r?: number;
  d?: string;
  points?: string;
  fill?: string;
  stroke?: string;
  sw?: number;
}

export interface NodeGlyphAsset {
  label: string;
  primitives: NodeGlyphPrimitive[];
}

export interface ChassisSpecAsset {
  label: string;
  cabWidth: number;
  defaultWidth: number;
  cargoTop: number;
  anchors: {
    rear: string;
    front: string;
    roof: string;
    center: string;
    chassis: number;
  };
}

export interface LegacyProfileAsset {
  label: string;
  top?: number;
  ribs?: boolean;
  lift?: boolean;
  reefer?: boolean;
  divider?: boolean;
  van?: boolean;
  reinforced?: boolean;
  short?: boolean;
}

export interface RouteSegment {
  id: string;
  fromNodeId: string;
  fromCustomName: string;
  toNodeId: string;
  toCustomName: string;
  mode: string;
  count: number | null;
  countText: string;
  returnMode: string;
  dockFrom: string;
  dockTo: string;
  humanVehicleText: string;
  robovanStatus: RobovanStatus;
  robovanTitle: string;
  robovanDetail: string;
}

export interface VehicleConfigV5 {
  id: string;
  templateId: string;
  customName: string;
  bodyOverride: string;
  lengthM: number | null;
  lengthType: string;
  parts: string[];
  customParts: string[];
}

export interface FleetGroupV5 {
  id: string;
  segmentId: string;
  purpose: string;
  role: string;
  basis: string;
  pct: number | null;
  vehicles: VehicleConfigV5[];
  rawNote: string;
}

export interface OperationsConfig {
  cargoTypeIds: string[];
  customCargoTypes: string[];
  packageIds: string[];
  customPackages: string[];
  handlingToolIds: string[];
  customHandlingTools: string[];
}

export interface TimeBlock {
  id: string;
  type: TimeBlockType;
  start: string;
  end: string;
  overnight: boolean;
}

export interface ScenarioRouteProjection {
  id: string;
  from: string;
  to: string;
  vehicle: string;
  status: RobovanStatus;
  title: string;
  detail: string;
}

export interface ScenarioCaseRecord {
  id: string;
  caseId: string;
  region: string;
  scale: string;
  fleetConfig: string;
  insight: string;
  confidence: EvidenceLevel;
  date: string;
  ref: string;
}

export interface ExtraMetricDef {
  key: string;
  label: string;
  unit: string;
  g: number;
  definition?: string;
}

export interface ScenarioLegacyMeta {
  mix: string;
  fleet: string;
  blueprint: string;
  sourceFormat: number | string;
  sourceUpdatedAt?: string;
}

export interface UrbanDeliveryScenario {
  id: string;
  name: string;
  task: string;
  tier: string;
  level: EvidenceLevel;
  path: string;
  stopType: string;
  back: string;
  dock: string;
  window: string;
  drive: string;
  wait: string;
  days: number | null;
  trips: string;
  shift: string;
  charge: string;
  daily: number | null;
  trip: number | null;
  radius: number | null;
  stops: string;
  minutes: string;
  dwellMinutes: number | null;
  dwell: number | null;
  pack: string;
  spec: string;
  temp: string;
  vol: number | null;
  payload: number | null;
  tons: string;
  kind: string;
  tools: string;
  role: string;
  cliff: string;
  c1: string;
  c2: string;
  c3: string;
  c4: string;
  fleet: string;
  blueprint: string;
  size: string;
  mix: string;
  rule: string;
  owner: string;
  module: string;
  doors: string;
  thermal: string;
  battery: string;
  rhythm: string;
  tuning: string;
  requirements: string;
  note: string;
  source: string;
  date: string;
  scope: string;
  gap: string;
  routes: ScenarioRouteProjection[];
  cases: ScenarioCaseRecord[];
  segments: RouteSegment[];
  fleetGroupsV5: FleetGroupV5[];
  fleetSource: string;
  operations: OperationsConfig;
  schedule: {
    blocks: TimeBlock[];
  };
  legacy: ScenarioLegacyMeta | null;
  [customKey: string]: unknown;
}

export interface UrbanDeliveryDataset {
  format: 5;
  date: string;
  catalog: UrbanDeliveryCatalog;
  extra: ExtraMetricDef[];
  rows: UrbanDeliveryScenario[];
}

export interface UrbanDeliveryHistoryEntry {
  v: number;
  savedAt?: string;
  data: UrbanDeliveryDataset;
}

export interface UrbanDeliveryStoreState {
  format: 5;
  draft: UrbanDeliveryDataset;
  published: UrbanDeliveryDataset;
  history: UrbanDeliveryHistoryEntry[];
  version: number;
}

export interface UrbanDeliveryFilter {
  query?: string;
  quality?: string;
  status?: string;
  vehicleTemplateId?: string;
  partId?: string;
  hasGap?: boolean;
}

export interface ResolvedVehicleSpec {
  id: string;
  templateId: string;
  label: string;
  body: string;
  lengthM: number | null;
  lengthType: string;
  displayWidth: number | null;
  parts: string[];
  partIds: string[];
  partNames: string[];
  customParts: string[];
}

export interface ParsedFleetCar {
  label: string;
  lengthM: number | null;
  lengthType: string;
  body: string;
  parts: string[];
  id: string;
}

export interface ParsedFleetGroup {
  raw: string;
  condition: string;
  role: string;
  basis: string;
  pct: number | null;
  cars: ParsedFleetCar[];
  ambiguous: boolean;
}

export interface FleetValidationResult {
  ok: boolean;
  errors: string[];
  warnings: string[];
  totalsByBasis: Record<string, { sum: number; known: number; total: number }>;
}

export interface DatasetDiffEntry {
  kind: 'added' | 'removed' | 'changed';
  scope: string;
  label: string;
  before?: string;
  after?: string;
}

export interface LegacyScenarioRaw {
  id: string;
  num: string;
  code: string;
  name: string;
  essence: string;
  confidence: { level: string; basis: string };
  tier: { from: number; to: number; mode: string; label: string };
  topology: {
    kind: string;
    stopsLabel: string;
    returnKind: string;
    returnText: string;
    originDock: string;
    destDock: string;
    dropType: string;
  };
  timeline: {
    drive: Array<[number, number]>;
    dwell: Array<[number, number]>;
    windowLabel: string;
    chargeNote: string;
    days: number[];
    trips: string;
    pattern: string;
  };
  mileage: { daily: number; trip: number; radius: number };
  split: { stops: string; dwellAvg: string; drivePct: number; dwellPct: number };
  cargo: { icon: string; pack: string; unitSpec: string; tempKind: string; tempLabel: string };
  utilization: { vol: number; payload: number; tons: string; diag: string };
  relay: {
    stages: Array<{ phase: string; tool: string; mechLevel: number }>;
    cliffAfter: number | null;
    cliffNote: string;
    role: string;
    friction: string;
  };
  constraints: Array<{ text: string; chain: string }>;
  fleet: {
    blueprint: string;
    title: string;
    spec: string;
    mix: Array<{ label: string; pct: number }>;
    switchRule: string;
    ownership: { type: string; note: string };
  };
  box: { module: string; doors: string; thermal: string };
  powertrain: { battery: string; rhythm: string; tuning: string };
  robovan: {
    readiness: string;
    formFactor: string;
    breakthroughs: string[];
    hardConstraints: string[];
    verdict: string;
  };
  flow: {
    nodes: Array<{ name: string; sub: string; dock: string; isTarget: boolean }>;
    edges: string[];
    arcs: Array<{ fromIdx: number; toIdx: number; label: string }>;
    humanLanes: Array<Array<{ fromIdx: number; toIdx: number; label: string; ownershipTag: string; isFocus: boolean }>>;
    robovanLanes: Array<{ fromIdx: number; toIdx: number; title: string; breakthrough: string; detail: string }>;
    reverseShift: string;
  };
  cases: Array<{
    caseId: string;
    region: string;
    scale: string;
    fleetConfig: string;
    insight: string;
    confidence: string;
  }>;
}

export interface LegacyScenarioLibrary {
  version: string;
  updatedAt: string;
  scenarios: LegacyScenarioRaw[];
}
