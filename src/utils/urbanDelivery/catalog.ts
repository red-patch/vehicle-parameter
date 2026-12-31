import { VEHICLE_PARTS_ASSET } from './assets';
import type {
  EvidenceLevel,
  ReturnModeItem,
  RobovanStatus,
  TimeTypeItem,
  UrbanDeliveryCatalog,
} from './types';

export const V5_VERSION = '5.0.0';

export const V5_LEVELS: readonly EvidenceLevel[] = ['案头估算', '访谈校准', '现场实测'];

export const V5_STATUSES: readonly RobovanStatus[] = [
  '待评估',
  '直接可切',
  '需路权突破',
  '需模式突破',
  '需装卸接驳突破',
  '需核实卸货责任',
];

export const V5_RETURN_MODES: readonly ReturnModeItem[] = [
  { id: 'loaded', name: '双向满载' },
  { id: 'cage', name: '带空筐/托盘返仓' },
  { id: 'empty', name: '空返' },
  { id: 'loop', name: '循环往返' },
  { id: 'unknown', name: '待采集' },
];

export const V5_TIME_TYPES: readonly TimeTypeItem[] = [
  { id: 'drive', name: '行驶' },
  { id: 'wait', name: '等待' },
  { id: 'load', name: '装卸' },
  { id: 'charge', name: '充电' },
];

export const V5_BASIS_OPTIONS: readonly string[] = [
  '',
  '趟次',
  '车次',
  '台数',
  '车辆数',
  '货量',
  '订单',
  '运量',
];

export const V5_BODY_OPTIONS: readonly string[] = ['', '货车', '厢式车', '栏板', '平板', '无人车'];

export const DEFAULT_CATALOG: UrbanDeliveryCatalog = {
  version: V5_VERSION,
  nodes: [
    { id: 'node_hub', name: '分拨中心', aliases: ['L2 分拨中心', '分拨', '转运中心', '分拨场站'], icon: 'hub' },
    {
      id: 'node_rdc',
      name: '区域仓',
      aliases: [
        '区域总仓 RDC',
        '区域总仓',
        'L2 区域总仓 RDC',
        '总仓',
        '城市共享大仓',
        'L2 城市共享大仓',
        '共享仓',
        '温控仓',
        'L3 鲜食/双温 DC',
        '鲜食/双温 DC',
        '双温 DC',
        'L2 经销商/B2B仓',
        '经销商/B2B仓',
        '经销商仓',
        'B2B仓',
        '城配仓',
      ],
      icon: 'wh',
    },
    { id: 'node_market', name: '农批/分拣仓', aliases: ['L1/L2 农批/分拣仓', '农批', '批市', '分拣仓', '农批/分拣'], icon: 'market' },
    { id: 'node_front_wh', name: '前置仓', aliases: ['L3 社区前置仓', '社区前置仓', '微仓', '片区微仓'], icon: 'fwh' },
    { id: 'node_station', name: '网点', aliases: ['L3 区域网点', '区域网点', '配送站', '站点'], icon: 'station' },
    { id: 'node_hypermarket', name: '大卖场/商超', aliases: ['L4 大型商超/大店', '大型商超/大店', '大型商超', '商超', '大卖场', '大店'], icon: 'bigstore' },
    { id: 'node_cvs', name: '便利店', aliases: ['L4 临街便利店', '临街便利店', 'CVS'], icon: 'cvs' },
    {
      id: 'node_store',
      name: '门店',
      aliases: ['L4 夫妻烟酒店/小超', '夫妻烟酒店/小超', 'L4 社区小店/自提', '社区小店/自提', '社区小店', '烟酒店', '小超', '夫妻店'],
      icon: 'store',
    },
    { id: 'node_post', name: '社区驿站', aliases: ['L4 社区驿站', '驿站', '自提点'], icon: 'post' },
    { id: 'node_kitchen', name: '餐饮后厨', aliases: ['L4 社会餐饮后厨', '社会餐饮后厨', '餐饮后厨', '后厨', '中央厨房', '央厨'], icon: 'kitchen' },
    {
      id: 'node_consumer',
      name: '终端客户',
      aliases: ['L5 收件客户', 'L5 终端消费者', 'L5 即时零售用户', 'L5 到店顾客', 'L5 社区居民', 'L5 堂食/外卖食客', '收件客户', '终端消费者', '即时零售用户', '到店顾客', '社区居民', '客户'],
      icon: 'user',
    },
  ],
  routeModes: [
    { id: 'direct', name: '直达', aliases: ['点对点', '钟摆', '1 点直达'] },
    { id: 'multi_drop', name: '一点多送', aliases: ['串点', '长串点', '多店', '多仓'] },
    { id: 'multi_pickup', name: '多点集货', aliases: ['集货', '揽收'] },
    { id: 'loop', name: '循环', aliases: ['往返', '双向', '巡回'] },
  ],
  vehicles: [
    { id: 'veh_mini_truck_38', name: '3.8m 小卡', body: '货车', lengthM: 3.8, lengthType: '标称规格', defaultParts: [], aliases: ['3.8m小卡', '3米8小卡', '3.8m', '小卡'] },
    { id: 'veh_light_42', name: '4.2m 轻卡', body: '货车', lengthM: 4.2, lengthType: '标称规格', defaultParts: [], aliases: ['4.2m轻卡', '4米2轻卡', '4.2m厢货', '4米2厢货', '4.2m', '轻卡'] },
    { id: 'veh_light_42_cube', name: '4.2m 高容厢货', body: '货车', lengthM: 4.2, lengthType: '标称规格', defaultParts: ['part_high_cube'], aliases: ['4.2m高容', '4.2m高容厢货', '4米2高容'] },
    { id: 'veh_light_42_heavy', name: '4.2m 重载厢货', body: '货车', lengthM: 4.2, lengthType: '标称规格', defaultParts: ['part_heavy'], aliases: ['重载4.2m', '4.2m重载', '重载4米2'] },
    { id: 'veh_light_42_reefer', name: '4.2m 冷藏轻卡', body: '货车', lengthM: 4.2, lengthType: '标称规格', defaultParts: ['part_reefer'], aliases: ['4.2m冷藏', '4.2m冷藏轻卡', '4.2m双温冷藏', '4.2m多温区冷藏车'] },
    { id: 'veh_light_flatbed', name: '小卡栏板车', body: '栏板', lengthM: 3.8, lengthType: '标称规格', defaultParts: [], aliases: ['栏板', '小卡栏板', '栏板车'] },
    { id: 'veh_mid_68', name: '6.8m 中卡', body: '货车', lengthM: 6.8, lengthType: '标称规格', defaultParts: [], aliases: ['6.8m中卡', '6.8m', '6米8', '6.8m冷藏'] },
    { id: 'veh_mid_76', name: '7.6m 中卡', body: '货车', lengthM: 7.6, lengthType: '标称规格', defaultParts: [], aliases: ['7.6m中卡', '7.6m', '7米6', '7.6m冷藏'] },
    { id: 'veh_heavy_96', name: '9.6m 厢货', body: '货车', lengthM: 9.6, lengthType: '标称规格', defaultParts: [], aliases: ['9.6m厢货', '9.6m', '9米6'] },
    { id: 'veh_van_micro', name: '微面', body: '厢式车', lengthM: null, displayWidth: 72, lengthType: '', defaultParts: [], aliases: ['微面', '微面急补', '高顶微面'] },
    { id: 'veh_van_mid', name: '中面', body: '厢式车', lengthM: null, displayWidth: 88, lengthType: '', defaultParts: [], aliases: ['中面', '中面加补', '冷藏中面'] },
    { id: 'veh_van_large', name: '大面', body: '厢式车', lengthM: null, displayWidth: 108, lengthType: '', defaultParts: [], aliases: ['大面', '冷藏大面'] },
    { id: 'veh_van_low', name: '低顶纯电 VAN', body: '厢式车', lengthM: null, displayWidth: 102, lengthType: '', defaultParts: ['part_low_roof', 'part_ev'], aliases: ['低顶纯电VAN', '低顶VAN', '依维柯', 'VAN'] },
    { id: 'veh_reefer_compact', name: '轻型冷藏小卡', body: '货车', lengthM: 3.8, lengthType: '标称规格', defaultParts: ['part_reefer'], aliases: ['轻型冷藏小卡', '紧凑冷藏车', '轻型冷藏车'] },
    { id: 'veh_robovan', name: '无人车', body: '无人车', lengthM: null, displayWidth: 68, lengthType: '', defaultParts: [], aliases: ['无人车', '专用无人车', '无人配送车'] },
  ],
  parts: VEHICLE_PARTS_ASSET,
  cargoTypes: [
    { id: 'cargo_parcel', name: '快递包裹/泡货', aliases: ['泡货', '包裹', '快递', '轻泡'] },
    { id: 'cargo_fmcg', name: '常温标品/酒水粮油', aliases: ['标品', '酒水', '粮油', '饮料', '快消', '耐压重货'] },
    { id: 'cargo_fresh', name: '生鲜蔬果/肉禽', aliases: ['生鲜', '蔬果', '肉禽', '湿货', '湿重非标'] },
    { id: 'cargo_chilled', name: '鲜食/日配冷链', aliases: ['鲜食', '日配', '冷藏', '双温'] },
    { id: 'cargo_retail', name: '商超百货', aliases: ['商超', '百货'] },
  ],
  packages: [
    { id: 'pkg_pallet', name: '托盘', icon: 'pallet', aliases: ['标准托盘', '托盘', '整托'] },
    { id: 'pkg_tote', name: '周转箱/筐', icon: 'tote', aliases: ['周转箱', '周转筐', '标准周转筐', '保温筐', '散装菜筐', '菜筐', '箱/筐'] },
    { id: 'pkg_carton', name: '纸箱', icon: 'carton', aliases: ['纸箱', '整箱'] },
    { id: 'pkg_cage', name: '笼车', icon: 'cage', aliases: ['笼车'] },
    { id: 'pkg_bag', name: '编织袋', icon: 'bag', aliases: ['编织袋', '肉禽袋', '袋'] },
    { id: 'pkg_foam', name: '泡沫箱/保温箱', icon: 'foam', aliases: ['泡沫箱', '保温箱'] },
  ],
  handlingTools: [
    { id: 'tool_forklift', name: '叉车/电牛', icon: 'forklift', aliases: ['电动叉车', '叉车', '电牛'] },
    { id: 'tool_conveyor', name: '伸缩皮带机', icon: 'conveyor', aliases: ['伸缩皮带机', '皮带机'] },
    { id: 'tool_taillift', name: '液压尾板', icon: 'taillift', aliases: ['液压尾板', '尾板'] },
    { id: 'tool_palletjack', name: '地牛/推车', icon: 'palletjack', aliases: ['手动地牛', '地牛', '折叠推车', '推车', '笼车'] },
    { id: 'tool_manual', name: '人工搬运', icon: 'manual', aliases: ['人工', '手搬', '扛箱', '手提肩扛', '码箱', '人工分拣'] },
  ],
};

let seq = 0;

export function v5Uid(prefix = 'ud'): string {
  if (typeof globalThis !== 'undefined' && globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') {
    return `${prefix}-${globalThis.crypto.randomUUID()}`;
  }
  seq += 1;
  return `${prefix}-${Date.now().toString(36)}-${seq}`;
}

export function v5Clone<T>(x: T): T {
  return JSON.parse(JSON.stringify(x)) as T;
}

export function v5Esc(x: unknown): string {
  return String(x ?? '').replace(
    /[&<>"']/g,
    (c) =>
      ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;',
      })[c] ?? c,
  );
}

export function v5Valid(x: unknown): boolean {
  return x !== '' && x !== undefined && x !== null;
}

export function v5Catalog(cat?: Partial<UrbanDeliveryCatalog> | null): UrbanDeliveryCatalog {
  const out = v5Clone(DEFAULT_CATALOG);
  if (!cat || typeof cat !== 'object') return out;
  if (Array.isArray(cat.nodes) && cat.nodes.length) out.nodes = v5Clone(cat.nodes);
  if (Array.isArray(cat.routeModes) && cat.routeModes.length) out.routeModes = v5Clone(cat.routeModes);
  if (Array.isArray(cat.vehicles) && cat.vehicles.length) out.vehicles = v5Clone(cat.vehicles);
  if (Array.isArray(cat.parts) && cat.parts.length) out.parts = v5Clone(cat.parts);
  if (Array.isArray(cat.cargoTypes) && cat.cargoTypes.length) out.cargoTypes = v5Clone(cat.cargoTypes);
  if (Array.isArray(cat.packages) && cat.packages.length) out.packages = v5Clone(cat.packages);
  if (Array.isArray(cat.handlingTools) && cat.handlingTools.length) out.handlingTools = v5Clone(cat.handlingTools);
  if (cat.version) out.version = cat.version;
  return out;
}

export function v5FindById<T extends { id: string }>(list: readonly T[] | undefined, id: string): T | null {
  return Array.isArray(list) ? list.find((x) => x.id === id) ?? null : null;
}

export function v5NormKey(s: unknown): string {
  return String(s ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/(\d+)\s*米\s*(\d)(?!\d)/g, '$1.$2m')
    .replace(/\s+/g, '');
}

export function nodeDisplayName(
  nodeId: string,
  customName: string,
  catalog: UrbanDeliveryCatalog = DEFAULT_CATALOG,
): string {
  if (customName && String(customName).trim()) return String(customName).trim();
  const hit = v5FindById(catalog.nodes, nodeId);
  return hit ? hit.name : '';
}
