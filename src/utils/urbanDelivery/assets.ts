import type {
  ChassisSpecAsset,
  LegacyProfileAsset,
  NodeGlyphAsset,
  VehiclePartItem,
} from './types';

export const ASSET_SCALE = {
  version: '5.1.0',
  pxPerMeter: 16.5,
  minWidth: 38,
  maxWidth: 162,
  viewBox: '0 0 232 74',
} as const;

export const OPS_ICONS: Record<string, string> = {
  pallet: 'M3 16h18M4 12h16M5 12v4M12 12v4M19 12v4M6 6h12v6H6z',
  tote: 'M4 8h16l-1.5 10h-13zM3 8h18M9 12h6',
  carton: 'M4 7l8-3 8 3v10l-8 3-8-3zM4 7l8 3 8-3M12 10v10',
  cage: 'M5 4h14v14H5zM9 4v14M15 4v14M5 11h14M7 20a1 1 0 1 0 .01 0M17 20a1 1 0 1 0 .01 0',
  bag: 'M7 9l2-4h6l2 4v10H7zM9 9h6',
  foam: 'M4 9h16v10H4zM3 6h18v3H3z',
  forklift: 'M4 16h8V9H7l-3 4zM12 16h2V5M14 13h6M7 18a2 2 0 1 0 .01 0M12 18a2 2 0 1 0 .01 0',
  conveyor: 'M3 14l14-6 4 2-14 6zM6 17a1.5 1.5 0 1 0 .01 0M12 14a1.5 1.5 0 1 0 .01 0M18 11a1.5 1.5 0 1 0 .01 0',
  taillift: 'M5 5v12h11M16 12v6M8 10h5',
  palletjack: 'M4 15h11l3-5M6 17a1.5 1.5 0 1 0 .01 0M16 17a1.5 1.5 0 1 0 .01 0',
  manual: 'M12 5a2 2 0 1 0 .01 0M8 10h8M12 10v5l-3 4M12 15l3 4',
  custom: 'M5 5h14v14H5z',
};

export const NODE_GLYPHS: Record<string, NodeGlyphAsset> = {
  hub: {
    label: '分拨中心',
    primitives: [
      { tag: 'rect', dx: -7, dy: -6, w: 14, h: 12, rx: 1.5, fill: 'var(--surface-2)', stroke: 'var(--brand)', sw: 1.6 },
      { tag: 'path', d: 'M{x-7} {y-2}h14M{x-2} {y+6}v-4h4v4', stroke: 'var(--brand)', sw: 1.1 },
    ],
  },
  wh: {
    label: '区域仓',
    primitives: [
      { tag: 'rect', dx: -7, dy: -6, w: 14, h: 12, rx: 1.5, fill: 'var(--surface-2)', stroke: 'var(--brand)', sw: 1.6 },
      { tag: 'path', d: 'M{x-7} {y-2}h14M{x-2} {y+6}v-4h4v4', stroke: 'var(--brand)', sw: 1.1 },
    ],
  },
  market: {
    label: '农批/分拣仓',
    primitives: [
      { tag: 'rect', dx: -7, dy: -6, w: 14, h: 12, rx: 1.5, fill: 'var(--surface-2)', stroke: 'var(--brand)', sw: 1.6 },
      { tag: 'path', d: 'M{x-7} {y-2}h14M{x-2} {y+6}v-4h4v4', stroke: 'var(--brand)', sw: 1.1 },
    ],
  },
  fwh: {
    label: '前置仓',
    primitives: [
      { tag: 'path', d: 'M{x-6} {y+5}v-6l6-4 6 4v6z', fill: 'var(--brand-weak)', stroke: 'var(--brand)', sw: 1.5 },
    ],
  },
  station: {
    label: '网点',
    primitives: [
      { tag: 'path', d: 'M{x-6} {y+5}v-6l6-4 6 4v6z', fill: 'var(--brand-weak)', stroke: 'var(--brand)', sw: 1.5 },
    ],
  },
  post: {
    label: '社区驿站',
    primitives: [
      { tag: 'path', d: 'M{x-6} {y+5}v-6l6-4 6 4v6z', fill: 'var(--brand-weak)', stroke: 'var(--brand)', sw: 1.5 },
    ],
  },
  bigstore: {
    label: '大卖场/商超',
    primitives: [
      { tag: 'circle', dx: 0, dy: 0, r: 5.5, fill: 'var(--surface-2)', stroke: 'var(--info)', sw: 1.6 },
    ],
  },
  cvs: {
    label: '便利店',
    primitives: [
      { tag: 'circle', dx: 0, dy: 0, r: 5.5, fill: 'var(--surface-2)', stroke: 'var(--info)', sw: 1.6 },
    ],
  },
  store: {
    label: '门店',
    primitives: [
      { tag: 'circle', dx: 0, dy: 0, r: 5.5, fill: 'var(--surface-2)', stroke: 'var(--info)', sw: 1.6 },
    ],
  },
  kitchen: {
    label: '餐饮后厨',
    primitives: [
      { tag: 'circle', dx: 0, dy: 0, r: 5.5, fill: 'var(--surface-2)', stroke: 'var(--info)', sw: 1.6 },
    ],
  },
  user: {
    label: '终端客户',
    primitives: [
      { tag: 'circle', dx: 0, dy: 0, r: 4.5, fill: 'var(--surface-3)', stroke: 'var(--text-3)', sw: 1.4 },
    ],
  },
  custom: {
    label: '自定义节点',
    primitives: [
      {
        tag: 'polygon',
        points: '{x},{y-5.5} {x+5.5},{y} {x},{y+5.5} {x-5.5},{y}',
        fill: 'var(--surface-2)',
        stroke: 'var(--border-strong)',
        sw: 1.4,
      },
    ],
  },
};

export const CHASSIS_SPECS: Record<string, ChassisSpecAsset> = {
  货车: {
    label: '厢式货车',
    cabWidth: 39,
    defaultWidth: 110,
    cargoTop: 15,
    anchors: { rear: 'x', front: 'end', roof: 'y', center: 'x+w/2', chassis: 55 },
  },
  厢式车: {
    label: '一体厢式车（VAN/面包）',
    cabWidth: 39,
    defaultWidth: 88,
    cargoTop: 20,
    anchors: { rear: 'x', front: 'end', roof: 'y', center: 'x+w/2', chassis: 55 },
  },
  栏板: {
    label: '栏板货车',
    cabWidth: 39,
    defaultWidth: 88,
    cargoTop: 36,
    anchors: { rear: 'x', front: 'end', roof: 'y', center: 'x+w/2', chassis: 55 },
  },
  平板: {
    label: '平板货车',
    cabWidth: 39,
    defaultWidth: 88,
    cargoTop: 51,
    anchors: { rear: 'x', front: 'end', roof: 'y', center: 'x+w/2', chassis: 55 },
  },
  无人车: {
    label: '专用无人配送车',
    cabWidth: 0,
    defaultWidth: 68,
    cargoTop: 18,
    anchors: { rear: 'x', front: 'end', roof: 'y', center: 'x+w/2', chassis: 55 },
  },
};

export const VEHICLE_PARTS_ASSET: VehiclePartItem[] = [
  { id: 'part_taillift', name: '尾板', keyword: '尾板', anchor: 'rear', aliases: ['尾板', '液压尾板'] },
  { id: 'part_reefer', name: '冷机/冷藏', keyword: '冷机', anchor: 'roof', aliases: ['冷机', '冷藏', '冷冻', '保温'] },
  { id: 'part_dual_temp', name: '双温隔板', keyword: '双温', anchor: 'center', aliases: ['双温', '隔板', '双温隔板', '多温区'] },
  { id: 'part_side_door', name: '侧门', keyword: '侧门', anchor: 'front', aliases: ['侧门', '侧双门'] },
  { id: 'part_high_cube', name: '高容厢体', keyword: '高容', anchor: 'roof', aliases: ['高容'] },
  { id: 'part_low_roof', name: '低顶', keyword: '低顶', anchor: 'roof', aliases: ['低顶'] },
  { id: 'part_high_roof', name: '高顶', keyword: '高顶', anchor: 'roof', aliases: ['高顶'] },
  { id: 'part_heavy', name: '重载加强', keyword: '重载', anchor: 'chassis', aliases: ['重载'] },
  { id: 'part_ev', name: '纯电', keyword: '纯电', anchor: 'chassis', aliases: ['纯电', '电动'] },
  { id: 'part_fuel', name: '燃油', keyword: '燃油', anchor: 'chassis', aliases: ['燃油', '柴油', '汽油'] },
  { id: 'part_hybrid', name: '混动', keyword: '混动', anchor: 'chassis', aliases: ['混动'] },
];

export const LEGACY_PROFILES: Record<string, LegacyProfileAsset> = {
  express_cube: { label: '高容厢货', top: 9, ribs: true },
  pallet_taillift: { label: '尾板厢货', top: 15, lift: true },
  cvs_reefer: { label: '双温冷藏厢货', top: 17, reefer: true, divider: true },
  ev_van_low: { label: '低顶厢式车', van: true },
  heavy_42: { label: '重载厢货', top: 18, reinforced: true },
  micro_reefer: { label: '紧凑冷藏车', top: 23, short: true, reefer: true },
};
